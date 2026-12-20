package com.finsight.imports.service;

import com.finsight.imports.dto.StatementEvidence;
import com.finsight.imports.service.CsvParserService.ParsedRow;
import com.finsight.transactions.entity.TransactionDirection;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/** All checks use printed figures. Never derive an amount or its direction from a balance. */
public final class StatementChecks {
    private StatementChecks() {}

    public record Summary(String opening, String closing, String expected, String status, int compared,
                          String credits, String debits, int excluded, int failed, int unreadable,
                          String observedCredits, String observedDebits, String observedClosing, String difference) {}

    private static BigDecimal decimal(String text) { return text == null ? null : new BigDecimal(text); }
    private static BigDecimal delta(ParsedRow row) {
        return row.direction() == TransactionDirection.CREDIT ? row.amount() : row.amount().negate();
    }

    private static boolean descending(List<ParsedRow> rows) {
        var dates = rows.stream().map(ParsedRow::date).filter(java.util.Objects::nonNull).toList();
        return dates.size() > 1 && dates.getFirst().isAfter(dates.getLast());
    }

    static List<ParsedRow> validate(List<ParsedRow> rows) {
        var checked = new ArrayList<>(rows);
        boolean reverse = descending(rows);
        BigDecimal previous = null;
        java.time.LocalDate last = null;
        for (int j = 0; j < rows.size(); j++) {
            int i = reverse ? rows.size() - j - 1 : j;
            var row = rows.get(i);
            StatementEvidence source = row.evidence();
            BigDecimal closing = source == null ? null : decimal(source.balance());
            if (j == 0 && source != null) previous = decimal(source.opening());
            // OCR has already checked the alternate readings. Recheck manual edits
            // against the original printed evidence, including at page boundaries.
            if (row.valid() && closing != null && (row.scanPage() == null || source.original() != null)) {
                if (last != null && row.date().isBefore(last))
                    checked.set(i, row.reject("Check the order of dated bank balances."));
                else if (previous != null && previous.add(delta(row)).compareTo(closing) != 0)
                    checked.set(i, row.reject("Check the amount and direction against the previous running balance."));
            }
            previous = closing;
            last = row.date();
        }
        return checked;
    }

    static Summary summary(List<ParsedRow> rows) {
        BigDecimal opening = null, closing = null, credits = BigDecimal.ZERO, debits = BigDecimal.ZERO;
        boolean reverse = descending(rows);
        boolean preceding = false;
        int compared = 0, excluded = 0, failed = 0, unreadable = 0;
        BigDecimal grossIn = BigDecimal.ZERO, grossOut = BigDecimal.ZERO;
        for (int j = 0; j < rows.size(); j++) {
            var row = rows.get(reverse ? rows.size()-1-j : j);
            var source = row.evidence();
            if (j == 0 && source != null) opening = decimal(source.opening());
            if (source != null && source.closing() != null) closing = decimal(source.closing());
            if (!row.valid()) {
                excluded++;
                var raw = source == null ? null : source.fields();
                if (row.description() != null && row.description().matches("(?is).*\\b(?:FAILED|DECLINED|UNSUCCESSFUL)\\b.*")) {
                    failed++;
                    if (raw != null && raw.amount() != null && decimal(raw.amount()).signum() != 0) unreadable++;
                } else if (raw == null || raw.amount() == null || raw.side() == null || decimal(raw.amount()).signum() <= 0) {
                    unreadable++;
                } else if ("DEBIT".equals(raw.side())) grossOut = grossOut.add(decimal(raw.amount()));
                else if ("CREDIT".equals(raw.side())) grossIn = grossIn.add(decimal(raw.amount()));
                else unreadable++;
            }
            else {
                if (row.direction() == TransactionDirection.CREDIT) credits = credits.add(row.amount());
                else debits = debits.add(row.amount());
                if (source != null && source.balance() != null && (preceding || (j == 0 && opening != null))) compared++;
            }
            preceding = source != null && source.balance() != null;
        }
        BigDecimal expected = opening == null ? null : opening.add(credits).subtract(debits);
        String status = excluded > 0 ? "PARTIAL" : closing == null || expected == null ? "UNAVAILABLE"
                : expected.compareTo(closing) == 0 ? "MATCH" : "MISMATCH";
        grossIn = grossIn.add(credits);
        grossOut = grossOut.add(debits);
        BigDecimal observed = opening == null || unreadable > 0 ? null : opening.add(grossIn).subtract(grossOut);
        BigDecimal difference = observed == null || closing == null ? null : observed.subtract(closing);
        return new Summary(StatementEvidence.plain(opening), StatementEvidence.plain(closing),
                StatementEvidence.plain(expected), status, compared, credits.toPlainString(), debits.toPlainString(), excluded, failed, unreadable,
                grossIn.toPlainString(), grossOut.toPlainString(), StatementEvidence.plain(observed), StatementEvidence.plain(difference));
    }
}
