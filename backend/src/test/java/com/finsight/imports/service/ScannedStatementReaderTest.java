package com.finsight.imports.service;

import com.finsight.common.exception.BusinessException;
import com.finsight.imports.dto.StatementEvidence;
import com.finsight.imports.service.CsvParserService.ParsedRow;
import com.finsight.imports.service.ScannedStatementReader.Page;
import com.finsight.imports.service.ScannedStatementReader.Text;
import com.finsight.transactions.entity.TransactionDirection;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.math.BigDecimal;
import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ScannedStatementReaderTest {
    private final ScannedStatementReader reader = new ScannedStatementReader(new CsvSanitizer());

    private List<Text> table() {
        return new ArrayList<>(List.of(
                new Text(100, 20, "INR"), new Text(100, 40, "Opening Balance"), new Text(260, 40, "2,000.00"),
                new Text(180, 60, "Txn Posted Date"), new Text(310, 60, "Description"),
                new Text(440, 60, "Cr/Dr"), new Text(470, 60, "Amount"), new Text(530, 60, "Balance")));
    }

    private void add(List<Text> words, int y, String side, String amount, String balance) {
        words.add(new Text(180, y, "02/01/2024 03:15 PM"));
        words.add(new Text(330, y, "Sample shop"));
        words.add(new Text(440, y, side));
        words.add(new Text(480, y, amount));
        words.add(new Text(540, y, balance));
    }

    @Test
    void reconcilesAlternateReadingsAndCarriesBalanceAcrossPages() {
        var first = table();
        add(first, 90, "DR", "80.25", "1,979,75");
        var second = table();
        add(second, 90, "CR", "5.50", "1,985.25");
        var rows = reader.parse(List.of(new Page(first, List.of(new Text(480, 90, "20.25"))),
                new Page(second, List.of())));
        assertThat(rows).hasSize(2).allMatch(CsvParserService.ParsedRow::valid);
        assertThat(rows.getFirst().amount()).isEqualByComparingTo("20.25");
        assertThat(rows.getFirst().direction()).isEqualTo(TransactionDirection.DEBIT);
        assertThat(rows.getLast().direction()).isEqualTo(TransactionDirection.CREDIT);
        assertThat(rows.getLast().scanPage()).isEqualTo(2);
    }

    @Test
    void neverInfersMissingDigitsOrChoosesBetweenTwoPlausibleAmounts() {
        var words = table();
        add(words, 90, "DR", "10.00", "1,990.00");
        add(words, 110, "DR", "1?.00", "1,980.00");
        add(words, 130, "DR", "12.00", "1,960.00");
        var rows = reader.parse(List.of(new Page(words,
                List.of(new Text(480, 90, "15.00"), new Text(540, 90, "1,985.00")))));
        assertThat(rows).hasSize(3).allMatch(row -> !row.valid() && row.amount() == null && row.direction() == null);
        assertThat(rows.getFirst().error()).contains("uniquely");
        assertThat(rows.get(1).error()).contains("unreadable");
        assertThat(rows.get(2).error()).contains("reconcile");
    }

    @Test
    void onlyASingleFollowingBalanceCanResolveTwoPathsWithTheSameAmount() {
        var words = table();
        add(words, 90, "DR", "10.00", "1,800.00");
        add(words, 110, "CR", "20.00", "1,820.00");
        var alternatives = List.of(new Text(540, 90, "1,700.00"), new Text(540, 110, "1,720.00"));
        assertThat(reader.parse(List.of(new Page(words, alternatives)))).noneMatch(CsvParserService.ParsedRow::valid);
        add(words, 130, "DR", "5.00", "1,715.00");
        var rows = reader.parse(List.of(new Page(words, alternatives)));
        assertThat(rows.getFirst().valid()).isFalse();
        assertThat(rows.get(1).amount()).isEqualByComparingTo("20.00");
        assertThat(rows.getLast().valid()).isTrue();
        words.add(new Text(540, 130, "1,815.00"));
        assertThat(reader.parse(List.of(new Page(words, alternatives)))).noneMatch(CsvParserService.ParsedRow::valid);
    }

    @Test
    void preservesFailedWrappedNarrationsAndChecksDateAndDirection() {
        var words = table();
        add(words, 95, "DR", "10.00", "1,990.00");
        words.add(new Text(320, 80, "FAILED-INSUFFICIENT"));
        words.add(new Text(320, 89, "FUNDS"));
        add(words, 115, "DR", "10.00", "1,980.00");
        words.add(new Text(310, 109, "UPI/CR/"));
        add(words, 135, "CR", "10.00", "1,990.00");
        words.removeIf(w -> w.y() == 135 && w.x() == 180);
        words.add(new Text(180, 135, "31/02/2024"));
        var rows = reader.parse(List.of(new Page(words, List.of())));
        assertThat(rows).hasSize(3).noneMatch(CsvParserService.ParsedRow::valid);
        assertThat(rows.getFirst().error()).contains("failed");
        assertThat(rows.get(1).error()).contains("marker");
        assertThat(rows.getLast().error()).contains("date");
    }

    @Test
    void rejectsAnUnreadableMiddlePageAndOversizeScan() {
        var first = table();
        add(first, 90, "DR", "10.00", "1,990.00");
        var good = new Page(first, List.of());
        assertThatThrownBy(() -> reader.parse(List.of(good, new Page(List.of(), List.of()), good)))
                .isInstanceOf(BusinessException.class).hasMessageContaining("page 2");
        assertThatThrownBy(() -> reader.read("", new byte[0], null, 13))
                .isInstanceOf(BusinessException.class).hasMessageContaining("12 pages");
    }

    private static final String BROWSER_SCAN = """
            [{"number":1,"header":"Txn Posted Date Description Cr/Dr Amount Balance",
              "currency":"INR","opening":"1.200,000.00","rows":[
                {"posted":"01/02/2026","description":"Shop","side":"DR",
                 "amounts":["25.00","35.00"],"balances":["1,199,975.00"]},
                {"posted":"02/02/2026","description":"Refund","side":"CR",
                 "amounts":["1?.00"],"balances":["1,199,985.00"]},
                {"posted":"03/02/2026","description":"FAILED payment","side":"DR",
                 "amounts":["5.00"],"balances":["1,199,980.00"]}
              ]}]
            """;

    @Test
    void mixedDocumentCarriesPrintedBalanceAndNeverOverwritesTextWithOcr() {
        var printed = new ParsedRow(true, LocalDate.of(2026, 1, 31), "Deposit", null, BigDecimal.TEN,
                TransactionDirection.CREDIT, null, null, "INR", null)
                .withEvidence(StatementEvidence.table(new BigDecimal("1200000.00"), null, null).onPage(1));
        var text = Map.of(1, List.of(printed));
        var scan = BROWSER_SCAN.replace("\"number\":1", "\"number\":2");
        var result = reader.browser(scan, 2, text);
        assertThat(result).hasSize(4);
        assertThat(result.getFirst()).isSameAs(printed);
        var firstScan = result.get(1);
        assertThat(firstScan.scanPage()).isEqualTo(2);
        assertThat(firstScan.amount()).isEqualByComparingTo("25.00");
        var wrong = new ParsedRow(true, firstScan.date(), "Shop", null, BigDecimal.ONE,
                firstScan.direction(), null, null, "INR", 2, firstScan.evidence().corrected("Shop"));
        assertThat(StatementChecks.validate(List.of(printed, wrong)).getLast().valid()).isFalse();
        assertThatThrownBy(() -> reader.browser(BROWSER_SCAN, 2, text)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> reader.browser(BROWSER_SCAN, 1, Map.of(1, List.of(printed.reject("Review")))))
                .isInstanceOf(BusinessException.class);
    }

    @Test
    void browserRowsUseTheSameReconciliationAndNeverFillInAnUnreadableAmount() {
        var rows = reader.browser(BROWSER_SCAN, 1);
        assertThat(rows).hasSize(3);
        assertThat(rows.getFirst().amount()).isEqualByComparingTo("25.00");
        assertThat(rows.getFirst().scanPage()).isEqualTo(1);
        assertThat(rows.get(1).amount()).isNull();
        assertThat(rows.getLast().error()).contains("failed");
    }

    @Test
    void rejectsMissingPagesUnrecognizedColumnsWrongCurrencyAndUntrustedFields() {
        assertThatThrownBy(() -> reader.browser(BROWSER_SCAN, 2)).isInstanceOf(BusinessException.class);
        for (var invalid : List.of(BROWSER_SCAN.replace("Amount", "Fee"), BROWSER_SCAN.replace("INR", "USD"),
                BROWSER_SCAN.replace("1,", "2,"), BROWSER_SCAN.replace("\"Shop\"", "\"Shop\",\"valid\":true"),
                "null", "[null]")) {
            assertThatThrownBy(() -> reader.browser(invalid, 1)).isInstanceOf(BusinessException.class);
        }
    }
}
