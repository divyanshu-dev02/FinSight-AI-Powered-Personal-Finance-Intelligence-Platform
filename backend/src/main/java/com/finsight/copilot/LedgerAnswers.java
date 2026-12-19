package com.finsight.copilot;

import com.finsight.analytics.service.SpendingPeriods;
import com.finsight.identity.entity.User;
import com.finsight.transactions.repository.TransactionRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Pattern;

@Service
class LedgerAnswers {
    private static final Pattern TOTAL = Pattern.compile("how much did i spend this month|what did i spend this month|total spending this month");
    private static final Pattern GROCERIES = Pattern.compile("how much did i spend on groceries last month|grocery spending last month|groceries last month");
    private static final Pattern COMPARE = Pattern.compile("compare (?:my )?spending this month (?:with|to|vs) last month|how does my spending this month compare (?:with|to) last month");
    private static final Pattern FOLLOW_UP = Pattern.compile("how does that compare (?:with|to) last month");
    private static final PageRequest EVIDENCE = PageRequest.of(0, 3);

    private final TransactionRepository transactions;

    private final FinanceQuestions questions;

    LedgerAnswers(TransactionRepository transactions, FinanceQuestions questions) {
        this.questions = questions;
        this.transactions = transactions;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Optional<CopilotAgent.Answer> answer(User user, CopilotAgent.Request request, LocalDate today) {
        String question = normalize(request.question());
        boolean groceries = GROCERIES.matcher(question).matches();
        boolean followUp = FOLLOW_UP.matcher(question).matches();
        boolean compare = COMPARE.matcher(question).matches();
        if (followUp) {
            var previousQuestion = request.history() == null ? Optional.<String>empty() : request.history().stream()
                    .filter(message -> "user".equals(message.role()))
                    .map(CopilotAgent.Message::content).reduce((first, last) -> last);
            if (previousQuestion.isPresent() && !TOTAL.matcher(normalize(previousQuestion.get())).matches()) {
                return Optional.empty();
            }
            compare = true;
        }
        if (!compare && !groceries && !TOTAL.matcher(question).matches()) return questions.answer(user, request, today);

        YearMonth current = YearMonth.from(today);
        SpendingPeriods periods = SpendingPeriods.comparable(current, today);
        List<CopilotTools.Citation> sources = new ArrayList<>();
        String answer;
        if (groceries) {
            YearMonth previous = current.minusMonths(1);
            answer = describe(user, "Grocery spending last month", previous.atDay(1), previous.atEndOfMonth(), true, sources);
        } else if (compare) {
            answer = describe(user, "This month", periods.currentStart(), periods.currentEnd(), false, sources)
                    + "\n\n" + describe(user, "Last month", periods.previousStart(), periods.previousEnd(), false, sources);
        } else {
            answer = describe(user, "Spending this month", current.atDay(1), today, false, sources);
        }
        return Optional.of(new CopilotAgent.Answer(answer + "\n\nRecorded debits from active accounts. Transfers and credits, including refunds recorded as credits, are excluded.", sources));
    }

    private String describe(User user, String label, LocalDate start, LocalDate end, boolean groceries,
                            List<CopilotTools.Citation> sources) {
        var totals = groceries ? transactions.categorySpendingByCurrency(user, start, end, "Groceries")
                : transactions.spendingByCurrency(user, start, end);
        if (!totals.isEmpty()) {
            var examples = groceries ? transactions.recentCategoryExpenses(user, start, end, "Groceries", EVIDENCE)
                    : transactions.recentExpenses(user, start, end, EVIDENCE);
            for (var transaction : examples) {
                sources.add(new CopilotTools.Citation(transaction.getId().toString(),
                        transaction.getTransactionDate() + " · " + transaction.getDescription() + " · "
                                + money(transaction.getCurrency(), transaction.getAmount()), "/transactions?evidence=" + transaction.getId()));
            }
        }
        String amounts = totals.isEmpty() ? "No matching expenses." : String.join("\n", totals.stream()
                .map(total -> money(total.getCurrency(), total.getAmount())).toList());
        return label + " (" + start + " to " + end + ")\n" + amounts;
    }

    static String normalize(String question) {
        return question.toLowerCase(Locale.ROOT).strip().replaceAll("[?!.]+$", "").strip().replaceAll("\\s+", " ");
    }

    static String money(String currency, BigDecimal amount) {
        var exact = amount.stripTrailingZeros();
        return currency + " " + exact.setScale(Math.max(2, exact.scale())).toPlainString();
    }
}
