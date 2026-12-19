package com.finsight.copilot;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class FinanceQuestionsTest {
    private final LocalDate today = LocalDate.of(2024, 3, 2);
    private final YearMonth selected = YearMonth.of(2023, 12);

    @Test
    void everyGuidedCombinationHasALocalRoute() {
        for (String question : List.of("Spending", "Income", "Net cash flow", "Top merchants",
                "Spending by category", "Largest expense", "Expense count", "कुल खर्च", "कुल आय",
                "शुद्ध नकदी प्रवाह", "व्यापारी के अनुसार खर्च", "श्रेणी के अनुसार खर्च",
                "सबसे बड़ा खर्च", "खर्चों की संख्या")) {
            for (String period : List.of("This month", "Last month", "Last 7 days", "Last 30 days",
                    "This year", "इस महीने", "पिछले महीने", "पिछले 7 दिन", "पिछले 30 दिन",
                    "इस साल", "2024-02-15 to 2024-03-01")) {
                String text = question + " " + period;
                assertThat(FinanceQuestions.parse(text, selected, today)).as(text).isPresent();
            }
        }
    }

    @Test
    void separatesRelativeDatesFromTheStatementMonthAndHandlesLeapDays() {
        for (String text : List.of("How much money did I spend last month?", "पिछले महीने मैंने कितना खर्च किया?",
                "Pichle mahine mein kitna kharcha hua?", "Show me my expenses in Feb 2024")) {
            var query = FinanceQuestions.parse(text, selected, today).orElseThrow();
            assertThat(query.metric()).isEqualTo(FinanceQuestions.Metric.SPEND);
            assertThat(query.dates()).isEqualTo(new FinanceQuestions.Window(
                    LocalDate.of(2024, 2, 1), LocalDate.of(2024, 2, 29)));
        }
        assertThat(FinanceQuestions.parse("What is my income?", selected, today).orElseThrow().dates().start())
                .isEqualTo(selected.atDay(1));
        assertThat(FinanceQuestions.parse("Expenses last 7 days", selected, today).orElseThrow().dates().start())
                .isEqualTo(today.minusDays(6));
    }

    @Test
    void neverSilentlyDropsAnUnknownCondition() {
        for (String text : List.of("Show my expenses in USD this month", "Income excluding refunds",
                "How much did I spend on shopping and groceries last month?", "Show my spending except rent",
                "Show my spending and account balances", "Show my spending on groceries under 500")) {
            assertThat(FinanceQuestions.parse(text, selected, today)).as(text).isEmpty();
        }
    }
}
