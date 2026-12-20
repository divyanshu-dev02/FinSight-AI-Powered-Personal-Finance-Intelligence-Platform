package com.finsight.copilot;

import com.finsight.identity.entity.User;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.regex.Pattern;

/** A complete match is required before any database query runs. */
@Service
class FinanceQuestions {
    private static final String DATE = "\\d{4}-\\d{2}-\\d{2}";
    private static final String PERIOD = "(?:today|yesterday|this month|last month|this year|last year|"
            + "last \\d{1,3} days|\\d{4}-\\d{2}|[a-z]{3,9} \\d{4}|"
            + "(?:from |between )?" + DATE + " (?:to|and) " + DATE + "|"
            + "आज|कल|इस महीने|पिछले महीने|इस साल|पिछले साल|पिछले \\d{1,3} दिन|is mahine mein|pichle mahine mein|is mahine|pichle mahine)";
    private static final Pattern PREFIX = Pattern.compile("^(" + PERIOD + ") (.+)$");
    private static final Pattern SUFFIX = Pattern.compile("^(.+?) (?:in |for |during |over the )?(" + PERIOD + ")$");
    private static final Pattern RANGE = Pattern.compile("(?:from |between )?(" + DATE + ") (?:to|and) (" + DATE + ")");
    private static final Pattern CATEGORY = Pattern.compile(
            "(.+?) on (groceries|dining out|rent & housing|utilities|transportation|entertainment|healthcare|education|shopping|personal care)");
    private static final Pattern FILTER = Pattern.compile("(.+?) (at|on|from account) \"([^\"]{1,100})\"");
    private static final DateTimeFormatter MONTH = new java.time.format.DateTimeFormatterBuilder()
            .parseCaseInsensitive().appendPattern("MMMM uuuu").toFormatter(Locale.ENGLISH);
    private static final DateTimeFormatter SHORT_MONTH = new java.time.format.DateTimeFormatterBuilder()
            .parseCaseInsensitive().appendPattern("MMM uuuu").toFormatter(Locale.ENGLISH);

    enum Metric {
        SENT("Sent to", "को भेजे", "sent to"),
        RECEIVED("Received from", "से मिले", "received from"),
        TRANSFERS("Outgoing internal transfers", "अपने खातों में ट्रांसफ़र", "internal transfers|how much money was transferred between my accounts|own account transfers"),
        UNASSIGNED("Uncategorized debits", "बिना श्रेणी के खर्च", "uncategorized payments|what transactions are still uncategorized|uncategorized spending"),
        FREQUENT("Most frequent payees", "बार-बार भुगतान", "most frequent payments|most frequent payees"),
        SPEND("Spending", "खर्च", "spending|expenses?|spend|expenditure|how much (?:did i spend|have i spent|i spent)|what did i spend|how much money did i spend|how much have i spent in total|कितना खर्च हुआ|खर्च|मैंने कितना खर्च किया|कुल खर्च|kitna kharcha hua|maine kitna kharch kiya|kitna kharch kiya|mera kharcha"),
        INCOME("Recorded credits (including refunds)", "कुल जमा (रिफंड सहित)", "income|credits|earnings|how much money came in|how much (?:did i earn|have i earned)|आय|कमाई|कितनी आय हुई|कुल आय|meri income"),
        NET("Net cash flow (credits minus debits)", "शुद्ध नकदी प्रवाह (जमा − खर्च)", "net cash flow|cash flow|net inflow|income minus expenses|शुद्ध नकदी प्रवाह|जमा और खर्च का अंतर"),
        COUNT("Number of expenses", "खर्चों की संख्या", "expense count|number of expenses|how many expenses did i have|खर्चों की संख्या"),
        LARGEST("Largest expense", "सबसे बड़ा खर्च", "largest (?:expense|purchase)|biggest (?:expense|purchase)|highest expense|सबसे बड़ा खर्च"),
        CATEGORY("Top spending categories", "सबसे अधिक खर्च वाली श्रेणियाँ", "top (?:spending )?categor(?:y|ies)|spending by category|category wise spending|which category did i spend the most on|श्रेणी के अनुसार खर्च"),
        MERCHANT("Top merchants by spending", "सबसे अधिक खर्च वाले व्यापारी", "who received most of my money|top merchants?|spending by merchant|where did i spend the most|which merchant did i spend the most (?:at|on)|व्यापारी के अनुसार खर्च");

        final String title, hindi;
        final Pattern terms;
        Metric(String title, String hindi, String terms) {
            this.title = title;
            this.hindi = hindi;
            this.terms = Pattern.compile(terms);
        }
    }

    record Window(LocalDate start, LocalDate end) {}
    record Query(Metric metric, Window dates, boolean hindi, String field, String value) {}
    private record Result(String currency, String label, BigDecimal amount, long count) {}

    private final JdbcClient jdbc;
    FinanceQuestions(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    static Optional<Query> parse(String text, YearMonth selected, LocalDate today) {
        String q = LedgerAnswers.normalize(text).replaceFirst("[।]+$", "")
                .replaceFirst("^(?:please |can you |could you )", "");
        boolean hi = q.matches(".*[ऀ-ॿ].*");
        var hinglish = Pattern.compile("maine ([\\p{L}\\p{M} .'-]{1,100}) ko (iss?|pichle) (?:month|mahine) kitne paise bheje").matcher(q);
        if (hinglish.matches()) {
            q = "how much did i send to " + hinglish.group(1) + (hinglish.group(2).startsWith("p") ? " last month" : " this month");
            hi = true;
        }
        String period = "";
        var before = PREFIX.matcher(q);
        var after = SUFFIX.matcher(q);
        if (before.matches()) {
            period = before.group(1);
            q = before.group(2);
        } else if (after.matches()) {
            q = after.group(1);
            period = after.group(2);
        }
        String field = "", value = "";
        var sent = Pattern.compile("(?:how much (?:money )?did i send to|payments to) \"?([\\p{L}\\p{M}0-9@ .'-]{1,100})\"?").matcher(q);
        var received = Pattern.compile("how much did \"?([\\p{L}\\p{M}0-9@ .'-]{1,100})\"? send me").matcher(q);
        if (sent.matches() || received.matches()) {
            boolean out = sent.matches();
            value = (out ? sent : received).group(1).strip();
            if (value.isEmpty()) return Optional.empty();
            field = "at";
            q = out ? "sent to" : "received from";
        }
        var category = CATEGORY.matcher(q);
        if (category.matches()) {
            field = "on";
            value = category.group(2);
            q = category.group(1);
        }
        var filter = FILTER.matcher(q);
        if (filter.matches()) {
            if (!field.isEmpty()) return Optional.empty();
            field = filter.group(2);
            value = filter.group(3).strip();
            if (value.isEmpty()) return Optional.empty();
            q = filter.group(1);
        }
        q = q.replaceFirst("^(?:show(?: me)? |list |tell me |what (?:is|was|are|were) )", "")
                .replaceFirst("^(?:my |the |मेरी |मेरा )", "").replaceFirst("^total ", "");
        for (Metric metric : Metric.values()) {
            if (metric.terms.matcher(q).matches()) {
                if ((metric == Metric.SENT || metric == Metric.RECEIVED) && !field.equals("at")) return Optional.empty();
                if (period.isEmpty() && selected == null) return Optional.empty();
                Window dates = window(period, selected, today);
                if (dates.start().isAfter(dates.end()) || dates.start().getYear() < 1900 || dates.end().getYear() > 9999) {
                    throw new DateTimeException("Invalid period");
                }
                return Optional.of(new Query(metric, dates, hi, field, value));
            }
        }
        return Optional.empty();
    }

    private static Window window(String period, YearMonth selected, LocalDate today) {
        var range = RANGE.matcher(period);
        if (range.matches()) return new Window(LocalDate.parse(range.group(1)), LocalDate.parse(range.group(2)));
        if (period.matches("last \\d+ days|पिछले \\d+ दिन")) {
            int days = Integer.parseInt(period.split(" ")[1]);
            return new Window(today.minusDays(days - 1L), today);
        }
        return switch (period) {
            case "" -> month(selected);
            case "today", "आज" -> new Window(today, today);
            case "yesterday", "कल" -> new Window(today.minusDays(1), today.minusDays(1));
            case "this month", "इस महीने", "is mahine", "is mahine mein" -> new Window(today.withDayOfMonth(1), today);
            case "last month", "पिछले महीने", "pichle mahine", "pichle mahine mein" -> month(YearMonth.from(today).minusMonths(1));
            case "this year", "इस साल" -> new Window(today.withDayOfYear(1), today);
            case "last year", "पिछले साल" -> new Window(today.withDayOfYear(1).minusYears(1), today.withDayOfYear(1).minusDays(1));
            default -> month(period.contains(" ") ? YearMonth.parse(period, period.indexOf(' ') == 3 ? SHORT_MONTH : MONTH)
                    : YearMonth.parse(period));
        };
    }

    private static Window month(YearMonth month) {
        return new Window(month.atDay(1), month.atEndOfMonth());
    }

    Optional<CopilotAgent.Answer> answer(User user, CopilotAgent.Request request, LocalDate today) {
        try {
            return parse(request.question(), request.month(), today).map(query -> execute(user, query));
        } catch (DateTimeException badDate) {
            return Optional.of(new CopilotAgent.Answer("Check your dates. Use YYYY-MM-DD to YYYY-MM-DD, earliest first. / तारीख जाँचें।", List.of()));
        }
    }

    private CopilotAgent.Answer execute(User user, Query q) {
        // Only constants from the enum select SQL expressions. All user values are bound.
        String group = switch (q.metric()) {
            case CATEGORY -> "coalesce(c.name, 'Uncategorized')";
            case MERCHANT, FREQUENT -> "coalesce(nullif(trim(t.merchant), ''), 'Unknown merchant')";
            case LARGEST -> "t.transaction_date::text || ' · ' || t.description";
            default -> "''::text";
        };
        String direction = switch (q.metric()) {
            case INCOME, RECEIVED -> "CREDIT";
            case NET -> "ALL";
            default -> "DEBIT";
        };
        String sql = """
                WITH sums AS (
                    SELECT t.currency, %s AS label, count(*) AS entries,
                           sum(CASE WHEN :direction = 'ALL' AND t.direction = 'DEBIT'
                                    THEN -t.amount ELSE t.amount END) AS amount
                    FROM transactions t
                    JOIN financial_accounts a ON a.id = t.account_id AND a.user_id = t.user_id
                    LEFT JOIN categories c ON c.id = t.category_id AND (c.user_id IS NULL OR c.user_id = t.user_id)
                    WHERE t.user_id = :owner AND a.is_active AND t.is_transfer = :transfers AND (NOT :unassigned OR t.category_id IS NULL)
                      AND t.transaction_date BETWEEN :start AND :end
                      AND (:direction = 'ALL' OR t.direction = :direction)
                      AND (:field = '' OR lower(CASE :field WHEN 'at' THEN trim(t.merchant)
                           WHEN 'on' THEN coalesce(c.name, 'Uncategorized') ELSE a.name END) = lower(:value))
                    GROUP BY 1, 2 %s
                ), ranked AS (
                    SELECT *, row_number() OVER (PARTITION BY currency ORDER BY %s DESC, label) AS position FROM sums
                )
                SELECT * FROM ranked WHERE position <= :size ORDER BY currency, position LIMIT 13
                """.formatted(group, q.metric() == Metric.LARGEST ? ", t.id" : "", q.metric() == Metric.FREQUENT ? "entries" : "amount");
        var rows = jdbc.sql(sql).param("transfers", q.metric() == Metric.TRANSFERS)
                .param("unassigned", q.metric() == Metric.UNASSIGNED).param("owner", user.getId()).param("direction", direction)
                .param("start", q.dates().start()).param("end", q.dates().end())
                .param("field", q.field()).param("value", q.value())
                .param("size", q.metric() == Metric.LARGEST ? 1 : 5)
                .query((rs, i) -> new Result(rs.getString("currency"), rs.getString("label"),
                        rs.getBigDecimal("amount"), rs.getLong("entries"))).list();
        boolean hi = q.hindi();
        String dates = q.dates().start() + " → " + q.dates().end();
        String title = hi ? q.metric().hindi : q.metric().title;
        var lines = new StringJoiner("\n").add(title + " · " + dates
                + (q.field().isEmpty() ? "" : " · " + q.field() + " “" + q.value() + "”"));
        if (rows.isEmpty()) lines.add(hi ? "कोई लेनदेन नहीं मिला।" : "No matching records.");
        for (var r : rows.stream().limit(12).toList()) {
            String amount = q.metric() == Metric.COUNT ? r.currency() + " · " + r.count()
                    : LedgerAnswers.money(r.currency(), r.amount());
            if (q.metric() == Metric.FREQUENT) amount = r.count() + " payments · " + amount;
            lines.add((r.label().isBlank() ? "" : r.label() + " · ") + amount);
        }
        if (rows.size() > 12) lines.add(hi ? "पहली 12 पंक्तियाँ।" : "Only the first 12 rows shown.");
        if (q.metric() == Metric.SENT || q.metric() == Metric.RECEIVED)
            lines.add("Exact saved counterparty name only. Different people can share a name.");
        if (q.metric() == Metric.TRANSFERS) lines.add("One debit per confirmed transfer from active accounts.");
        else lines.add(hi ? "केवल सक्रिय खाते। ट्रांसफ़र शामिल नहीं हैं।" : "Active accounts only. Transfers excluded.");
        return new CopilotAgent.Answer(lines.toString(), List.of(new CopilotTools.Citation("ledger",
                hi ? "लेनदेन देखें" : "View transactions", "/transactions")));
    }
}
