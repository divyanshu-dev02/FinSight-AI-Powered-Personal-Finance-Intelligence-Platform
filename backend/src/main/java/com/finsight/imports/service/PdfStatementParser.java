package com.finsight.imports.service;

import com.finsight.common.exception.BusinessException;
import com.finsight.imports.service.CsvParserService.ParsedRow;
import com.finsight.transactions.entity.TransactionDirection;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;
import org.springframework.stereotype.Component;

import java.io.InputStream;
import java.io.Writer;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.HashMap;
import com.finsight.imports.dto.StatementEvidence;
import java.util.Locale;
import java.util.regex.Pattern;

/** Reads text PDFs or delegates fully scanned PDFs to the configured local reader. */
@Component
public class PdfStatementParser implements StatementParser {
    private static final int MAX_BYTES = 10 * 1024 * 1024;
    private static final int MAX_PAGES = 500;
    private static final int MAX_GLYPHS = 3_000_000;
    private static final Pattern DATE = Pattern.compile(
            "^\\s*(?:\\d+\\.?\\s+)?(\\d{1,2}[/ .-](?:\\d{1,2}|[a-zA-Z]{3})[/ .-]\\d{2,4}|\\d{4}[/.-]\\d{1,2}[/.-]\\d{1,2})(?=\\s|$)");
    private static final List<DateTimeFormatter> FORMATS = List.of("d/M/uuuu", "d/M/uu", "d/MMM/uuuu", "d/MMM/uu", "uuuu/M/d")
            .stream().map(pattern -> new DateTimeFormatterBuilder().parseCaseInsensitive().appendPattern(pattern)
                    .toFormatter(Locale.ENGLISH).withResolverStyle(ResolverStyle.STRICT)).toList();

    // Require the entire decimal token. Never read part of a reference number or a malformed amount.
    private static final Pattern DECIMAL = Pattern.compile("[\\d,]+\\.\\d+");
    private static final Pattern MONEY = Pattern.compile("(?:\\d+|\\d{1,3}(?:,\\d{3})+|\\d{1,2}(?:,\\d{2})+,\\d{3})\\.\\d{1,4}");
    private static final Pattern PREFIX = Pattern.compile(
            "(?i)(?:^|\\s)(DR|CR|\\(DR\\)|\\(CR\\))?\\s*+(INR|Rs\\.?|₹|USD|EUR|GBP|€|£|\\$)?\\s*$");
    private static final Pattern MARKER = Pattern.compile("(?i)DR|CR|DEBIT|CREDIT");
    private static final Pattern DEBIT_HEADER = Pattern.compile("(?i)\\b(?:debits?|withdrawals?)\\b");
    private static final Pattern CREDIT_HEADER = Pattern.compile("(?i)\\b(?:credits?|deposits?)\\b");
    private static final Pattern COMBINED_HEADER = Pattern.compile("(?i)\\b(?:debit\\s*/\\s*credit|credit\\s*/\\s*debit)\\b");
    private static final Pattern BALANCE_HEADER = Pattern.compile("(?i)\\bbalance\\b");
    private static final Pattern TABLE_HEADER = Pattern.compile("(?i)\\b(?:date|amount|particulars|narration|description)\\b");
    private static final Pattern BALANCE_ROW = Pattern.compile("(?i)\\bbalance\\b|\\b(?:opening|closing)\\s+bal\\b");
    private static final Pattern STRAY_SIGN = Pattern.compile("(?i)(?:^|\\s)(?:[+-]|\\(?(?:DR|CR)\\)?)$");
    private static final Pattern TRAILING_NUMBER = Pattern.compile("(?:^|\\s)[\\d,]+$");
    private static final String AMBIGUOUS = "Could not verify the PDF amount and debit/credit direction. Check the bank export or use CSV/Excel.";

    private final CsvSanitizer sanitizer;
    @org.springframework.beans.factory.annotation.Value("${finsight.ocr.executable:}")
    private String ocrExecutable = "";

    public PdfStatementParser(CsvSanitizer sanitizer) {
        this.sanitizer = sanitizer;
    }

    @Override
    public List<ParsedRow> parse(InputStream inputStream, String password) throws Exception {
        return parse(inputStream, password, null);
    }

    List<ParsedRow> parse(InputStream inputStream, String password, String scan) throws Exception {
        byte[] bytes = inputStream.readNBytes(MAX_BYTES + 1);
        if (bytes.length > MAX_BYTES) throw tooLarge();
        try (PDDocument document = Loader.loadPDF(bytes, password == null ? "" : password)) {
            if (document.getNumberOfPages() > MAX_PAGES) throw tooLarge();
            var reader = new StatementReader();
            reader.setSortByPosition(true);
            reader.writeText(document, Writer.nullWriter());
            int pages = document.getNumberOfPages();
            if (scan != null) {
                return StatementChecks.validate(new ScannedStatementReader(sanitizer).browser(scan, pages, reader.digital));
            }
            if (reader.readablePages == 0 && pages > 0 && !ocrExecutable.isBlank()) {
                return new ScannedStatementReader(sanitizer).read(ocrExecutable, bytes, password, pages);
            }
            if (reader.readablePages != pages) {
                throw new BusinessException("UNREADABLE_PDF_PAGE",
                        "At least one page has no readable text. Use the browser scanner for supported layouts or export CSV.");
            }
            if (reader.digital.size() != pages || reader.rows.isEmpty()) {
                throw new BusinessException("NO_PDF_ROWS", "No dated transactions on one or more pages. Check the PDF or export CSV.");
            }
            return StatementChecks.validate(reader.rows);
        } catch (InvalidPasswordException e) {
            throw new BusinessException("PDF_PASSWORD", "Enter the correct password to open this PDF statement.");
        }
    }

    private static BusinessException tooLarge() {
        return new BusinessException("PDF_TOO_LARGE", "Split this PDF into smaller statements or use a CSV export.");
    }

    @Override
    public String formatName() {
        return "PDF";
    }

    private record Amount(int start, int end, BigDecimal value, float center) {}
    private record Columns(float debit, float credit, float balance) {
        // A blank opposing column disappears from extracted text. Accept only close visual alignment
        // in a widely spaced table, with a second amount independently aligned to the balance.
        TransactionDirection alignedDirection(Amount entry, Amount runningBalance) {
            float gap = Math.min(Math.abs(debit - credit), balance - Math.max(debit, credit));
            if (gap < 48 || Math.abs(runningBalance.center - balance) > gap / 3) return null;
            if (Math.abs(entry.center - debit) <= gap / 3) return TransactionDirection.DEBIT;
            if (Math.abs(entry.center - credit) <= gap / 3) return TransactionDirection.CREDIT;
            return null;
        }
    }

    /** Per-document state only. Keep glyph positions for this line and forget column headers at page breaks. */
    private final class StatementReader extends PDFTextStripper {
        private final List<ParsedRow> rows = new ArrayList<>();
        private final StringBuilder line = new StringBuilder();
        private final List<Float> positions = new ArrayList<>();
        private Columns columns;
        private boolean expectsBalance;
        private int glyphCount;
        private int pageGlyphCount;
        private int readablePages;
        private final StatementGrid grid = new StatementGrid();
        private int pageStart;
        private final Map<Integer,List<ParsedRow>> digital = new HashMap<>();

        @Override
        protected void processTextPosition(TextPosition glyph) {
            if (++glyphCount > MAX_GLYPHS || ++pageGlyphCount > 50_000) throw tooLarge();
            grid.add(glyph, getCurrentPage().getCropBox().getWidth());
            super.processTextPosition(glyph);
        }

        @Override
        protected void writeString(String text, List<TextPosition> glyphs) {
            for (TextPosition glyph : glyphs) {
                String value = glyph.getUnicode().replace('\u00A0', ' ');
                if (line.length() + value.length() > 4096) throw tooLarge();
                line.append(value);
                float center = glyph.getXDirAdj() + glyph.getWidthDirAdj() / 2;
                for (int i = 0; i < value.length(); i++) positions.add(center);
            }
        }

        @Override
        protected void writeWordSeparator() {
            line.append(' ');
            positions.add(Float.NaN);
        }

        @Override
        protected void writeLineSeparator() {
            finishLine();
        }

        @Override
        protected void writeParagraphEnd() {
            finishLine();
        }

        @Override
        protected void writePageEnd() {
            finishLine();
            var table = grid.finish(sanitizer);
            if (table != null) {
                rows.subList(pageStart, rows.size()).clear();
                rows.addAll(table);
                if (rows.size() > ImportService.MAX_ROWS) throw tooLarge();
            }
            int number = getCurrentPageNo();
            if (rows.size() > pageStart) {
                var page = rows.subList(pageStart, rows.size());
                page.replaceAll(row -> row.withEvidence((row.evidence() != null ? row.evidence()
                        : StatementEvidence.table(null, null, null)).onPage(number)));
                digital.put(number, List.copyOf(page));
            }
            pageStart = rows.size();
            if (pageGlyphCount > 0) readablePages++;
            columns = null;
            expectsBalance = false;
            pageGlyphCount = 0;
        }

        private float center(int start, int end) {
            return (positions.get(start) + positions.get(end - 1)) / 2;
        }

        private void finishLine() {
            if (line.isEmpty()) return;
            String text = line.toString();
            var date = DATE.matcher(text);
            if (date.find()) {
                if (rows.size() >= ImportService.MAX_ROWS) throw tooLarge();
                LocalDate parsed = parseDate(date.group(1));
                rows.add(parsed == null ? rejected(null, text, "Invalid or unsupported PDF transaction date.")
                        : parseEntry(text, date.end(), parsed));
            } else {
                var debit = DEBIT_HEADER.matcher(text);
                var credit = CREDIT_HEADER.matcher(text);
                var balance = BALANCE_HEADER.matcher(text);
                boolean split = debit.find() && credit.find();
                if (balance.find() && (split || TABLE_HEADER.matcher(text).find())) {
                    expectsBalance = true;
                    columns = split && !COMBINED_HEADER.matcher(text).find()
                            && balance.start() > Math.max(debit.start(), credit.start())
                            ? new Columns(center(debit.start(), debit.end()), center(credit.start(), credit.end()),
                            center(balance.start(), balance.end())) : null;
                }
            }
            line.setLength(0);
            positions.clear();
        }

        private ParsedRow parseEntry(String text, int offset, LocalDate date) {
            var amounts = new ArrayList<Amount>(3);
            var decimal = DECIMAL.matcher(text).region(offset, text.length());
            while (decimal.find()) {
                if (amounts.size() == 3 || decimal.group().length() > 64 || !MONEY.matcher(decimal.group()).matches()) {
                    return rejected(date, text, AMBIGUOUS);
                }
                amounts.add(new Amount(decimal.start(), decimal.end(), new BigDecimal(decimal.group().replace(",", "")),
                        center(decimal.start(), decimal.end())));
            }
            if (amounts.isEmpty() || (expectsBalance && amounts.size() < 2)) return rejected(date, text, AMBIGUOUS);
            Amount entry = amounts.getFirst();
            var prefix = PREFIX.matcher(text.substring(offset, entry.start));
            if (!prefix.find()) return rejected(date, text, AMBIGUOUS);
            if ("$".equals(prefix.group(2))) return rejected(date, text, "Ambiguous dollar currency. Use a CSV with a currency code.");
            String currency = switch (prefix.group(2)) {
                case null -> null;
                case "€" -> "EUR";
                case "£" -> "GBP";
                default -> prefix.group(2).toUpperCase(Locale.ROOT).replaceFirst("^(RS\\.?|₹)$", "INR");
            };
            String description = text.substring(offset, offset + prefix.start()).strip();
            if (description.isBlank()) return rejected(date, text, "Missing PDF transaction description.");
            if (BALANCE_ROW.matcher(description).find() || STRAY_SIGN.matcher(description).find()
                    || (amounts.size() == 1 && TRAILING_NUMBER.matcher(description).find())) {
                return rejected(date, text, AMBIGUOUS);
            }
            String between = amounts.size() == 1 ? "" : text.substring(entry.end, amounts.get(1).start).strip();
            String tail = text.substring(amounts.getLast().end).strip();
            if (!tail.isEmpty() && direction(tail) == null) return rejected(date, text, AMBIGUOUS);

            TransactionDirection direction;
            if (amounts.size() == 3) {
                // A heading and an explicit zero are required to interpret two populated cells.
                Amount second = amounts.get(1);
                if (columns == null || !between.isEmpty() || prefix.group(1) != null
                        || !text.substring(second.end, amounts.getLast().start).isBlank()
                        || entry.value.signum() == second.value.signum()) return rejected(date, text, AMBIGUOUS);
                boolean first = entry.value.signum() > 0;
                direction = first == (columns.debit < columns.credit) ? TransactionDirection.DEBIT : TransactionDirection.CREDIT;
                if (!first) entry = second;
            } else {
                // A trailing Cr/Dr on the running balance does not describe the transaction.
                TransactionDirection before = direction(prefix.group(1));
                TransactionDirection after = direction(amounts.size() == 1 ? tail : between);
                if ((!between.isEmpty() && after == null) || (before != null && after != null && before != after)) {
                    return rejected(date, text, AMBIGUOUS);
                }
                direction = before != null ? before : after;
                if (columns != null) {
                    var aligned = columns.alignedDirection(entry, amounts.getLast());
                    if (aligned != null && direction != null && aligned != direction) return rejected(date, text, AMBIGUOUS);
                    if (direction == null) direction = aligned;
                }
            }

            if (direction == null || entry.value.signum() <= 0) return rejected(date, text, AMBIGUOUS);
            return new ParsedRow(true, date, sanitizer.sanitize(description), null, entry.value.setScale(4),
                    direction, null, null, currency).withEvidence(StatementEvidence.table(
                    amounts.size() < 2 ? null : direction(tail) == TransactionDirection.DEBIT
                            ? amounts.getLast().value.negate() : amounts.getLast().value, null, null));
        }
    }

    private ParsedRow rejected(LocalDate date, String text, String reason) {
        return new ParsedRow(false, date, sanitizer.sanitize(text.substring(0, Math.min(255, text.length()))),
                null, null, null, null, reason);
    }

    private static TransactionDirection direction(String marker) {
        if (marker == null) return null;
        if (marker.startsWith("(") && marker.endsWith(")")) marker = marker.substring(1, marker.length() - 1);
        if (!MARKER.matcher(marker).matches()) return null;
        return marker.toUpperCase(Locale.ROOT).startsWith("D") ? TransactionDirection.DEBIT : TransactionDirection.CREDIT;
    }

    private static LocalDate parseDate(String text) {
        String normalized = text.replaceAll("[ .-]", "/");
        for (DateTimeFormatter format : FORMATS) {
            try {
                return LocalDate.parse(normalized, format);
            } catch (DateTimeParseException ignored) {
                // Try the next strict day-first or ISO format.
            }
        }
        return null;
    }
}
