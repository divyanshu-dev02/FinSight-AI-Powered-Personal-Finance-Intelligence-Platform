package com.finsight.imports.dto;

import com.finsight.transactions.entity.TransactionDirection;
import jakarta.validation.constraints.*;
import java.time.LocalDate;

public record StatementCorrection(
        @Positive int rowNumber, @NotNull @PastOrPresent LocalDate date,
        @NotBlank @Pattern(regexp = "[0-9]{1,15}(?:\\.[0-9]{1,4})?") String amount,
        @NotNull TransactionDirection direction,
        @NotBlank @Size(max = 255) String description,
        @Size(max = 100) String merchant, @AssertTrue boolean confirmed) {}
