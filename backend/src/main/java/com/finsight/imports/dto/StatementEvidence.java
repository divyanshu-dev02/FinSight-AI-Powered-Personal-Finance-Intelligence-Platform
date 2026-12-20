package com.finsight.imports.dto;

import java.math.BigDecimal;

/** Coordinates are in normalized A4 points. Monetary values stay decimal strings on the wire. */
public record StatementEvidence(Integer page, String method, String balance, String opening, String closing,
                                Double top, Double bottom, Integer recognition, String original, Fields fields) {
    /** Source observations remain available even when the row is withheld from all totals. */
    public record Fields(String valueDate, String transactionId, String amount, String side,
                         String bank, String accountType) {}

    public StatementEvidence(Integer page, String method, String balance, String opening, String closing,
                             Double top, Double bottom, Integer recognition, String original) {
        this(page, method, balance, opening, closing, top, bottom, recognition, original, null);
    }

    public StatementEvidence observed(String valueDate, String transactionId, String amount, String side,
                                      String bank, String accountType, Double top, Double bottom) {
        return new StatementEvidence(page, method, balance, opening, closing, top, bottom, recognition, original,
                new Fields(valueDate, transactionId, amount, side, bank, accountType));
    }

    public static StatementEvidence table(BigDecimal balance, BigDecimal opening, BigDecimal closing) {
        return new StatementEvidence(null, "Table", plain(balance), plain(opening), plain(closing), null, null, null, null);
    }

    public static String plain(BigDecimal amount) {
        return amount == null ? null : amount.toPlainString();
    }

    public StatementEvidence onPage(int number) {
        return new StatementEvidence(number, "PDF text", balance, opening, closing, top, bottom, recognition, original, fields);
    }

    public StatementEvidence corrected(String before) {
        return new StatementEvidence(page, method, balance, opening, closing, top, bottom, recognition,
                original == null ? before : original, fields);
    }
}
