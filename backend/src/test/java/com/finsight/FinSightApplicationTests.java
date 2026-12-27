package com.finsight;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finsight.copilot.CopilotModel;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.testcontainers.containers.PostgreSQLContainer;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Import(FinSightApplicationTests.DatabaseConfiguration.class)
class FinSightApplicationTests {

    @Autowired
    private MockMvc mvc;

    @Autowired
    private ObjectMapper json;

    @Autowired
    private JdbcClient jdbc;

    @Test
    void suspendedAccountsCannotSignInRefreshOrUseAnExistingAccessToken() throws Exception {
        String email = "suspended-session@example.test";
        String password = "integration-test-password";
        var response = mvc.perform(post("/api/v1/auth/register").contentType("application/json")
                        .content(json.writeValueAsBytes(Map.of("email", email, "password", password, "displayName", "Test user"))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        JsonNode tokens = json.readTree(response).path("data");
        jdbc.sql("UPDATE users SET account_status = 'SUSPENDED' WHERE email = :email").param("email", email).update();

        mvc.perform(post("/api/v1/auth/login").contentType("application/json")
                        .content(json.writeValueAsBytes(Map.of("email", email, "password", password))))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/refresh").contentType("application/json")
                        .content(json.writeValueAsBytes(Map.of("refreshToken", tokens.path("refreshToken").asText()))))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + tokens.path("accessToken").asText()))
                .andExpect(status().isForbidden());
    }

    @Autowired
    private com.finsight.identity.service.AuthService auth;

    @Autowired
    private com.finsight.identity.service.DemoWorkspaces demos;

    @Test
    @org.springframework.transaction.annotation.Transactional
    void demoBalancesReconcileWithSixMonthsOfActivity(
            @Autowired com.finsight.accounts.repository.FinancialAccountRepository accounts,
            @Autowired com.finsight.analytics.service.FinancialCalculationService calculations) {
        var user = demos.open(900);
        LocalDate today = jdbc.sql("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date").query(LocalDate.class).single();
        var month = YearMonth.from(today);
        var active = accounts.findByUserAndActiveTrueOrderByCreatedAtDesc(user);
        var balances = calculations.calculateAccountBalances(active);
        assertThat(active).hasSize(5);
        BigDecimal netWorth = BigDecimal.ZERO;
        for (var account : active) {
            var balance = balances.get(account.getId());
            assertThat(balance).isEqualByComparingTo(calculations.calculateAccountBalance(account));
            if ("Demo Savings".equals(account.getName())) {
                assertThat(balance).isEqualByComparingTo(today.getDayOfMonth() >= 19 ? "49000" : "44500");
            }
            if ("Demo Pocket".equals(account.getName())) assertThat(balance).isEqualByComparingTo("2000");
            netWorth = netWorth.add("USD".equals(account.getCurrency()) ? balance.multiply(new BigDecimal("86.50")) : balance);
        }
        var summary = calculations.calculateMonthlySummary(user, month);
        assertThat(summary.totalNetWorth()).isEqualByComparingTo(netWorth);
        assertThat(summary.totalLiabilities()).isEqualByComparingTo(
                today.getDayOfMonth() >= 2 && today.getDayOfMonth() < 8 ? "3000" : "1500");
        // Includes ten 25.50 purchases and one card charge. Neither transfer nor USD spending counts.
        assertThat(summary.previousMonthExpense()).isEqualByComparingTo("25377");
        assertThat(summary.previousMonthIncome()).isEqualByComparingTo("62000");
        assertThat(jdbc.sql("""
                SELECT count(*) FROM transactions t LEFT JOIN transactions other ON other.id=t.transfer_transaction_id
                WHERE t.user_id=:owner AND (t.transaction_date > :today OR t.transaction_date < :first
                    OR (t.is_transfer AND (other.transfer_transaction_id IS DISTINCT FROM t.id
                        OR other.user_id <> t.user_id OR other.direction=t.direction OR other.amount<>t.amount
                        OR other.account_id<>t.transfer_account_id)))
                """).param("owner", user.getId()).param("today", today).param("first", month.minusMonths(5).atDay(1))
                .query(Long.class).single()).isZero();
        for (int i = 0; i < 6; i++) {
            var period = calculations.calculateMonthlySummary(user, month.minusMonths(i));
            assertThat(period.totalIncome()).isPositive();
            assertThat(period.totalExpense()).isPositive();
        }
    }

    @Test
    void hostedVisitorsHaveIndependentWritableLedgersAndOnlyExpiredDemosArePurged() throws Exception {
        var personal = register("personal-retained@example.test");
        jdbc.sql("UPDATE users SET account_status='ACTIVE' WHERE email='demo@finsight.local'").update();
        try {
            var first = auth.demoLogin(true).orElseThrow();
            var second = auth.demoLogin(true).orElseThrow();
            assertThat(first.user().id()).isNotEqualTo(second.user().id());
            assertThat(first.user().demoExpiresAt()).isNotNull();
            var firstAccount = jdbc.sql("SELECT id::text FROM financial_accounts WHERE user_id=:owner AND name='Demo Everyday'")
                    .param("owner", first.user().id()).query(String.class).single();
            var csv = "Date,Description,Debit,Credit\n2025-06-05,Demo-only receipt,17.25,\n";
            var preview = preview(first.accessToken(), firstAccount, csv);
            var payload = Map.of("fileToken", preview.path("fileToken").asText(),
                    "accountId", firstAccount, "skipDuplicates", true);
            mvc.perform(post("/api/v1/transactions/import/confirm")
                            .header("Authorization", "Bearer " + second.accessToken())
                            .contentType("application/json").content(json.writeValueAsBytes(payload)))
                    .andExpect(status().is4xxClientError());
            assertThat(confirm(first.accessToken(), payload).path("successfulRows").asInt()).isEqualTo(1);
            assertThat(jdbc.sql("SELECT user_id FROM transactions WHERE description='Demo-only receipt'")
                    .query(java.util.UUID.class).list()).containsExactly(first.user().id());
            jdbc.sql("UPDATE users SET demo_expires_at=now()-interval '1 second' WHERE id=:id")
                    .param("id", first.user().id()).update();
            mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + first.accessToken()))
                    .andExpect(status().is4xxClientError());
            demos.purgeExpired();
            assertThat(jdbc.sql("SELECT count(*) FROM transactions WHERE user_id=:id")
                    .param("id", first.user().id()).query(Long.class).single()).isZero();
            assertThat(jdbc.sql("SELECT count(*) FROM users WHERE id=:id")
                    .param("id", first.user().id()).query(Long.class).single()).isZero();
            for (var active : List.of(second.accessToken(), personal)) {
                mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + active))
                        .andExpect(status().isOk());
            }
        } finally {
            jdbc.sql("UPDATE users SET account_status='SUSPENDED' WHERE email='demo@finsight.local'").update();
        }
    }

    @Test
    void dashboardKeepsIncomeSpendingAndComparisonsInTheOwnersBaseCurrency() throws Exception {
        var owner = register("currency-cards@example.test");
        var inr = account(owner, "INR");
        var usd = account(owner, "USD");
        datedExpense(owner, inr, "INR", "Tea", 45, "2025-06-01");
        datedExpense(owner, usd, "USD", "Dinner", 12, "2025-06-01");
        datedExpense(owner, usd, "USD", "Lunch", 10, "2025-05-01");
        create("/api/v1/transactions", owner, Map.of("accountId", usd, "direction", "CREDIT",
                "currency", "USD", "amount", 100, "description", "Deposit", "transactionDate", "2025-06-02"), "id");
        mvc.perform(get("/api/v1/dashboard/summary?month=2025-06").header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalExpense").value(45))
                .andExpect(jsonPath("$.data.previousMonthExpense").value(0))
                .andExpect(jsonPath("$.data.totalIncome").value(0))
                .andExpect(jsonPath("$.data.netCashFlow").value(-45));
    }

    @Test
    void cashFlowAndDrillDownRespectCurrencyDirectionAndOwnership() throws Exception {
        var owner = register("flow-owner@example.test");
        var other = register("flow-other@example.test");
        var account = account(owner, "INR");
        var payment = datedExpense(owner, account, "INR", "UPI/DR/012345678901/Rahul", 40, "2025-04-02");
        datedExpense(other, account(other, "INR"), "INR", "UPI", 900, "2025-04-02");
        datedExpense(owner, account(owner, "USD"), "USD", "UPI", 700, "2025-04-02");
        create("/api/v1/transactions", owner, Map.of("accountId", account, "direction", "CREDIT",
                "currency", "INR", "amount", 50.25, "description", "Refund", "transactionDate", "2025-04-02"), "id");
        mvc.perform(get("/api/v1/dashboard/cash-flow?start=2025-04-02&end=2025-04-02&currency=INR")
                .header("Authorization", "Bearer " + owner)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].expenses").value("40.0000"))
                .andExpect(jsonPath("$.data[0].income").value("50.2500"));
        mvc.perform(get("/api/v1/dashboard/counterparty?transactionId="+payment).header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].payments").value(1))
                .andExpect(jsonPath("$.data[0].expenses").value("40.0000"));
        mvc.perform(get("/api/v1/dashboard/counterparty?transactionId="+payment).header("Authorization", "Bearer " + other))
                .andExpect(status().is4xxClientError());
        mvc.perform(get("/api/v1/transactions?unit=INR&channel=UPI&minimum=40&maximum=40&type=EXPENSE")
                .header("Authorization", "Bearer " + owner)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].narration.channel").value("UPI"));
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/v1/transactions/"+payment)
                .header("Authorization","Bearer "+owner).contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("merchant","Corner Cafe","rememberCategory",true,
                        "categoryId","00000000-0000-0000-0000-000000000011")))).andExpect(status().isOk());
        mvc.perform(get("/api/v1/transactions/import/rules").header("Authorization","Bearer "+owner))
                .andExpect(jsonPath("$.data[0].merchant").value("corner cafe"));
        mvc.perform(get("/api/v1/transactions?unit=INR&reversal=true")
                .header("Authorization", "Bearer " + owner)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(1));
        mvc.perform(get("/api/v1/dashboard/cash-flow?start=2025-04-02&end=2023-04-02&currency=INR")
                .header("Authorization", "Bearer " + owner)).andExpect(status().isBadRequest());
    }

    @Test
    void legacyDemoIsDisabledWithoutLocalConfiguration() {
        String status = jdbc.sql("SELECT account_status FROM users WHERE email = :email")
                .param("email", "divyanshu@finsight.local").query(String.class).single();
        assertThat(status).isEqualTo("SUSPENDED");
    }

    @MockitoBean
    private CopilotModel copilotModel;

    @Test
    void ledgerQuestionsUseExactOwnerTotalsWithoutCallingProvider() throws Exception {
        String owner = register("ledger-chat-owner@example.test");
        String other = register("ledger-chat-other@example.test");
        String inr = account(owner, "INR");
        var month = java.time.YearMonth.now(java.time.ZoneId.of("Asia/Kolkata"));
        String currentDate = month.atDay(1).toString();
        String priorDate = month.minusMonths(1).atDay(1).toString();
        datedExpense(owner, inr, "INR", "Cafe", 110, currentDate);
        datedExpense(owner, account(owner, "USD"), "USD", "Books", 15, currentDate);
        datedExpense(other, account(other, "INR"), "INR", "Private purchase", 999, currentDate);
        String groceryCategory = jdbc.sql("SELECT id::text FROM categories WHERE user_id IS NULL AND name = 'Groceries'")
                .query(String.class).single();
        String groceries = create("/api/v1/transactions", owner,
                Map.of("accountId", inr, "direction", "DEBIT", "currency", "INR",
                        "amount", new java.math.BigDecimal("21.1250"), "description", "Grocery receipt",
                        "categoryId", groceryCategory, "transactionDate", priorDate), "id");
        datedExpense(owner, inr, "INR", "Train", 10, priorDate);
        create("/api/v1/transactions", owner, Map.of("accountId", inr, "direction", "CREDIT",
                "currency", "INR", "amount", 5, "description", "Refund", "transactionDate", currentDate), "id");

        String totals = ledgerChat(owner, "How much did I spend this month?").path("answer").asText();
        assertThat(totals).contains("INR 110.00", "USD 15.00").doesNotContain("999");
        String comparison = ledgerChat(owner, "Compare spending this month with last month").path("answer").asText();
        assertThat(comparison).contains("INR 110.00", "INR 31.125", priorDate);
        var category = ledgerChat(owner, "How much did I spend on groceries last month?");
        assertThat(category.path("answer").asText()).contains("INR 21.125").doesNotContain("31.125");
        assertThat(category.path("sources").get(0).path("path").asText()).isEqualTo("/transactions?evidence=" + groceries);
        assertThat(ledgerChat(other, "How much did I spend this month?").path("answer").asText())
                .contains("INR 999.00").doesNotContain("USD");
        verifyNoInteractions(copilotModel);
    }

    private JsonNode ledgerChat(String token, String question) throws Exception {
        String response = mvc.perform(post("/api/v1/copilot/chat").header("Authorization", "Bearer " + token)
                        .contentType("application/json").content(json.writeValueAsBytes(Map.of("question", question, "consent", false))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(response).path("data");
    }

    @Test
    void localFinanceQuestionsUseFreshScopedRecordsAndExactDecimals() throws Exception {
        String owner = register("questions-a@example.test");
        String other = register("questions-b@example.test");
        String inr = account(owner, "INR");
        String usd = account(owner, "USD");
        datedExpense(other, account(other, "INR"), "INR", "Private", 999, "2024-02-01");
        datedExpense(owner, inr, "INR", "Cafe", 20, "2024-02-01");
        datedExpense(owner, usd, "USD", "Books", 5, "2024-02-29");
        datedExpense(owner, inr, "INR", "Outside", 75, "2024-03-01");
        String prompt = "How much have I spent in February 2024?";
        assertThat(ledgerChat(owner, prompt).path("answer").asText())
                .contains("INR 20.00", "USD 5.00").doesNotContain("999", "75.00");
        datedExpense(owner, inr, "INR", "Cafe", 20, "2024-02-01");
        create("/api/v1/transactions", owner, Map.of("accountId", inr, "direction", "CREDIT",
                "currency", "INR", "amount", new java.math.BigDecimal("43.1250"),
                "description", "Credit", "transactionDate", "2024-02-29"), "id");
        assertThat(ledgerChat(owner, prompt).path("answer").asText()).contains("INR 40.00");
        assertThat(ledgerChat(owner, "Show net cash flow between 2024-02-01 and 2024-02-29")
                .path("answer").asText()).contains("INR 3.125", "USD -5.00");
        assertThat(ledgerChat(owner, "What was my largest expense in Feb 2024?").path("answer").asText())
                .contains("Cafe", "INR 20.00").doesNotContain("40.00");
        assertThat(ledgerChat(owner, "कुल आय 2024-02").path("answer").asText()).contains("कुल जमा", "INR 43.125");
        assertThat(ledgerChat(owner, "Spending at \"Cafe\" 2024-02").path("answer").asText())
                .contains("INR 40.00").doesNotContain("USD");
        assertThat(ledgerChat(owner, "Spending 2024-02-30 to 2024-03-10").path("answer").asText())
                .contains("Check your dates");
        verifyNoInteractions(copilotModel);
    }

    @Test
    void spendingTrendAndDrilldownUseTheSameOwnerMonthsAndCurrencies() throws Exception {
        String owner = register("trend-owner@example.test");
        String other = register("trend-other@example.test");
        String inr = account(owner, "INR");
        String usd = account(owner, "USD");
        String archived = create("/api/v1/accounts", owner,
                Map.of("name", "Archived checking", "type", "BANK_ACCOUNT", "currency", "INR", "openingBalance", 1000), "id");
        datedExpense(owner, inr, "INR", "Before window", 99, "2025-04-30");
        datedExpense(owner, inr, "INR", "First month", 30, "2025-05-01");
        datedExpense(owner, usd, "USD", "Travel", 15, "2025-10-01");
        String matching = datedExpense(owner, inr, "INR", "Last day", 110, "2025-10-31");
        String category = jdbc.sql("SELECT id::text FROM categories WHERE user_id IS NULL AND name = 'Groceries'")
                .query(String.class).single();
        create("/api/v1/transactions", owner, Map.of("accountId", inr, "categoryId", category, "direction", "DEBIT",
                "currency", "INR", "amount", 25, "description", "Earlier expense", "merchant", "Last day Market", "transactionDate", "2025-10-02"), "id");
        datedExpense(owner, inr, "INR", "After window", 70, "2025-11-01");
        datedExpense(owner, archived, "INR", "Archived expense", 71, "2025-10-01");
        datedExpense(other, account(other, "INR"), "INR", "Private expense", 999, "2025-10-01");
        create("/api/v1/transactions", owner, Map.of("accountId", inr, "direction", "CREDIT",
                "currency", "INR", "amount", 5, "description", "Refund", "transactionDate", "2025-10-08"), "id");
        mvc.perform(post("/api/v1/transactions/transfer").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(Map.of(
                                "sourceAccountId", inr, "destinationAccountId", archived,
                                "amount", 5, "transactionDate", "2025-10-15"))))
                .andExpect(status().isCreated());
        jdbc.sql("UPDATE financial_accounts SET is_active = false WHERE id = CAST(:id AS uuid)").param("id", archived).update();

        assertThat(ledgerChat(owner, "Top merchants in October 2025").path("answer").asText())
                .contains("Last day · INR 110.00", "Last day Market · INR 25.00")
                .doesNotContain("Archived", "Private", "Refund", "INR 5.00");
        assertThat(ledgerChat(owner, "Spending by category in October 2025").path("answer").asText())
                .contains("Groceries · INR 25.00", "Uncategorized · INR 110.00");
        mvc.perform(get("/api/v1/dashboard/spending-trend").header("Authorization", "Bearer " + owner)
                        .param("month", "2025-10"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.buckets.length()").value(3))
                .andExpect(jsonPath("$.data.buckets[0].bucket").value("2025-05"))
                .andExpect(jsonPath("$.data.buckets[0].amount").value(30))
                .andExpect(jsonPath("$.data.buckets[1].currency").value("INR"))
                .andExpect(jsonPath("$.data.buckets[1].amount").value(135))
                .andExpect(jsonPath("$.data.buckets[2].currency").value("USD"))
                .andExpect(jsonPath("$.data.buckets[2].amount").value(15))
                .andExpect(jsonPath("$.data.totals.INR").value(165))
                .andExpect(jsonPath("$.data.totals.USD").value(15))
                .andExpect(jsonPath("$.data.categories[0].name").value("Uncategorized"))
                .andExpect(jsonPath("$.data.categories[0].amount").value(140))
                .andExpect(jsonPath("$.data.categories[1].categoryId").value(category))
                .andExpect(jsonPath("$.data.categories[1].amount").value(25))
                .andExpect(jsonPath("$.data.categories[2].currency").value("USD"))
                .andExpect(jsonPath("$.data.merchants[0].name").value("Last day"))
                .andExpect(jsonPath("$.data.merchants[0].amount").value(110));

        mvc.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + owner)
                        .param("spendingMonth", "2025-10").param("currency", "INR").param("size", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalElements").value(2))
                .andExpect(jsonPath("$.data.content[0].id").value(matching));

        mvc.perform(get("/api/v1/dashboard/spending-trend").header("Authorization", "Bearer " + owner)
                        .param("month", "2025-10").param("start", "2025-10-03").param("end", "2025-10-31"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.buckets.length()").value(1))
                .andExpect(jsonPath("$.data.buckets[0].bucket").value("2025-10-31"))
                .andExpect(jsonPath("$.data.buckets[0].amount").value(110))
                .andExpect(jsonPath("$.data.totals.INR").value(110));

        mvc.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + owner)
                        .param("spendingStart", "2025-10-31").param("spendingEnd", "2025-10-31").param("currency", "INR"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value(matching));

        mvc.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + owner)
                        .param("spendingMonth", "2025-10").param("currency", "INR").param("merchant", "LAST DAY"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value(matching));
    }

    @Test
    void transactionFiltersApplyBeforePaginationAndPreserveChartScope() throws Exception {
        String owner = register("transaction-filter-owner@example.test");
        String other = register("transaction-filter-other@example.test");
        String inr = account(owner, "INR");
        String usd = account(owner, "USD");
        String category = jdbc.sql("SELECT id::text FROM categories WHERE user_id IS NULL AND name = 'Groceries'")
                .query(String.class).single();
        String match = create("/api/v1/transactions", owner,
                Map.of("accountId", inr, "categoryId", category, "direction", "DEBIT", "currency", "INR",
                        "amount", 42, "description", "Market groceries", "transactionDate", "2025-10-05"), "id");
        datedExpense(owner, inr, "INR", "Newer expense", 15, "2025-11-02");
        datedExpense(owner, usd, "USD", "Market", 17, "2025-10-05");
        datedExpense(other, account(other, "INR"), "INR", "Market", 999, "2025-10-05");
        create("/api/v1/transactions", owner, Map.of("accountId", inr, "direction", "CREDIT",
                "currency", "INR", "amount", 5, "description", "Market refund", "transactionDate", "2025-10-05"), "id");

        mvc.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + owner)
                        .param("search", "MARKET").param("accountId", inr).param("categoryId", category)
                        .param("from", "2025-10-05").param("to", "2025-10-05")
                        .param("type", "EXPENSE").param("size", "1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value(match));

        mvc.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + owner)
                        .param("search", "market").param("spendingMonth", "2025-10").param("currency", "INR"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].id").value(match));

        mvc.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + other)
                        .param("accountId", inr))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalElements").value(0));
    }

    @Test
    void directSpendingComparisonUsesOneProviderCallAndKeepsFollowUpFilters() throws Exception {
        String owner = register("direct-comparison-owner@example.test");
        String other = register("direct-comparison-other@example.test");
        String inr = account(owner, "INR");
        datedExpense(owner, inr, "INR", "Metro Grocery", 170, "2025-06-03");
        datedExpense(owner, inr, "INR", "Metro Grocery", 125, "2025-05-03");
        datedExpense(owner, inr, "INR", "Other store", 600, "2025-06-03");
        datedExpense(other, account(other, "INR"), "INR", "Metro Grocery", 999, "2025-06-03");
        when(copilotModel.isAvailable()).thenReturn(true);
        when(copilotModel.respond(anyMap())).thenAnswer(invocation -> {
            String input = json.writeValueAsString(invocation.<Map<String, Object>>getArgument(0).get("input"));
            assertThat(input).contains("Metro Grocery", "How does that compare with May?");
            return agentCall("compare_transactions", "compare-once", Map.ofEntries(
                    Map.entry("start", "2025-06-01"), Map.entry("end", "2025-06-30"),
                    Map.entry("previousStart", "2025-05-01"), Map.entry("previousEnd", "2025-05-31"),
                    Map.entry("direction", "DEBIT"), Map.entry("merchant", "Metro Grocery"),
                    Map.entry("category", ""), Map.entry("account", ""), Map.entry("groupBy", "NONE"),
                    Map.entry("delivery", "DIRECT")));
        });

        var payload = Map.of("question", "How does that compare with May?", "consent", true,
                "history", List.of(Map.of("role", "user", "content", "Show my June spending at Metro Grocery.")));
        String response = mvc.perform(post("/api/v1/copilot/chat").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(payload)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(response).path("data").path("answer").asText())
                .contains("INR 170", "INR 125", "+45 INR", "Metro Grocery")
                .doesNotContain("600", "999");
        verify(copilotModel).respond(anyMap());

        var stream = mvc.perform(post("/api/v1/copilot/chat").param("stream", "true")
                        .header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(payload)))
                .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(stream.getContentType()).startsWith("application/x-ndjson");
        var lines = stream.getContentAsString().lines().toList();
        assertThat(lines).hasSize(3);
        assertThat(json.readTree(lines.get(0)).path("stage").asText()).isEqualTo("provider");
        assertThat(json.readTree(lines.get(1)).path("stage").asText()).isEqualTo("records");
        assertThat(json.readTree(lines.get(2)).path("data")).isEqualTo(json.readTree(response).path("data"));
        verify(copilotModel, org.mockito.Mockito.times(2)).respond(anyMap());
    }

    @Test
    void planningSummariesArePrivateAndWorkWithoutProviderQuota() throws Exception {
        String owner = register("summary-owner@example.test");
        String other = register("summary-other@example.test");
        create("/api/v1/planning/goals", owner, Map.of("name", "Travel", "currency", "INR",
                "targetAmount", 5000, "savedAmount", 1000.25), null);
        String question = "What is the progress of my savings goals?";
        String result = summaryAnswer(owner, question, true);
        assertThat(result).contains("Travel", "INR 3999.75 remaining", "/planning?month=2025-06");
        assertThat(summaryAnswer(other, question, false)).contains("No savings goals").doesNotContain("Travel");
        assertThat(summaryAnswer(owner, "Show my account balances", false)).contains("No active accounts");
        assertThat(summaryAnswer(owner, "Show my budgets", false)).contains("No budgets were found for 2025-06");
        assertThat(summaryAnswer(owner, "Show upcoming bills and income", false)).contains("No outstanding scheduled items");
        mvc.perform(post("/api/v1/copilot/chat").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(
                                Map.of("question", "Show my goals in USD", "consent", false))))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(copilotModel);
    }

    private String summaryAnswer(String token, String question, boolean consent) throws Exception {
        return summaryAnswer(token, question, consent, "2025-06");
    }

    private String summaryAnswer(String token, String question, boolean consent, String month) throws Exception {
        return mvc.perform(post("/api/v1/copilot/chat").header("Authorization", "Bearer " + token)
                        .contentType("application/json").content(json.writeValueAsBytes(
                                Map.of("question", question, "consent", consent, "month", month))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    @Test
    void conversationalCopilotLooksUpOnlyOwnerDataAndResolvesOnlyRealSources() throws Exception {
        String owner = register("agent-owner@example.test");
        String other = register("agent-other@example.test");
        String inr = account(owner, "INR");
        String usd = account(owner, "USD");
        String evidence = datedExpense(owner, inr, "INR", "Local market", 125, "2025-06-03");
        datedExpense(owner, usd, "USD", "Books", 40, "2025-06-02");
        datedExpense(other, account(other, "INR"), "INR", "Another user's merchant", 999, "2025-06-03");

        var history = List.of(Map.of("role", "user", "content", "Tell me about June."),
                Map.of("role", "assistant", "content", "Would you like to review spending?"));
        var payload = Map.of("question", "Yes, show my spending and the market charge.", "consent", true,
                "month", "2025-06", "history", history);
        mvc.perform(post("/api/v1/copilot/chat").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(
                                Map.of("question", "Show my spending", "consent", false))))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(copilotModel);

        var filters = Map.of("start", "2025-06-01", "end", "2025-06-30",
                "direction", "DEBIT", "merchant", "", "category", "", "account", "");
        var round = new java.util.concurrent.atomic.AtomicInteger();
        when(copilotModel.isAvailable()).thenReturn(true);
        when(copilotModel.respond(anyMap())).thenAnswer(invocation -> {
            Map<String, Object> request = invocation.getArgument(0);
            assertThat(request.get("store")).isEqualTo(false);
            String input = json.writeValueAsString(request.get("input"));
            assertThat(input).contains("Tell me about June.", "Yes, show my spending", "Would you like to review spending?");
            if (round.getAndIncrement() == 0) {
                var args = new java.util.HashMap<String, String>(filters);
                args.put("groupBy", "NONE");
                return agentCall("analyze_transactions", "total_call", args);
            }
            assertThat(input).contains("function_call_output", "total_call", "125.0000", "40.0000");
            assertThat(input).doesNotContain("999.0000", "Another user's merchant", evidence);
            if (round.get() == 2) {
                var args = new java.util.HashMap<String, String>(filters);
                args.put("merchant", "Local market");
                args.put("sortBy", "RECENT");
                return agentCall("find_transactions", "evidence_call", args);
            }
            assertThat(input).contains("evidence_call", "Local market").doesNotContain(evidence);
            return json.valueToTree(Map.of("output", List.of(Map.of("type", "message", "content", List.of(Map.of(
                    "type", "output_text", "text", json.writeValueAsString(Map.of(
                            "answer", "You spent INR 999 this month. {{F1}} {{F3}} {{F999}}",
                            "sourceRefs", List.of("S1", "S2", "S999")))))))));
        });

        mvc.perform(post("/api/v1/copilot/chat").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.answer").value(org.hamcrest.Matchers.allOf(
                        org.hamcrest.Matchers.containsString("INR 125"), org.hamcrest.Matchers.containsString("USD 40"),
                        org.hamcrest.Matchers.containsString("Local market"),
                        org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("999")))))
                .andExpect(jsonPath("$.data.sources.length()").value(2))
                .andExpect(jsonPath("$.data.sources[1].path").value("/transactions?evidence=" + evidence));
    }

    @Test
    void copilotUsesBackendComparisonMathAndShowsWhenAPeriodHasNoRecords() throws Exception {
        String owner = register("agent-comparison@example.test");
        String inr = account(owner, "INR");
        String usd = account(owner, "USD");
        datedExpense(owner, inr, "INR", "Market", 100, "2025-05-12");
        datedExpense(owner, inr, "INR", "Market", 125, "2025-06-03");
        datedExpense(owner, usd, "USD", "Books", 40, "2025-06-02");

        var args = new java.util.HashMap<>(Map.of("start", "2025-06-01", "end", "2025-06-10",
                "previousStart", "2025-05-11", "previousEnd", "2025-05-20", "direction", "DEBIT",
                "merchant", "", "category", "", "account", "", "groupBy", "NONE"));
        when(copilotModel.isAvailable()).thenReturn(true);
        when(copilotModel.respond(anyMap())).thenReturn(agentCall("compare_transactions", "compare", args),
                agentReply("Spending fell 80%. {{F1}}", List.of("S1")));

        mvc.perform(post("/api/v1/copilot/chat").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(
                                Map.of("question", "Compare my spending in these periods", "consent", true))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.answer").value(org.hamcrest.Matchers.allOf(
                        org.hamcrest.Matchers.containsString("INR 125 vs. INR 100"),
                        org.hamcrest.Matchers.containsString("+25 INR (+25%)"),
                        org.hamcrest.Matchers.containsString("USD 40 vs. no recorded entries"),
                        org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("80%")))))
                .andExpect(jsonPath("$.data.sources.length()").value(1));
    }

    @Test
    void copilotDoesNotAnswerWithUnsupportedPersonalData() throws Exception {
        String owner = register("agent-no-evidence@example.test");
        when(copilotModel.isAvailable()).thenReturn(true);
        when(copilotModel.respond(anyMap())).thenReturn(agentReply("You spent INR 9000 this month.", List.of()));

        mvc.perform(post("/api/v1/copilot/chat").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(
                                Map.of("question", "How much did I spend?", "consent", true))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.answer").value(org.hamcrest.Matchers.containsString("couldn’t verify")))
                .andExpect(jsonPath("$.data.sources").isEmpty());
    }

    private JsonNode agentReply(String answer, List<String> sources) throws Exception {
        return json.valueToTree(Map.of("output", List.of(Map.of("type", "message", "content", List.of(Map.of(
                "type", "output_text", "text", json.writeValueAsString(Map.of("answer", answer, "sourceRefs", sources))))))));
    }

    @Test
    void copilotDoesNotSendAConversationWhenConsentNamesADifferentProvider() throws Exception {
        String owner = register("agent-provider-consent@example.test");
        when(copilotModel.providerName()).thenReturn("Groq");

        mvc.perform(get("/api/v1/copilot/status").header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.provider").value("Groq"));
        mvc.perform(post("/api/v1/copilot/chat").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(Map.of(
                                "question", "Check this test", "consent", true, "provider", "OpenAI"))))
                .andExpect(status().isConflict());

        verify(copilotModel, never()).respond(anyMap());
    }

    private JsonNode agentCall(String name, String id, Map<String, String> arguments) throws Exception {
        return json.valueToTree(Map.of("output", List.of(Map.of("type", "function_call", "call_id", id,
                "name", name, "arguments", json.writeValueAsString(arguments)))));
    }

    @Test
    void copilotTotalsAndEvidenceOnlyIncludeTheSignedInUsersExpenses() throws Exception {
        String owner = register("copilot-owner@example.test");
        String other = register("copilot-other@example.test");
        String inrAccount = account(owner, "INR");
        String usdAccount = account(owner, "USD");
        importExpense(owner, inrAccount);
        expense(owner, usdAccount, "USD", 10);
        expense(other, account(other, "INR"), "INR", 900);

        String spending = mvc.perform(get("/api/v1/copilot/spending?month=2026-11")
                        .header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.current.length()").value(2))
                .andExpect(jsonPath("$.data.current[0].currency").value("INR"))
                .andExpect(jsonPath("$.data.current[0].amount").value(500))
                .andExpect(jsonPath("$.data.current[1].amount").value(10))
                .andExpect(jsonPath("$.data.evidence.length()").value(2))
                .andReturn().getResponse().getContentAsString();

        String evidence = json.readTree(spending).path("data").path("evidence").get(0).path("id").asText();
        mvc.perform(get("/api/v1/transactions/" + evidence).header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.amount").value(500));

        mvc.perform(get("/api/v1/transactions/" + evidence).header("Authorization", "Bearer " + other))
                .andExpect(status().isNotFound());
    }

    @Test
    void briefComparesCurrenciesSeparatelyAndDismissesOnlyTheCurrentFinding() throws Exception {
        String owner = register("brief-owner@example.test");
        String other = register("brief-other@example.test");
        String inr = account(owner, "INR");
        String savings = create("/api/v1/accounts", owner,
                Map.of("name", "Savings", "type", "BANK_ACCOUNT", "currency", "INR"), "id");
        String usd = account(owner, "USD");
        datedExpense(owner, inr, "INR", "Broadband", 100, "2025-03-05");
        datedExpense(owner, inr, "INR", "Broadband", 100, "2025-04-05");
        String broadband = datedExpense(owner, inr, "INR", " broadband ", 125, "2025-05-05");
        datedExpense(owner, inr, "INR", "Streaming", 100, "2025-04-12");
        datedExpense(owner, inr, "INR", "Streaming", 100, "2025-05-12");
        datedExpense(owner, usd, "USD", "Books", 25, "2025-04-10");
        datedExpense(owner, usd, "USD", "Shop", 50, "2025-05-11");
        datedExpense(other, account(other, "INR"), "INR", "Private expense", 999, "2025-05-05");

        mvc.perform(post("/api/v1/transactions/transfer")
                        .header("Authorization", "Bearer " + owner).contentType("application/json")
                        .content(json.writeValueAsBytes(Map.of("sourceAccountId", inr, "destinationAccountId", savings,
                                "amount", 2_000, "transactionDate", "2025-05-06"))))
                .andExpect(status().isCreated());

        String path = "/api/v1/dashboard/brief?month=2025-05";
        String response = mvc.perform(get(path).header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.periods.currentEnd").value("2025-05-31"))
                .andExpect(jsonPath("$.data.findings.length()").value(3))
                .andExpect(jsonPath("$.data.findings[0].kind").value("SPENDING_CHANGE"))
                .andExpect(jsonPath("$.data.findings[0].currency").value("USD"))
                .andExpect(jsonPath("$.data.findings[0].previousAmount").value(25))
                .andExpect(jsonPath("$.data.findings[0].currentAmount").value(50))
                .andExpect(jsonPath("$.data.findings[1].kind").value("RECURRING_CANDIDATE"))
                .andExpect(jsonPath("$.data.findings[2].kind").value("RECURRING_INCREASE"))
                .andExpect(jsonPath("$.data.findings[2].evidence[0].id").value(broadband))
                .andReturn().getResponse().getContentAsString();
        String findingId = json.readTree(response).path("data").path("findings").get(0).path("id").asText();
        String dismissPath = "/api/v1/dashboard/brief/dismissals/" + findingId;

        mvc.perform(put(dismissPath).header("Authorization", "Bearer " + other)).andExpect(status().isNoContent());
        mvc.perform(get(path).header("Authorization", "Bearer " + owner))
                .andExpect(jsonPath("$.data.findings[0].id").value(findingId));
        mvc.perform(put(dismissPath).header("Authorization", "Bearer " + owner)).andExpect(status().isNoContent());
        mvc.perform(put(dismissPath).header("Authorization", "Bearer " + owner)).andExpect(status().isNoContent());
        mvc.perform(get(path).header("Authorization", "Bearer " + owner))
                .andExpect(jsonPath("$.data.findings.length()").value(2));

        datedExpense(owner, usd, "USD", "Shop", 25, "2025-05-20");
        String updated = mvc.perform(get(path).header("Authorization", "Bearer " + owner))
                .andExpect(jsonPath("$.data.findings[0].currentAmount").value(75))
                .andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(updated).path("data").path("findings").get(0).path("id").asText())
                .isNotEqualTo(findingId);
    }

    private String datedExpense(String token, String accountId, String currency, String merchant,
                                int amount, String date) throws Exception {
        return create("/api/v1/transactions", token,
                Map.of("accountId", accountId, "direction", "DEBIT", "currency", currency,
                        "amount", amount, "description", merchant, "merchant", merchant, "transactionDate", date), "id");
    }

    @Test
    void statementReviewSkipsMatchesPersistsRulesAndReturnsTheSameBatchOnRetry() throws Exception {
        String token = register("statement-review@example.test");
        String other = register("another-statement-review@example.test");
        String account = account(token, "INR");
        String otherAccount = account(other, "INR");
        String existing = datedExpense(token, account, "INR", "Store", 50, "2025-06-01");
        var preview = preview(token, account, """
                Date,Description,Merchant,Debit,Credit
                2025-06-01, STORE ,Store,50.0000,
                2025-06-02,Supermarket groceries,LOCAL   MARKET,75,
                2025-06-02,Supermarket groceries,LOCAL   MARKET,75.00,
                invalid,Unparseable,,20,
                """);
        String previewToken = preview.path("fileToken").asText();
        var rows = preview.path("previewRows");
        assertThat(preview.path("duplicateRows").asInt()).isEqualTo(2);
        assertThat(rows.get(0).path("matchingTransactionId").asText()).isEqualTo(existing);
        assertThat(rows.get(1).path("suggestedCategoryName").asText()).isEqualTo("Groceries");
        assertThat(rows.get(2).path("duplicateReason").asText()).isEqualTo("IN_FILE");
        assertThat(rows.get(3).path("validationError").asText()).isNotBlank();

        mvc.perform(get("/api/v1/transactions/import/previews/" + previewToken + "/rows")
                        .header("Authorization", "Bearer " + other))
                .andExpect(status().isBadRequest());
        var review = Map.of("rowNumber", 2,
                "categoryId", "00000000-0000-0000-0000-000000000018", "saveRule", true);
        var payload = Map.of("fileToken", previewToken, "accountId", account, "skipDuplicates", true,
                "reviews", List.of(review), "reviewedExceptions", true);
        var first = confirm(token, payload);
        assertThat(first.path("successfulRows").asInt()).isEqualTo(1);
        assertThat(first.path("duplicateRows").asInt()).isEqualTo(2);
        assertThat(first.path("rejectionDetails").get(0).path("rowNumber").asInt()).isEqualTo(4);
        assertThat(confirm(token, payload).path("id").asText()).isEqualTo(first.path("id").asText());

        String later = """
                Date,Description,Merchant,Debit,Credit
                2025-06-03,Another supermarket trip,local market,90,
                """;
        var next = preview(token, account, later);
        assertThat(next.path("previewRows").get(0).path("suggestedCategoryName").asText()).isEqualTo("Shopping");
        assertThat(next.path("previewRows").get(0).path("savedRule").asBoolean()).isTrue();
        assertThat(preview(other, otherAccount, later).path("previewRows").get(0).path("savedRule").asBoolean()).isFalse();

        mvc.perform(get("/api/v1/transactions/imports").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").value(1));

        confirm(token, Map.of("fileToken", next.path("fileToken").asText(), "accountId", account, "skipDuplicates", true));
        mvc.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content[0].categoryName").value("Shopping"));

        var override = preview(token, account, later.replace("2025-06-03", "2025-06-04"));
        confirm(token, Map.of("fileToken", override.path("fileToken").asText(), "accountId", account,
                "skipDuplicates", true, "reviews", List.of(Map.of("rowNumber", 1, "saveRule", false))));
        mvc.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content[0].categoryId").doesNotExist());
    }

    @Test
    void narrationEstimatesAreReviewableAndLearnedUpiRulesStayPrivate() throws Exception {
        String token = register("narration-test@example.test");
        String account = account(token, "INR");
        var preview = preview(token, account, """
                Date,Description,Debit,Credit
                2026-11-01,UPI/DR/123456789012/Someone/corner42@bank,20,
                2026-11-01,UPI/DR/123456789013/zepto@pay,500,
                2026-11-01,UPI/DR/123456789014/chaayos@bank,75,
                2026-11-01,UPI/CR/123456789015/zepto@pay,,500
                2026-11-01,IMPS BRN SALARY TRF BY-SAMPLE,,900
                2026-11-01,NEFT Dr-123-LOAN EMI,90,
                2026-11-01,UPI/DR/123456789016/zepto@pay/REFUND,10,
                2026-11-01,UPI/DR/123456789017/zepto@bank/uber@pay,20,
                """);
        var rows = preview.path("previewRows");
        assertThat(rows.get(0).hasNonNull("estimatedCategory")).isFalse();
        assertThat(rows.get(0).path("normalizedMerchant").asText()).isEqualTo("corner42@bank");
        assertThat(rows.get(1).path("estimatedCategory").asText()).isEqualTo("Groceries");
        assertThat(rows.get(2).path("estimatedCategory").asText()).isEqualTo("Café purchases");
        assertThat(rows.get(3).hasNonNull("estimatedCategory")).isFalse();
        assertThat(rows.get(4).path("estimatedCategory").asText()).isEqualTo("Salary");
        assertThat(rows.get(5).path("estimatedCategory").asText()).isEqualTo("Loan Payment");
        assertThat(rows.get(6).path("estimatedCategory").asText()).isEqualTo("Refund or reversal");
        assertThat(rows.get(7).hasNonNull("estimatedCategory")).isFalse();
        assertThat(rows.get(7).path("normalizedMerchant").asText()).isEmpty();
        confirm(token, Map.of("fileToken", preview.path("fileToken").asText(), "accountId", account,
                "skipDuplicates", true, "reviews", List.of(Map.of("rowNumber", 1,
                        "categoryId", "00000000-0000-0000-0000-000000000011", "saveRule", true))));
        String later = """
                Date,Description,Debit,Credit
                2026-11-02,UPI/DR/222222222222/CORNER42@bank,30,
                2026-11-02,UPI/CR/333333333333/corner42@bank,,30
                """;
        var next = preview(token, account, later).path("previewRows");
        assertThat(next.get(0).path("suggestedCategoryName").asText()).isEqualTo("Dining Out");
        assertThat(next.get(0).path("savedRule").asBoolean()).isTrue();
        assertThat(next.get(1).path("savedRule").asBoolean()).isFalse();
        String other = register("narration-other@example.test");
        assertThat(preview(other, account(other, "INR"), later).path("previewRows").get(0)
                .path("savedRule").asBoolean()).isFalse();
    }

    @Test
    void statementCurrencyMustMatchTheSelectedAccount() throws Exception {
        String token = register("currency-review@example.test");
        String account = account(token, "INR");
        for (String statement : List.of(
                "Date,Description,Debit,Currency\n2026-10-01,Tea,15,INR\n2026-10-02,Tea,10,USD",
                "Date,Description,Debit\n2026-10-01,Tea,EUR 12.34")) {
            var file = new MockMultipartFile("file", "currency.csv", "text/csv", statement.getBytes(StandardCharsets.UTF_8));
            mvc.perform(multipart("/api/v1/transactions/import/preview").file(file)
                            .param("accountId", account).param("includeAllRows", "true")
                            .header("Authorization", "Bearer " + token))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error.code").value("CURRENCY_MISMATCH"));
        }
        mvc.perform(get("/api/v1/transactions/imports").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
    }

    @Test
    void fullStatementPreviewMatchesBothPagesAndPreservesExactAmountsWithoutSaving() throws Exception {
        String token = register("full-statement-preview@example.test");
        String account = account(token, "INR");
        var csv = new StringBuilder("Date,Description,Debit,Credit\n");
        for (int i = 1; i <= 25; i++) {
            csv.append("2025-06-01,Tea stall ").append(i).append(",20,\n");
        }
        csv.append("""
                2025-06-02,Deposit,,123456789012345.6789
                invalid,Missing date,10,
                2025-06-01,Tea stall 1,20.00,
                """);

        var first = preview(token, account, csv.toString());
        assertThat(first.path("previewRows").size()).isEqualTo(25);
        String next = mvc.perform(get("/api/v1/transactions/import/previews/{token}/rows", first.path("fileToken").asText())
                        .param("page", "1").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var secondPage = json.readTree(next).path("data");
        assertThat(secondPage.size()).isEqualTo(3);

        var file = new MockMultipartFile("file", "review.csv", "text/csv", csv.toString().getBytes(StandardCharsets.UTF_8));
        String body = mvc.perform(multipart("/api/v1/transactions/import/preview").file(file)
                        .param("accountId", account).param("includeAllRows", "true")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var full = json.readTree(body).path("data");
        assertThat(full.path("totalRows").asInt()).isEqualTo(28);
        assertThat(full.path("validRows").asInt()).isEqualTo(26);
        assertThat(full.path("errorRows").asInt()).isEqualTo(1);
        assertThat(full.path("duplicateRows").asInt()).isEqualTo(1);
        var rows = full.path("previewRows");
        assertThat(rows.size()).isEqualTo(28);
        for (int i = 0; i < rows.size(); i++) {
            assertThat(rows.get(i)).isEqualTo(i < 25 ? first.path("previewRows").get(i) : secondPage.get(i - 25));
        }
        assertThat(rows.get(0).path("exactAmount").textValue()).isEqualTo("20.0000");
        assertThat(rows.get(25).path("exactAmount").textValue()).isEqualTo("123456789012345.6789");
        assertThat(rows.get(25).path("direction").asText()).isEqualTo("CREDIT");
        assertThat(rows.get(26).hasNonNull("validationError")).isTrue();
        assertThat(rows.get(26).hasNonNull("exactAmount")).isFalse();
        assertThat(rows.get(27).path("duplicateReason").asText()).isEqualTo("IN_FILE");
        assertThat(rows.get(27).path("exactAmount").textValue()).isEqualTo("20.0000");

        mvc.perform(get("/api/v1/transactions").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content").isEmpty());
        mvc.perform(get("/api/v1/transactions/imports").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
    }

    @Test
    void statementConfirmationKeepsOnlySelectedMatchesAndRejectsInvalidOverrides() throws Exception {
        String token = register("selective-statement-review@example.test");
        String account = account(token, "INR");
        datedExpense(token, account, "INR", "Bus", 15, "2025-06-02");
        var preview = preview(token, account, """
                Date,Description,Debit,Credit
                2025-06-01,Tea,20,
                2025-06-01,Tea,20,
                2025-06-02,Bus,15,
                2025-06-03,Snack,30,
                2025-06-03,Snack,30,
                invalid,Missing date,10,
                """);
        String fileToken = preview.path("fileToken").asText();
        assertThat(preview.path("duplicateRows").asInt()).isEqualTo(3);
        assertThat(preview.path("previewRows").get(1).path("duplicateReason").asText()).isEqualTo("IN_FILE");
        assertThat(preview.path("previewRows").get(2).path("duplicateReason").asText()).isEqualTo("EXISTING");

        for (int invalidRow : List.of(1, 6, 7)) {
            mvc.perform(post("/api/v1/transactions/import/confirm")
                            .header("Authorization", "Bearer " + token).contentType("application/json")
                            .content(json.writeValueAsBytes(Map.of("fileToken", fileToken, "accountId", account,
                                    "skipDuplicates", true, "keepDuplicateRows", List.of(2, invalidRow)))))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/v1/transactions/imports").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());

        var request = Map.of("fileToken", fileToken, "accountId", account,
                "skipDuplicates", true, "keepDuplicateRows", List.of(2, 3), "reviewedExceptions", true);
        var batch = confirm(token, request);
        assertThat(batch.path("successfulRows").asInt()).isEqualTo(4);
        assertThat(batch.path("duplicateRows").asInt()).isEqualTo(1);
        assertThat(batch.path("failedRows").asInt()).isEqualTo(1);
        assertThat(confirm(token, request).path("id")).isEqualTo(batch.path("id"));
        assertThat(jdbc.sql("SELECT description FROM transactions WHERE account_id = :account")
                .param("account", UUID.fromString(account)).query(String.class).list())
                .containsExactlyInAnyOrder("Tea", "Tea", "Bus", "Bus", "Snack");
    }

    @Test
    void overlappingConcurrentStatementConfirmationsImportEachMatchingRowOnce() throws Exception {
        String token = register("concurrent-import@example.test");
        String account = account(token, "INR");
        String csv = """
                Date,Description,Debit,Credit
                2025-06-02,Groceries,75,
                """;
        var first = preview(token, account, csv);
        var second = preview(token, account, csv);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var one = executor.submit(() -> confirm(token, Map.of("accountId", account,
                    "fileToken", first.path("fileToken").asText(), "skipDuplicates", true)));
            var two = executor.submit(() -> confirm(token, Map.of("accountId", account,
                    "fileToken", second.path("fileToken").asText(), "skipDuplicates", true)));
            assertThat(List.of(one.get().path("successfulRows").asInt(), two.get().path("successfulRows").asInt()))
                    .containsExactlyInAnyOrder(0, 1);
        }
    }

    @Test
    void planningUsesPostedSpendingAndLinksEachTransactionToAtMostOneOccurrence() throws Exception {
        String owner = register("planning-owner@example.test");
        String other = register("planning-other@example.test");
        String inr = account(owner, "INR");
        String usd = account(owner, "USD");
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Kolkata"));
        String month = YearMonth.from(today).toString();
        String categoryId = "00000000-0000-0000-0000-000000000010";
        String posted = create("/api/v1/transactions", owner, Map.of(
                "accountId", inr, "categoryId", categoryId, "amount", 90, "currency", "INR",
                "direction", "DEBIT", "description", "Groceries", "transactionDate", today.toString()), "id");
        create("/api/v1/transactions", owner, Map.of(
                "accountId", usd, "categoryId", categoryId, "amount", 50, "currency", "USD",
                "direction", "DEBIT", "description", "USD groceries", "transactionDate", today.toString()), "id");

        var budget = Map.of("categoryId", categoryId, "month", month, "currency", "INR", "amount", 300);
        String budgetId = create("/api/v1/planning/budgets", owner, budget, null);
        mvc.perform(post("/api/v1/planning/budgets").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(budget)))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("DUPLICATE_BUDGET"));
        var updatedBudget = Map.of("categoryId", categoryId, "month", month, "currency", "INR", "amount", 250);
        mvc.perform(put("/api/v1/planning/budgets/" + budgetId).header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(updatedBudget)))
                .andExpect(status().isOk());
        mvc.perform(put("/api/v1/planning/budgets/" + budgetId).header("Authorization", "Bearer " + other)
                        .contentType("application/json").content(json.writeValueAsBytes(updatedBudget)))
                .andExpect(status().isNotFound());

        create("/api/v1/planning/goals", owner,
                Map.of("name", "Emergency fund", "currency", "INR", "targetAmount", 5000, "savedAmount", 1000), null);
        var bill = Map.of("name", "Weekly groceries", "accountId", inr, "direction", "DEBIT", "amount", 110,
                "frequency", "WEEKLY", "firstDate", today.toString(), "active", true);
        String commitmentId = create("/api/v1/planning/commitments", owner, bill, null);
        var editedBill = Map.of("name", "Weekly groceries", "accountId", inr, "direction", "DEBIT", "amount", 125,
                "frequency", "WEEKLY", "firstDate", today.toString(), "active", true);
        mvc.perform(put("/api/v1/planning/commitments/" + commitmentId).header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(json.writeValueAsBytes(editedBill)))
                .andExpect(status().isOk());
        String incomeId = create("/api/v1/planning/commitments", owner, Map.of(
                "name", "Payday", "accountId", inr, "direction", "CREDIT", "amount", 500,
                "frequency", "MONTHLY", "firstDate", today.plusDays(1).toString(), "active", true), null);
        assertThat(incomeId).isNotBlank();

        String overview = "/api/v1/planning?month=" + month;
        mvc.perform(get(overview).header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.budgets[0].amount").value(250))
                .andExpect(jsonPath("$.data.budgets[0].spent").value(90))
                .andExpect(jsonPath("$.data.goals[0].savedAmount").value(1000))
                .andExpect(jsonPath("$.data.occurrences[0].amount").value(125))
                .andExpect(jsonPath("$.data.occurrences[0].transactionId").doesNotExist())
                .andExpect(jsonPath("$.data.occurrences[1].direction").value("CREDIT"));

        assertThat(summaryAnswer(owner, "Show my budgets", false, month.toString()))
                .contains("INR 90 spent of INR 250, remaining INR 160");
        assertThat(summaryAnswer(owner, "Show upcoming bills and income", false))
                .contains("Weekly groceries", "INR 125", "Payday", "INR 500");

        String occurrence = "/api/v1/planning/commitments/" + commitmentId + "/occurrences/" + today;
        mvc.perform(get(occurrence + "/candidates").header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].id").value(posted));
        mvc.perform(get(occurrence + "/candidates").header("Authorization", "Bearer " + other))
                .andExpect(status().isNotFound());

        byte[] posting = json.writeValueAsBytes(Map.of("transactionId", posted));
        mvc.perform(put(occurrence + "/posting").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(posting)).andExpect(status().isNoContent());
        mvc.perform(put(occurrence + "/posting").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(posting)).andExpect(status().isNoContent());
        String followingWeek = "/api/v1/planning/commitments/" + commitmentId + "/occurrences/" + today.plusWeeks(1);
        mvc.perform(put(followingWeek + "/posting").header("Authorization", "Bearer " + owner)
                        .contentType("application/json").content(posting))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("POSTING_ALREADY_LINKED"));

        mvc.perform(get(overview).header("Authorization", "Bearer " + owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.occurrences[0].transactionId").value(posted))
                .andExpect(jsonPath("$.data.budgets[0].spent").value(90));
        mvc.perform(get(overview).header("Authorization", "Bearer " + other))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.budgets").isEmpty())
                .andExpect(jsonPath("$.data.goals").isEmpty()).andExpect(jsonPath("$.data.commitments").isEmpty());
    }

    private JsonNode preview(String token, String account, String csv) throws Exception {
        var file = new MockMultipartFile("file", "review.csv", "text/csv", csv.getBytes(StandardCharsets.UTF_8));
        String body = mvc.perform(multipart("/api/v1/transactions/import/preview").file(file).param("accountId", account)
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(body).path("data");
    }

    private JsonNode confirm(String token, Map<String, ?> payload) throws Exception {
        String body = mvc.perform(post("/api/v1/transactions/import/confirm")
                        .header("Authorization", "Bearer " + token).contentType("application/json")
                        .content(json.writeValueAsBytes(payload)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(body).path("data");
    }

    private void importExpense(String token, String account) throws Exception {
        var file = new MockMultipartFile("file", "sample.csv", "text/csv", """
                Date,Description,Debit,Credit
                2026-11-06,Sample groceries,500,
                """.getBytes(StandardCharsets.UTF_8));
        String preview = mvc.perform(multipart("/api/v1/transactions/import/preview").file(file)
                        .param("accountId", account).header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        var data = json.readTree(preview).path("data");
        var confirmation = Map.of("fileToken", data.path("fileToken").asText(),
                "accountId", account, "mapping", data.path("suggestedMapping"), "skipDuplicates", true);
        mvc.perform(post("/api/v1/transactions/import/confirm")
                        .header("Authorization", "Bearer " + token)
                        .contentType("application/json").content(json.writeValueAsBytes(confirmation)))
                .andExpect(status().isOk());
    }

    private String register(String email) throws Exception {
        return create("/api/v1/auth/register", null,
                Map.of("email", email, "password", "integration-test-password", "displayName", "Test user"),
                "accessToken");
    }

    private String account(String token, String currency) throws Exception {
        return create("/api/v1/accounts", token,
                Map.of("name", currency + " Checking", "type", "BANK_ACCOUNT", "currency", currency), "id");
    }

    private String expense(String token, String account, String currency, int amount) throws Exception {
        return create("/api/v1/transactions", token,
                Map.of("accountId", account, "direction", "DEBIT", "currency", currency, "amount", amount,
                        "description", "Test expense", "transactionDate", "2026-11-05"), "id");
    }

    private String create(String path, String token, Map<String, ?> payload, String field) throws Exception {
        var request = post(path).contentType("application/json").content(json.writeValueAsBytes(payload));
        if (token != null) {
            request.header("Authorization", "Bearer " + token);
        }
        String body = mvc.perform(request).andExpect(status().isCreated()).andReturn()
                .getResponse().getContentAsString();
        JsonNode data = json.readTree(body).path("data");
        return field == null ? data.asText() : data.path(field).asText();
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class DatabaseConfiguration {

        @Bean
        @ServiceConnection
        PostgreSQLContainer<?> postgres() {
            return new PostgreSQLContainer<>("postgres:16-alpine");
        }
    }

    @Test
    void queuedPreviewRemainsPrivateAndDoesNotImport() throws Exception {
        String owner = register("job-owner@example.test"), other = register("job-other@example.test");
        String id = account(owner, "INR");
        String base = "/api/v1/transactions/import/jobs";
        var file = new MockMultipartFile("file", "sample.csv", "text/csv",
                "Date,Description,Debit\n2024-02-01,Sample,1.25".getBytes(StandardCharsets.UTF_8));
        var start = mvc.perform(multipart(base).file(file).param("accountId", id)
                .header("Authorization", "Bearer " + owner)).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.data.state").value("PENDING")).andReturn().getResponse();
        String url = base + "/" + json.readTree(start.getContentAsString()).path("data").path("id").asText();
        mvc.perform(get(url).header("Authorization", "Bearer " + other)).andExpect(status().isBadRequest());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(url)
                .header("Authorization", "Bearer " + other)).andExpect(status().isBadRequest());
        for (int i = 0; i < 100; i++) {
            var body = mvc.perform(get(url).header("Authorization", "Bearer " + owner))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
            if (body.contains("READY_FOR_REVIEW")) break;
            Thread.sleep(25);
        }
        mvc.perform(get(url).header("Authorization", "Bearer " + owner)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.preview.previewRows[0].exactAmount").value("1.2500"));
        mvc.perform(get("/api/v1/transactions/imports").header("Authorization", "Bearer " + owner))
                .andExpect(jsonPath("$.data").isEmpty());
    }

    @Test
    void correctedPreviewIsPrivateAndRebalancesBeforeExplicitConfirmation() throws Exception {
        String token = register("correct-owner@example.test"), other = register("correct-other@example.test");
        String id = account(token,"INR");
        var p = preview(token, id, """
            Date,Description,Debit,Credit,Balance,Opening Balance,Statement Closing Balance
            2024-02-01,UPI/DR/111122223333/Rahul/rahul@upi,25,,75,100,65
            2024-02-02,Check me,19,,65,,
            """);
        assertThat(p.path("errorRows").asInt()).isEqualTo(1);
        String original = p.path("fileToken").asText();
        mvc.perform(post("/api/v1/transactions/import/confirm").header("Authorization","Bearer "+token)
                .contentType("application/json").content(json.writeValueAsBytes(Map.of("fileToken",original,"accountId",id))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("REVIEW_REQUIRED"));
        var correction = Map.of("rowNumber",2,"date","2024-02-02","merchant","Rahul","description","Reviewed",
                "amount","10.00","direction","DEBIT","confirmed",true);
        String url = "/api/v1/transactions/import/previews/"+original+"/correct";
        mvc.perform(post(url).header("Authorization","Bearer "+other).contentType("application/json")
                .content(json.writeValueAsBytes(correction))).andExpect(status().isBadRequest());
        String next = mvc.perform(post(url).header("Authorization","Bearer "+token).contentType("application/json")
                .content(json.writeValueAsBytes(correction))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reconciliation.status").value("MATCH"))
                .andExpect(jsonPath("$.data.errorRows").value(0)).andReturn().getResponse().getContentAsString();
        mvc.perform(get("/api/v1/transactions/import/previews/"+original+"/rows").header("Authorization","Bearer "+token))
                .andExpect(status().isBadRequest());
        var payload=Map.of("fileToken",json.readTree(next).path("data").path("fileToken").asText(),
                "accountId",id,"reviewedExceptions",true);
        assertThat(confirm(token,payload).path("successfulRows").asInt()).isEqualTo(2);
        assertThat(ledgerChat(token,"How much did I send to Rahul in February 2024?").path("answer").asText()).contains("INR 35.00");
        assertThat(ledgerChat(other,"How much did I send to Rahul in February 2024?").path("answer").asText()).doesNotContain("35.00");
        assertThat(ledgerChat(token,"How much did Rahul send me in February 2024?").path("answer").asText()).contains("No matching");
        verifyNoInteractions(copilotModel);
    }

    @Test
    void explicitTransferAndRuleChangesStayInOwnerScope() throws Exception {
        String owner = register("pair-review@example.test"), other = register("pair-other@example.test");
        String first = account(owner,"INR");
        String second = create("/api/v1/accounts",owner,Map.of("name","Savings","type","BANK_ACCOUNT","currency","INR"),"id");
        var debit = preview(owner,first,"Date,Description,Debit,Credit\n2024-02-10,UPI/DR/888811112222/Sample/corner@upi,25,\n");
        confirm(owner, Map.of("fileToken",debit.path("fileToken").asText(),"accountId",first,"reviews",
                List.of(Map.of("rowNumber",1,"categoryId","00000000-0000-0000-0000-000000000011","saveRule",true))));
        String rules = "/api/v1/transactions/import/rules";
        mvc.perform(get(rules).header("Authorization","Bearer "+other)).andExpect(jsonPath("$.data").isEmpty());
        var change = Map.of("merchant","corner@upi","direction","DEBIT","categoryId","00000000-0000-0000-0000-000000000018");
        mvc.perform(put(rules).header("Authorization","Bearer "+other).contentType("application/json")
                .content(json.writeValueAsBytes(change))).andExpect(status().isBadRequest());
        mvc.perform(put(rules).header("Authorization","Bearer "+owner).contentType("application/json")
                .content(json.writeValueAsBytes(change))).andExpect(status().isOk()).andExpect(jsonPath("$.data[0].categoryId").value(change.get("categoryId")));
        mvc.perform(put(rules).header("Authorization","Bearer "+owner).contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("merchant","corner@upi","direction","DEBIT"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
        var credit = preview(owner,second,"Date,Description,Debit,Credit\n2024-02-10,UPI/CR/888811112222/Sample,,25\n");
        assertThat(credit.path("previewRows").get(0).hasNonNull("possibleTransferId")).isTrue();
        var payload = Map.of("fileToken",credit.path("fileToken").asText(),"accountId",second,"transferRows",List.of(1));
        assertThat(confirm(owner,payload).path("successfulRows").asInt()).isEqualTo(1);
        assertThat(ledgerChat(owner,"Internal transfers February 2024").path("answer").asText()).contains("INR 25.00");
        assertThat(ledgerChat(owner,"Spending February 2024").path("answer").asText()).contains("No matching");
    }

    @Test
    void contextLoads() {
    }
}

