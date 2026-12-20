package com.finsight.imports.service;

import com.finsight.imports.dto.StatementEvidence;
import com.finsight.imports.service.CsvParserService.ParsedRow;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import static com.finsight.transactions.entity.TransactionDirection.DEBIT;
import static org.assertj.core.api.Assertions.assertThat;

class StatementAccuracyTest {
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "RTGS Cr-ICICR123456000111-ICIC0000011-FINANCIAL PRODUCTS LTD--/URGENT/|Financial Products Ltd",
        "CHQ PAID-MICR Inward Clearing-ANITA SINGH-HDFC BANK LTD.|Anita Singh",
        "CLG-MARKET PRODUCTS LTD|Market Products Ltd",
        "SERVICE CHARGES-Foreign Currency Markup|Foreign Currency Markup",
        "IMPS BRN SALARY TRF BY-EXAMPLE INDUSTRIES|Example Industries",
        "By Clg:DEL ACCTS-CITI BANK N.A.(CIT), EXAMPLE PRODUCTS LTD|Example Products Ltd",
        "NEFT-403681166106-Ganesh Pillai|Ganesh Pillai"
    })
    void separatesTechnicalAndBankTokens(String narration, String expected) {
        assertThat(Narration.parse(narration, null).counterparty()).isEqualTo(expected);
    }

    @Test
    void organizationNameIsNotEvidenceOfMedicalSpending() {
        var row = ParsedRow.success(LocalDate.now(),"IMPS-212190484533-HEALTHCARE PRODUCTS LTD",
                null, new BigDecimal("500.00"), DEBIT, null);
        assertThat(NarrationClassifier.estimate(row).label()).isNull();
    }

    @Test
    void discrepanciesKeepPrintedEvidenceSeparateFromVerifiedTotals() {
        var valid = ParsedRow.success(LocalDate.now(), "Payment", null, BigDecimal.TEN, DEBIT, null)
                .withEvidence(StatementEvidence.table(new BigDecimal("-5"),new BigDecimal("5"),new BigDecimal("-7")));
        var disputed = ParsedRow.success(LocalDate.now(),"Check",null,BigDecimal.ONE,DEBIT,null)
                .withEvidence(StatementEvidence.table(new BigDecimal("-7"),null,null)
                        .observed(null,null,"1","DEBIT",null,null,null,null));
        var summary = StatementChecks.summary(StatementChecks.validate(List.of(valid, disputed)));
        assertThat(summary.status()).isEqualTo("PARTIAL");
        assertThat(new BigDecimal(summary.debits())).isEqualByComparingTo("10");
        assertThat(new BigDecimal(summary.observedDebits())).isEqualByComparingTo("11");
        assertThat(new BigDecimal(summary.difference())).isEqualByComparingTo("1");
    }

    @Test
    void splitScanHasNegativeBalanceAndFailedPaymentWithoutCashMovement() {
        var rows = new ScannedStatementReader(new CsvSanitizer()).browser("""
            [{"number":1,"header":"Txn Date Description Debit Credit Balance","currency":"INR","opening":"10.00",
              "closing":"-5.00","rows":[
              {"posted":"01/01/2024","description":"UPI/DR/John","side":"DR","amounts":["15.00"],"balances":["-5.00"]},
              {"posted":"02/01/2024","description":"FAILED-INSUFFICIENT FUNDS","side":"","amounts":[],"balances":["-5.00"]}]}]
            """,1);
        assertThat(rows.getFirst().valid()).isTrue();
        assertThat(rows.getLast().valid()).isFalse();
        var summary = StatementChecks.summary(rows);
        assertThat(summary.failed()).isEqualTo(1);
        assertThat(new BigDecimal(summary.observedClosing())).isEqualByComparingTo("-5");
    }
}
