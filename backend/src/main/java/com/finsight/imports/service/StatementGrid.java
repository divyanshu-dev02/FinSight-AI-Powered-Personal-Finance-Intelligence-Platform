package com.finsight.imports.service;

import com.finsight.imports.service.CsvParserService.ParsedRow;
import com.finsight.transactions.entity.TransactionDirection;
import org.apache.pdfbox.text.TextPosition;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import java.util.regex.Pattern;

/** Two common multi-line statement layouts. Coordinates are normalized to a 595 point wide page.
 * Only use the grid after matching the header text AND the positions of its monetary columns. */
final class StatementGrid {
    private record Glyph(float x, float right, String value) {}
    private final TreeMap<Integer, List<Glyph>> lines = new TreeMap<>();
    private static final Pattern MONEY = Pattern.compile("(?:Rs\\.\\s*)?(-?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,2}(?:,[0-9]{2})+,[0-9]{3})\\.[0-9]{2})");
    private static final Pattern DATE = Pattern.compile("\\d{2}[-/]\\d{2}[-/]\\d{4}");
    private static final Pattern MARKER = Pattern.compile("(?i)^(?:UPI/|(?:NEFT|IMPS|RTGS)\\s+)(DR|CR)\\b");
    private BigDecimal previous, opening, closing;
    private boolean seenGrid;
    private int precedingDate;
    private String bank, accountType;

    void add(TextPosition glyph, float pageWidth) {
        float scale = 595f / pageWidth;
        if (glyph.getDir() != 0) return;
        if (glyph.getHeightDir() * scale > 14 && glyph.getYDirAdj() * scale > 65) return;
        float left = glyph.getXDirAdj() * scale;
        lines.computeIfAbsent(Math.round(glyph.getYDirAdj() * scale), ignored -> new ArrayList<>())
                .add(new Glyph(left, left + glyph.getWidthDirAdj() * scale, glyph.getUnicode()));
    }

    private String cell(int y, int from, int to) {
        var result = new StringBuilder();
        float end = -1;
        for (Glyph glyph : lines.get(y)) {
            if (glyph.x < from || glyph.x >= to) continue;
            if (end >= 0 && glyph.x - end > 1.4) result.append(' ');
            result.append(glyph.value);
            end = glyph.right;
        }
        return result.toString().strip();
    }

    private static BigDecimal amount(String text) {
        var matcher = MONEY.matcher(text);
        return matcher.matches() ? new BigDecimal(matcher.group(1).replace(",", "")) : null;
    }

    List<ParsedRow> finish(CsvSanitizer sanitizer) {
        try {
            for (var line : lines.values()) line.sort(Comparator.comparingDouble(Glyph::x));
            for (int y : lines.keySet()) {
                if (!cell(y, 510, 575).equalsIgnoreCase("Balance")) continue;
                boolean split = cell(y, 380, 440).equalsIgnoreCase("Debit")
                        && cell(y, 440, 505).equalsIgnoreCase("Credit")
                        && cell(y, 172, 343).equalsIgnoreCase("Description");
                boolean marked = cell(y, 433, 459).equalsIgnoreCase("Cr/Dr")
                        && cell(y, 459, 512).equalsIgnoreCase("Amount")
                        && cell(y, 288, 433).equalsIgnoreCase("Description");
                if (!split && !marked) continue;
                if (!seenGrid) {
                    for (int line : lines.headMap(y, false).keySet()) {
                        String label = cell(line, 65, 180);
                        if (line > 40 && line < 62 && cell(line, 130, 465).toUpperCase(Locale.ROOT).contains("BANK"))
                            bank = cell(line, 130, 465);
                        if (label.equalsIgnoreCase("Account Type") || label.equalsIgnoreCase("Product Name"))
                            accountType = cell(line, 245, 450);
                        if (label.equalsIgnoreCase("Opening Balance")) {
                            opening = previous = amount(cell(line, 235, 375));
                        } else if (cell(line, 65, 180).equalsIgnoreCase("Closing Balance")) {
                            closing = amount(cell(line, 235, 375));
                        }
                    }
                }
                seenGrid = true;
                List<ParsedRow> result = new ArrayList<>();
                precedingDate = y;
                for (int row : lines.tailMap(y, false).keySet()) {
                    String dateCell = split ? cell(row, 25, 80) : cell(row, 145, 184);
                    if (dateCell.contains(":") && amount(cell(row, 512, 575)) == null) continue;
                    if (!DATE.matcher(dateCell).matches()) {
                        if (amount(cell(row, 512, 575)) != null) result.add(ParsedRow.error("Unrecognized transaction date."));
                        continue;
                    }
                    var parsed = read(row, dateCell, split, sanitizer);
                    precedingDate = row;
                    result.add(parsed.withEvidence(com.finsight.imports.dto.StatementEvidence.table(previous, opening, closing)
                            .observed(split ? cell(row, 84, 130) : cell(row, 98, 145),
                                    split ? null : cell(row, 48, 98),
                                    parsed.amount() == null ? null : parsed.amount().toPlainString(),
                                    parsed.direction() == null ? null : parsed.direction().name(),
                                    bank, accountType, row - (split ? 9.0 : 21.0), row + (split ? 13.0 : 7.0))));
                    opening = closing = null;
                }
                if (result.isEmpty()) result.add(ParsedRow.error("No readable entries under the table header."));
                return result;
            }
            previous = null;
            return null;
        } finally {
            lines.clear();
        }
    }

    private ParsedRow read(int y, String dateText, boolean split, CsvSanitizer sanitizer) {
        StringJoiner description = new StringJoiner(" ");
        for (int line : lines.subMap(split ? y : Math.max(y - 16, precedingDate + 7), true, y + (split ? 11 : 7), true).keySet()) {
            String part = split ? cell(line, 171, 343) : cell(line, 289, 433);
            if (!part.isEmpty()) description.add(part);
        }
        String text = sanitizer.sanitize(description.toString());
        previous = amount(cell(y, 512, 575));
        LocalDate date;
        try {
            date = StatementTableParser.date(dateText);
        } catch (IllegalArgumentException ex) {
            return ParsedRow.error("Invalid transaction date.");
        }
        String side = cell(y, 433, 459);
        String debit = split ? cell(y, 378, 440) : "DR".equalsIgnoreCase(side) ? cell(y, 459, 512) : "";
        String credit = split ? cell(y, 440, 505) : "CR".equalsIgnoreCase(side) ? cell(y, 459, 512) : "";
        boolean out = !debit.isBlank();
        BigDecimal value = amount(out ? debit : credit);
        var marker = MARKER.matcher(text);
        if (text.toUpperCase(Locale.ROOT).matches(".*\\bFAILED\\b.*"))
            return new ParsedRow(false, date, text, null, null, null, null, "Failed payment. Excluded from cash flow.");
        if (text.isBlank() || debit.isBlank() == credit.isBlank() || value == null || value.signum() <= 0 || previous == null
                || (marker.find() && out != marker.group(1).equalsIgnoreCase("DR"))
                ) {
            return new ParsedRow(false, date, text, null, null, null, null,
                    "Check amount, direction and running balance against the original statement.");
        }
        return new ParsedRow(true, date, text, null, value.setScale(4),
                out ? TransactionDirection.DEBIT : TransactionDirection.CREDIT, null, null,
                split && (out ? debit : credit).startsWith("Rs.") ? "INR" : null);
    }
}
