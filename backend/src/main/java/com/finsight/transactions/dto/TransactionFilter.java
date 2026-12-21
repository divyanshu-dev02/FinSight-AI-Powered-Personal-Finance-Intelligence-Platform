package com.finsight.transactions.dto;

import jakarta.validation.constraints.Size;

import java.time.LocalDate;
import java.util.UUID;

public record TransactionFilter(UUID accountId, UUID categoryId, LocalDate from, LocalDate to, Type type,
                                @Size(max = 120) String search, @Size(max = 100) String merchant,
                                @jakarta.validation.constraints.Pattern(regexp = "[A-Z]{3}") String unit,
                                @jakarta.validation.constraints.PositiveOrZero java.math.BigDecimal minimum,
                                @jakarta.validation.constraints.PositiveOrZero java.math.BigDecimal maximum,
                                Boolean unassigned, Rail channel, Boolean reversal) {
    public enum Rail { UPI, NEFT, IMPS, RTGS, ATM, POS, CHEQUE, CARD, NACH, ECS }
    public enum Type { EXPENSE, INCOME, TRANSFER, ACTIVITY }

    public boolean isEmpty() {
        return unit == null && minimum == null && maximum == null && channel == null
                && !Boolean.TRUE.equals(unassigned) && !Boolean.TRUE.equals(reversal) && accountId == null && categoryId == null && from == null && to == null
                && type == null && (search == null || search.isBlank()) && (merchant == null || merchant.isBlank());
    }
}
