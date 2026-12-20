package com.finsight.unit.imports;

import com.finsight.common.exception.BusinessException;
import com.finsight.imports.service.CsvSanitizer;
import com.finsight.imports.service.PdfStatementParser;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.encryption.AccessPermission;
import org.apache.pdfbox.pdmodel.encryption.StandardProtectionPolicy;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.LocalDate;

import static com.finsight.transactions.entity.TransactionDirection.CREDIT;
import static com.finsight.transactions.entity.TransactionDirection.DEBIT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PdfStatementParserTest {
    private final PdfStatementParser parser = new PdfStatementParser(new CsvSanitizer());

    @Test
    void reconstructsWrappedNarrationsAndChecksCrossPageBalances() throws Exception {
        try (var pdf = new PDDocument(); var output = new ByteArrayOutputStream()) {
            var font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            for (int pageIndex = 0; pageIndex < 2; pageIndex++) {
                var page = new PDPage(org.apache.pdfbox.pdmodel.common.PDRectangle.A4);
                pdf.addPage(page);
                try (var stream = new PDPageContentStream(pdf, page)) {
                    String[] cells = pageIndex == 0 ? new String[]{
                            "70 800 Opening Balance", "250 800 Rs. 100.00",
                            "237 760 Description", "399 760 Debit", "462 760 Credit", "524 760 Balance",
                            "29 730 01-12-2026", "173 730 UPI/DR/123456789012/", "173 722 STORE@BANK",
                            "396 730 Rs. 20.00", "526 730 Rs. 80.00"
                    } : new String[]{
                            "292 760 Description", "436 760 Cr/Dr", "461 760 Amount", "515 760 Balance",
                            "101 730 01/12/2026", "148 730 02/12/2026", "292 736 IMPS BRN",
                            "292 727 SALARY", "436 730 CR", "470 730 100.00", "522 730 180.00",
                            "148 700 03/12/2026", "292 703 ATM WDL", "436 700 DR", "470 700 30.00", "522 700 175.00"
                    };
                    for (String cell : cells) {
                        var parts = cell.split(" ", 3);
                        stream.beginText();
                        stream.setFont(font, 7);
                        stream.newLineAtOffset(Integer.parseInt(parts[0]), Integer.parseInt(parts[1]));
                        stream.showText(parts[2]);
                        stream.endText();
                    }
                }
            }
            pdf.save(output);
            var rows = parser.parse(new ByteArrayInputStream(output.toByteArray()), null);
            assertThat(rows).hasSize(3);
            assertThat(rows.getFirst().description()).endsWith("STORE@BANK");
            assertThat(rows.getFirst().direction()).isEqualTo(DEBIT);
            assertThat(rows.get(1).date()).isEqualTo(LocalDate.of(2026, 12, 2));
            assertThat(rows.get(1).description()).isEqualTo("IMPS BRN SALARY");
            assertThat(rows.get(1).direction()).isEqualTo(CREDIT);
            assertThat(rows.getLast().error()).contains("running balance");
        }
    }

    @Test
    void readsTransactionMarkersIndependentlyOfTheRunningBalance() throws Exception {
        byte[] pdf = document(null, new String[]{
                "01/12/26 Tea 20.00 DR 12,345.00 Cr",
                "2026-12-02 Payroll CR INR 1,23,456.78",
                "3 Dec 2026 Cafe 30.00 (DR)",
                "4-Dec-2026 Refund 13.77 (CREDIT)"
        });
        var rows = parser.parse(new ByteArrayInputStream(pdf), null);
        assertThat(rows).hasSize(4).allMatch(row -> row.valid());
        assertThat(rows.getFirst().date()).isEqualTo(LocalDate.of(2026, 12, 1));
        assertThat(rows.getFirst().amount()).isEqualByComparingTo("20.00");
        assertThat(rows.getFirst().direction()).isEqualTo(DEBIT);
        assertThat(rows.get(1).description()).isEqualTo("Payroll");
        assertThat(rows.get(1).amount()).isEqualByComparingTo("123456.78");
        assertThat(rows.get(1).direction()).isEqualTo(CREDIT);
        assertThat(rows.get(1).currencyCode()).isEqualTo("INR");
        assertThat(rows.get(2).direction()).isEqualTo(DEBIT);
        assertThat(rows.get(3).direction()).isEqualTo(CREDIT);
    }

    @Test
    void returnsQuestionableRowsForReviewWithoutAmountsOrDirections() throws Exception {
        String[] entries = {
                "01/12/26 Tea 20.00 12,345.00 Cr",
                "02/12/26 Credit card 25.00",
                "03/12/26 Grocery 12.00",
                "04/12/26 Cash DR 10.00 CR",
                "05/12/26 Cash 1,12.00 DR",
                "31/02/26 Hotel 70.00 DR",
                "07/12/26 Opening Balance 1000.00 CR",
                "08/12/26 Tea 20 12,345.00 CR",
                "09/12/26 Missing amount",
                "10/12/26 Tea DR CR 15.00",
                "11/12/26 Tea - 20.00 CR",
                "12/12/26 Cafe 20.00 CR)",
                "13/12/26 Cafe $40.00 DR"
        };
        var rows = parser.parse(new ByteArrayInputStream(document(null, entries)), null);
        assertThat(rows).hasSize(entries.length).allSatisfy(row -> {
            assertThat(row.valid()).isFalse();
            assertThat(row.error()).isNotBlank();
            assertThat(row.amount()).isNull();
            assertThat(row.direction()).isNull();
        });
    }

    @Test
    void rejectsMissingAmountsAndDoesNotSplitACombinedDirectionColumn() throws Exception {
        byte[] pdf = document(null, new String[]{
                "Date Description Debit/Credit Amount Balance",
                "2026-12-01 Tea 980.00 Cr",
                "2026-12-02 Cash 20.00 0.00 960.00",
                "2026-12-03 Tea DR Rs. 15.00 945.00"
        });
        var rows = parser.parse(new ByteArrayInputStream(pdf), null);
        assertThat(rows).hasSize(3);
        assertThat(rows.getFirst().valid()).isFalse();
        assertThat(rows.get(1).valid()).isFalse();
        assertThat(rows.get(2).currencyCode()).isEqualTo("INR");
        assertThat(rows.get(2).amount()).isEqualByComparingTo("15.00");
        assertThat(rows.get(2).direction()).isEqualTo(DEBIT);
    }

    @Test
    void preservesZeroPlaceholdersAndUsesTheActualColumnOrder() throws Exception {
        byte[] pdf = document(null, new String[]{
                "Date Description Credit Debit Balance",
                "2026-12-01 Tea 0.00 20.00 980.00",
                "2026-12-02 Refund 200.00 0.00 1,180.00",
                "2026-12-03 Multiple 30.00 40.00 1,170.00",
                "2026-12-04 Missing 1,200.00 Cr"
        });
        var rows = parser.parse(new ByteArrayInputStream(pdf), null);
        assertThat(rows).hasSize(4);
        assertThat(rows.getFirst().direction()).isEqualTo(DEBIT);
        assertThat(rows.getFirst().amount()).isEqualByComparingTo("20.00");
        assertThat(rows.get(1).direction()).isEqualTo(CREDIT);
        assertThat(rows.get(1).amount()).isEqualByComparingTo("200.00");
        assertThat(rows.get(2).valid()).isFalse();
        assertThat(rows.get(3).valid()).isFalse();
    }

    @Test
    void usesPageLocalColumnPositionsWhenTheOpposingCellIsBlank() throws Exception {
        byte[] pdf = document(null, new String[]{
                "Date Narration|Withdrawal|Deposit|Balance",
                "01/12/26 Tea|20.00||980.00",
                "02/12/26 Refund||200.00|1,180.00",
                "03/12/26 Wrong marker|10.00 CR||1,170.00"
        }, new String[]{"04/12/26 No header|20.00||1,150.00"});
        var rows = parser.parse(new ByteArrayInputStream(pdf), null);
        assertThat(rows).hasSize(4);
        assertThat(rows.getFirst().direction()).isEqualTo(DEBIT);
        assertThat(rows.get(1).direction()).isEqualTo(CREDIT);
        assertThat(rows.get(2).valid()).isFalse();
        assertThat(rows.get(3).valid()).isFalse();
    }

    @Test
    void supportsEncryptedStatementsOnlyWithTheCorrectPassword() throws Exception {
        byte[] pdf = document("example", new String[]{"01/12/26 Tea 20.00 DR"});
        assertThatThrownBy(() -> parser.parse(new ByteArrayInputStream(pdf), "incorrect"))
                .isInstanceOf(BusinessException.class).hasMessageContaining("correct password")
                .hasMessageNotContaining("incorrect");
        var rows = parser.parse(new ByteArrayInputStream(pdf), "example");
        assertThat(rows).singleElement().satisfies(row -> assertThat(row.direction()).isEqualTo(DEBIT));
    }

    @Test
    void explainsWhenThereAreNoReadableEntries() throws Exception {
        byte[] pdf = document(null, new String[]{"Statement without readable transaction text"});
        assertThatThrownBy(() -> parser.parse(new ByteArrayInputStream(pdf), null))
                .isInstanceOf(BusinessException.class).hasMessageContaining("No dated transactions");
    }

    @Test
    void rejectsAPartlyReadableDocumentInsteadOfReturningOnlyTheTextPage() throws Exception {
        byte[] pdf = document(null, new String[]{"01/12/26 Tea 20.00 DR"}, new String[0]);
        assertThatThrownBy(() -> parser.parse(new ByteArrayInputStream(pdf), null))
                .isInstanceOf(BusinessException.class).hasMessageContaining("no readable text");
    }

    @Test
    void rejectsOversizedDocumentsWithoutDeliveringPartialTotals() throws Exception {
        var pages = new String[501][0];
        pages[0] = new String[]{"01/12/26 Tea 20.00 DR"};
        byte[] pdf = document(null, pages);
        assertThatThrownBy(() -> parser.parse(new ByteArrayInputStream(pdf), null))
                .isInstanceOf(BusinessException.class).hasMessageContaining("Split this PDF");
    }

    // Pipes specify x positions only. The generated PDFs contain genuinely empty table cells.
    private static byte[] document(String password, String[]... pages) throws IOException {
        try (var pdf = new PDDocument(); var output = new ByteArrayOutputStream()) {
            var font = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
            int[] x = {20, 235, 335, 455};
            for (String[] lines : pages) {
                PDPage page = new PDPage();
                pdf.addPage(page);
                try (var stream = new PDPageContentStream(pdf, page)) {
                    int y = 740;
                    for (String line : lines) {
                        var cells = line.split("\\|", -1);
                        for (int i = 0; i < cells.length; i++) {
                            if (cells[i].isEmpty()) continue;
                            stream.beginText();
                            stream.setFont(font, 10);
                            stream.newLineAtOffset(x[i], y);
                            stream.showText(cells[i]);
                            stream.endText();
                        }
                        y -= 20;
                    }
                }
            }
            if (password != null) pdf.protect(new StandardProtectionPolicy("owner", password, new AccessPermission()));
            pdf.save(output);
            return output.toByteArray();
        }
    }
}
