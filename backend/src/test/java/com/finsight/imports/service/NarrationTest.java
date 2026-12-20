package com.finsight.imports.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import java.math.BigDecimal;
import java.time.LocalDate;
import static com.finsight.transactions.entity.TransactionDirection.*;
import static org.assertj.core.api.Assertions.assertThat;

class NarrationTest {
    @ParameterizedTest
    @CsvSource(delimiter='|', value={
        "NEFT/HDFC123456/RAHUL KUMAR/REF123|NEFT|Rahul Kumar|Possible individual",
        "UPI/423456789012/RAHUL/rahul@upi/PAYMENT|UPI|Rahul|Unknown",
        "IMPS/123456789/ABC ENTERPRISES/TRANSFER|IMPS|Abc Enterprises|Organization",
        "UPI/123456789/SWIGGY/swiggy@upi|UPI|Swiggy|Merchant",
        "UPI/P2M/123456789/ABC STORES|UPI|Abc Stores|Organization",
        "POS/AMAZON PAY/REF123|POS|Amazon Pay|Payment service",
        "NACH/BAJAJ FINANCE/REF123|NACH|Bajaj Finance|Organization",
        "RTGS/XYZ INDUSTRIES/REFERENCE123|RTGS|Xyz Industries|Organization",
        "NEFT/ABC TECHNOLOGIES/SALARY/REF123|NEFT|Abc Technologies|Organization",
        "UPI/123456789/SWIGGY INDIA|UPI|Swiggy|Merchant",
        "UPI/DR/12345678/SWIGGY LIMITED|UPI|Swiggy|Merchant",
        "UPI/DR/12345678/SWIGGY@UPI|UPI|Swiggy|Merchant"
    })
    void labelledCases(String text, String channel, String name, String type) {
        var n = Narration.parse(text, null);
        assertThat(n.channel()).isEqualTo(channel);
        assertThat(n.counterparty()).isEqualTo(name);
        assertThat(n.type()).isEqualTo(type);
    }

    @Test
    void evidenceAndAbstention() {
        var n = Narration.parse("NEFT/HDFC123456/RAHUL KUMAR/REF123", null);
        assertThat(n.reference()).isEqualTo("HDFC123456");
        assertThat(n.bank()).isEqualTo("HDFC");
        assertThat(Narration.parse("UPI/FIRST@UPI/SECOND@PAY", null).counterparty()).isNull();
        for (String text : new String[]{"NEFT/HDFC123456/RAHUL KUMAR/REF123", "UPI/123456789/RAHUL/rahul@upi",
                "POS/AMAZON PAY/REF123", "UPI/SWIGGY@BANK/OTHER@UPI"}) {
            var r = CsvParserService.ParsedRow.success(LocalDate.now(), text,null,new BigDecimal("25"),DEBIT,null);
            assertThat(NarrationClassifier.estimate(r).label()).isNull();
        }
    }
}
