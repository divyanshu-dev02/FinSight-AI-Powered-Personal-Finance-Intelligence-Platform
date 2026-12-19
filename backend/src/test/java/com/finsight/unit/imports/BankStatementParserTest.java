package com.finsight.unit.imports;

import com.finsight.common.exception.BusinessException;
import com.finsight.imports.dto.CsvColumnMapping;
import com.finsight.imports.service.CsvParserService;
import com.finsight.imports.service.CsvParserService.ParsedRow;
import com.finsight.imports.service.CsvSanitizer;
import com.finsight.imports.service.ExcelStatementParser;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;

import static com.finsight.transactions.entity.TransactionDirection.CREDIT;
import static com.finsight.transactions.entity.TransactionDirection.DEBIT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class BankStatementParserTest {
    private final CsvParserService csv = new CsvParserService(new CsvSanitizer());
    private final ExcelStatementParser excel = new ExcelStatementParser(new CsvSanitizer());

    @Test
    void hdfcStyleHeadingsAfterMetadataHandleIndianGroupingAndTwoDigitYears() throws Exception {
        var rows = parse("""
                \uFEFFStatement of account
                Period,November

                Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
                01/11/26,"UPI, Tea",123,02/11/26,₹20.50,,999.50
                02/11/26,Transfer,124,02/11/26,-,"1,23,456.78",124456.28
                """);
        assertThat(rows).hasSize(2).allMatch(ParsedRow::valid);
        assertThat(rows.getFirst().date()).isEqualTo(LocalDate.of(2026, 11, 1));
        assertThat(rows.getFirst().description()).isEqualTo("UPI, Tea");
        assertThat(rows.getFirst().direction()).isEqualTo(DEBIT);
        assertThat(rows.getFirst().amount()).isEqualByComparingTo("20.50");
        assertThat(rows.getFirst().currencyCode()).isEqualTo("INR");
        assertThat(rows.getLast().direction()).isEqualTo(CREDIT);
        assertThat(rows.getLast().amount()).isEqualByComparingTo("123456.78");
        assertThat(rows.getLast().currencyCode()).isNull();
    }

    @Test
    void sbiStyleTabSeparatedExportsUseTransactionDateAndRejectInvalidCalendarDates() throws Exception {
        var rows = parse("""
                Txn Date\tValue Date\tDescription\tRef No./Cheque No.\tDebit\tCredit\tBalance
                1 Nov 2026\t2 Nov 2026\tChai\t001\t15\t0\t500
                2-Nov-2026\t2 Nov 2026\tRefund\t002\t\t15\t515
                31/02/2026\t2 Nov 2026\tImpossible date\t003\t25\t\t490
                """);
        assertThat(rows).hasSize(3);
        assertThat(rows.getFirst().date()).isEqualTo(LocalDate.of(2026, 11, 1));
        assertThat(rows.getFirst().direction()).isEqualTo(DEBIT);
        assertThat(rows.get(1).direction()).isEqualTo(CREDIT);
        assertThat(rows.getLast().valid()).isFalse();
        assertThat(rows.getLast().description()).isEqualTo("Impossible date");
        assertThat(rows.getLast().error()).contains("date");
    }

    @Test
    void iciciStyleWorkbookSkipsCoverSheetAndPreservesDatesAndAmountPrecision() throws Exception {
        try (Workbook workbook = new XSSFWorkbook()) {
            workbook.createSheet("Cover").createRow(0).createCell(0).setCellValue("Account statement");
            Sheet sheet = workbook.createSheet("Transactions");
            write(sheet.createRow(4), "S No.", "Value Date", "Transaction Date", "Transaction Remarks",
                    "Withdrawal Amount (INR)", "Deposit Amount (INR)", "Balance (INR)");
            Row row = sheet.createRow(5);
            write(row, "1", "02/11/2026", "", "UPI Tea");
            var date = row.getCell(2);
            date.setCellValue(LocalDate.of(2026, 11, 1));
            var style = workbook.createCellStyle();
            style.setDataFormat(workbook.createDataFormat().getFormat("dd/mm/yyyy"));
            date.setCellStyle(style);
            row.createCell(4).setCellValue(15.25);
            row.createCell(6).setCellValue(925.30);
            write(sheet.createRow(6), "2", "03/11/2026", "03/11/2026", "Unknown", "10", "20");
            write(sheet.createRow(7), "3", "04/11/2026", "04/11/2026", "Calculated");
            sheet.getRow(7).createCell(4).setCellFormula("1+1");

            var rows = parse(workbook);
            assertThat(rows).hasSize(3);
            assertThat(rows.getFirst().date()).isEqualTo(LocalDate.of(2026, 11, 1));
            assertThat(rows.getFirst().description()).isEqualTo("UPI Tea");
            assertThat(rows.getFirst().direction()).isEqualTo(DEBIT);
            assertThat(rows.getFirst().amount()).isEqualByComparingTo("15.25");
            assertThat(rows.getFirst().currencyCode()).isEqualTo("INR");
            assertThat(rows.get(1).date()).isEqualTo(LocalDate.of(2026, 11, 3));
            assertThat(rows.get(1).amount()).isNull();
            assertThat(rows.get(1).error()).contains("Both");
            assertThat(rows.getLast().error()).contains("formulas");
        }
    }

    @Test
    void allowsCustomFirstRowMappingsButRejectsOverlongOrHeaderlessFiles() throws Exception {
        var mapping = new CsvColumnMapping("When", "Where", null, "How Much", null, null, null, "AUTO");
        String custom = "When,Where,How Much\n2026-11-01,Cafe,-45";
        var records = csv.parseRecords(new ByteArrayInputStream(custom.getBytes(StandardCharsets.UTF_8)));
        assertThat(csv.parseRow(records.getFirst(), mapping).direction()).isEqualTo(DEBIT);
        assertThatThrownBy(() -> parse("account details only")).isInstanceOf(BusinessException.class)
                .hasMessageContaining("header");
        assertThatThrownBy(() -> parse("Date,Debit\n" + "2026-11-01,10\n".repeat(10_001)))
                .isInstanceOf(BusinessException.class).hasMessageContaining("10,000");
    }

    @Test
    void excelRejectsAmbiguousUnsignedAmountsAndMultipleStatementSheets() throws Exception {
        try (Workbook workbook = new XSSFWorkbook()) {
            Sheet sheet = workbook.createSheet();
            write(sheet.createRow(0), "Date", "Description", "Amount");
            Row row = sheet.createRow(1);
            write(row, "2026-11-01", "Unknown");
            row.createCell(2).setCellValue(15);
            assertThat(parse(workbook).getFirst().valid()).isFalse();
            write(workbook.createSheet().createRow(0), "Date", "Debit", "Credit");
            assertThatThrownBy(() -> parse(workbook)).hasMessageContaining("Multiple statement sheets");
        }
    }

    @Test
    void explicitIndicatorsAndCurrencyCodesAreCheckedWithoutConvertingMoney() throws Exception {
        var rows = parse("""
                Date;Amount;DR/CR;Currency
                01/12/2026;20;DR;inr
                01/12/2026;USD 30;C;USD
                01/12/2026;-45;CR;INR
                01/12/2026;20 CR;DR;INR
                01/12/2026;20;unknown;INR
                01/12/2026;₹25;D;EUR
                01/12/2026;30;CR;
                01/12/2026;50;D;invalid
                """);
        assertThat(rows).hasSize(8);
        assertThat(rows.getFirst().currencyCode()).isEqualTo("INR");
        assertThat(rows.getFirst().direction()).isEqualTo(DEBIT);
        assertThat(rows.get(1).currencyCode()).isEqualTo("USD");
        assertThat(rows.get(1).amount()).isEqualByComparingTo("30");
        assertThat(rows.get(1).direction()).isEqualTo(CREDIT);
        assertThat(rows.subList(2, rows.size())).noneMatch(ParsedRow::valid);
    }

    @Test
    void rejectsMalformedNumbersAndRowsWithoutDirectionInsteadOfGuessing() throws Exception {
        var rows = parse("""
                Date,Amount
                2026-11-01,+50
                2026-11-01,(20)
                2026-11-01,20 DR
                2026-11-01,50
                2026-11-01,20.00001 CR
                2026-11-01,DR 10 CR
                2026-11-01,20 DR 900
                2026-11-01,"-12,50"
                2026-11-01,-1,500
                2026-11-01,0 CR
                """);
        assertThat(rows).hasSize(10);
        assertThat(rows.subList(0, 3)).extracting(ParsedRow::direction).containsExactly(CREDIT, DEBIT, DEBIT);
        assertThat(rows.subList(3, rows.size())).noneMatch(ParsedRow::valid);
        assertThatThrownBy(() -> parse("Date,Debit,debit\n01/11/2026,5,6"))
                .hasMessageContaining("Repeated column names");
    }

    private List<ParsedRow> parse(String statement) throws Exception {
        byte[] bytes = statement.getBytes(StandardCharsets.UTF_8);
        var mapping = csv.detectMapping(csv.extractHeaders(new ByteArrayInputStream(bytes)));
        return csv.parseRecords(new ByteArrayInputStream(bytes)).stream()
                .map(record -> csv.parseRow(record, mapping)).toList();
    }

    private List<ParsedRow> parse(Workbook workbook) throws Exception {
        var bytes = new ByteArrayOutputStream();
        workbook.write(bytes);
        return excel.parse(new ByteArrayInputStream(bytes.toByteArray()), null);
    }

    private void write(Row row, String... values) {
        for (int index = 0; index < values.length; index++) row.createCell(index).setCellValue(values[index]);
    }
}
