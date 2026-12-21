package com.finsight.transactions.dto;

import com.finsight.transactions.entity.Transaction;
import com.finsight.transactions.entity.TransactionDirection;
import com.finsight.transactions.entity.TransactionSource;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

public record TransactionResponse(
    UUID id,
    UUID accountId,
    String accountName,
    boolean accountActive,
    UUID categoryId,
    String categoryName,
    String categoryIcon,
    String categoryColor,
    BigDecimal amount,
    String currency,
    TransactionDirection direction,
    String description,
    String merchant,
    LocalDate transactionDate,
    LocalDate postedDate,
    TransactionSource source,
    String notes,
    boolean isTransfer,
    UUID transferAccountId,
    UUID transferTransactionId,
    com.finsight.imports.service.Narration narration,
    Instant createdAt
) {
    public static TransactionResponse fromEntity(Transaction t) {
        return new TransactionResponse(
            t.getId(),
            t.getAccount().getId(),
            t.getAccount().getName(),
            t.getAccount().isActive(),
            t.getCategory() != null ? t.getCategory().getId() : null,
            t.getCategory() != null ? t.getCategory().getName() : null,
            t.getCategory() != null ? t.getCategory().getIcon() : null,
            t.getCategory() != null ? t.getCategory().getColor() : null,
            t.getAmount(),
            t.getCurrency(),
            t.getDirection(),
            t.getDescription(),
            t.getMerchant(),
            t.getTransactionDate(),
            t.getPostedDate(),
            t.getSource(),
            t.getNotes(),
            t.isTransfer(),
            t.getTransferAccountId(),
            t.getTransferTransactionId(),
            com.finsight.imports.service.Narration.parse(t.getDescription(), t.getMerchant()),
            t.getCreatedAt()
        );
    }
}
