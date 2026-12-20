package com.finsight.imports.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.finsight.transactions.entity.TransactionDirection;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.UUID;

public record CsvPreviewRow(
    int rowNumber,
    LocalDate date,
    String description,
    String merchant,
    BigDecimal amount,
    TransactionDirection direction,
    String categoryName,
    boolean duplicate,
    String validationError,
    String normalizedMerchant,
    String duplicateReason,
    UUID matchingTransactionId,
    UUID suggestedCategoryId,
    String suggestedCategoryName,
    boolean savedRule,
    String estimatedCategory,
    String categoryEvidence,
    Integer scanPage,
    StatementEvidence source,
    com.finsight.imports.service.Narration narration,
    UUID possibleTransferId
) {
    // Keep the numeric field for existing clients. JSON numbers alone can lose precision in a browser.
    @JsonProperty("exactAmount")
    public String exactAmount() {
        return validationError == null && amount != null
                ? amount.setScale(4, RoundingMode.HALF_UP).toPlainString() : null;
    }
}
