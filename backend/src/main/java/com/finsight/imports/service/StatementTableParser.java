package com.finsight.imports.service;

import com.finsight.common.exception.BusinessException;
import com.finsight.imports.dto.CsvColumnMapping;
import com.finsight.imports.service.CsvParserService.ParsedRow;
import com.finsight.transactions.entity.TransactionDirection;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import java.util.*;
import java.util.function.Function;
import java.util.regex.Pattern;

import static com.finsight.transactions.entity.TransactionDirection.CREDIT;
import static com.finsight.transactions.entity.TransactionDirection.DEBIT;

/** Identical rules for spreadsheet and delimited statement exports. */
final class StatementTableParser {
    static final int HEADER_SCAN_LIMIT = 50;

    private static final List<DateTimeFormatter> DATES = List.of(
            "uuuu-MM-dd", "d/M/uuuu", "d-M-uuuu", "uuuu/M/d", "d.M.uuuu",
            "d-MMM-uuuu", "d MMM uuuu", "d MMMM uuuu", "d/M/uu", "d-M-uu", "d-MMM-uu"
    ).stream().map(pattern -> new DateTimeFormatterBuilder().parseCaseInsensitive().appendPattern(pattern)
            .toFormatter(Locale.ENGLISH).withResolverStyle(ResolverStyle.STRICT)).toList();

    // Accept western or Indian grouping. Never turn "100 CR 900" or "12,50" into a larger amount.
    private static final Pattern AMOUNT = Pattern.compile(
            "^(?<prefix>dr|cr)?\\s*(?<sign>[+-]?)\\s*(?<currency>₹|\\$|€|£|rs\\.?|inr|usd|eur|gbp)?\\s*"
                    + "(?<number>(?:\\d+|\\d{1,3}(?:,\\d{3})+|\\d{1,2}(?:,\\d{2})+,\\d{3})(?:\\.\\d+)?|\\.\\d+)"
                    + "(?:\\s*(?<suffix>dr|cr)\\.?)?$", Pattern.CASE_INSENSITIVE);

    private static final Pattern NON_ALPHANUMERIC = Pattern.compile("[^a-z0-9]");

    static void checkRowLimit(int currentSize) {
        if (currentSize >= ImportService.MAX_ROWS) {
            throw new BusinessException("TOO_MANY_ROWS", "Split the statement into files with 10,000 rows or fewer.");
        }
    }

    private static String normalize(String name) {
        return NON_ALPHANUMERIC.matcher(name.toLowerCase(Locale.ROOT)).replaceAll("");
    }

    private static Map<String, String> indexed(List<String> fields) {
        var index = new HashMap<String, String>();
        for (String field : fields) index.putIfAbsent(normalize(field), field);
        return index;
    }

    private static String column(Map<String, String> headers, String... aliases) {
        for (String alias : aliases) {
            if (headers.containsKey(alias)) return headers.get(alias);
        }
        return null;
    }

    static List<String> headers(List<String> fields) {
        List<String> result = new ArrayList<>();
        Set<String> seen = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
        for (String field : fields) {
            String label = field.strip();
            if (label.isEmpty()) label = "Column_" + (result.size() + 1);
            if (!seen.add(label)) {
                throw new BusinessException("DUPLICATE_HEADER", "Repeated column names. Use unique statement headers.");
            }
            result.add(label);
        }
        return result;
    }

    static boolean isHeader(List<String> fields) {
        CsvColumnMapping mapping = detect(fields);
        return mapping.dateColumn() != null && (mapping.amountColumn() != null
                || mapping.debitColumn() != null || mapping.creditColumn() != null);
    }

    static CsvColumnMapping detect(List<String> fields) {
        var headers = indexed(fields);
        // Exact normalized aliases prevent 'Value Date', 'Closing Balance' or 'Debit/Credit'
        // from being chosen by a substring search for date, amount, debit or credit.
        String date = column(headers, "transactiondate", "txndate", "trandate", "date", "posteddate",
                "postingdate", "valuedate", "time");
        String description = column(headers, "description", "narration", "transactionremarks", "transactiondescription",
                "transactiondetails", "txndetails", "particulars", "transactionparticulars", "memo", "details", "remarks", "remark");
        String merchant = column(headers, "merchant", "merchantname", "payee", "payeename", "party", "receiver", "vendor");
        String debit = column(headers, "debit", "withdrawal", "withdrawals", "dr", "withdraw", "expense", "debitamount",
                "debitamt", "withdrawalamt", "withdrawalamount", "debitinr", "withdrawalinr", "withdrawaldr",
                "withdrawalamountinr", "withdrawalamtinr", "debitamountinr", "debitamtinr", "debitdr", "amountdr");
        String credit = column(headers, "credit", "deposit", "deposits", "cr", "income", "creditamount",
                "creditamt", "depositamt", "depositamount", "creditinr", "depositinr", "depositcr",
                "depositamountinr", "depositamtinr", "creditamountinr", "creditamtinr", "creditcr", "amountcr");
        String amount = debit == null && credit == null
                ? column(headers, "amount", "amountinr", "transamount", "transactionamount", "txnamount", "net", "total") : null;
        String category = column(headers, "category", "tag", "expensetype", "type");
        return new CsvColumnMapping(date, description, merchant, amount, debit, credit, category, "AUTO");
    }

    record ExtraColumns(String direction, String currency, String balance, String opening, String closing) {}

    static ExtraColumns extraColumns(List<String> fields) {
        var headers = indexed(fields);
        return new ExtraColumns(
                column(headers, "direction", "drcr", "crdr", "debitcredit", "creditdebit", "debitcreditindicator",
                        "drcrindicator", "transactiondirection", "transactiontype", "txntype", "type"),
                column(headers, "currency", "currencycode", "ccy", "transactioncurrency", "txncurrency"),
                column(headers, "balance", "closingbalance", "runningbalance", "availablebalance", "balanceinr"),
                column(headers, "openingbalance"), column(headers, "statementclosingbalance"));
    }

    static LocalDate date(String raw) {
        // Indian bank dates are day-first. Two-digit years use 2000–2099.
        for (DateTimeFormatter format : DATES) {
            try {
                return LocalDate.parse(raw.strip(), format);
            } catch (DateTimeParseException ignored) {
                // Try the next layout, but never coerce an invalid calendar date.
            }
        }
        throw new IllegalArgumentException("Invalid date. Use DD/MM/YYYY or YYYY-MM-DD.");
    }

    private static TransactionDirection direction(String raw) {
        if (raw == null) return null;
        return switch (raw.strip().toUpperCase(Locale.ROOT)) {
            case "D", "DR", "DR.", "DEBIT", "WITHDRAWAL" -> DEBIT;
            case "C", "CR", "CR.", "CREDIT", "DEPOSIT" -> CREDIT;
            default -> null;
        };
    }

    private static TransactionDirection agree(TransactionDirection a, TransactionDirection b) {
        if (a != null && b != null && a != b) {
            throw new IllegalArgumentException("Conflicting debit and credit indicators.");
        }
        return a != null ? a : b;
    }

    private record Money(BigDecimal value, TransactionDirection marker, String currency) {}

    private static String currencyCode(String raw) {
        if (raw == null || raw.isBlank()) throw new IllegalArgumentException("Missing currency code.");
        String code = raw.strip().toUpperCase(Locale.ROOT);
        return switch (code) {
            case "₹", "RS", "RS." -> "INR";
            case "€" -> "EUR";
            case "£" -> "GBP";
            default -> {
                try {
                    yield Currency.getInstance(code).getCurrencyCode();
                } catch (IllegalArgumentException e) {
                    throw new IllegalArgumentException("Use a three-letter currency code such as INR.");
                }
            }
        };
    }

    private static String currency(String column, String code, Money money) {
        String result = column.contains("₹") || normalize(column).endsWith("inr") ? "INR" : null;
        if (code != null) {
            if (result != null && !result.equals(code)) throw new IllegalArgumentException("Conflicting currencies.");
            result = code;
        }
        if ("$".equals(money.currency())) {
            if (result == null || !Currency.getInstance(result).getSymbol(Locale.US).contains("$")) {
                throw new IllegalArgumentException("Specify the currency for dollar amounts in a Currency column.");
            }
        } else if (money.currency() != null) {
            String prefix = currencyCode(money.currency());
            if (result != null && !result.equals(prefix)) throw new IllegalArgumentException("Conflicting currencies.");
            result = prefix;
        }
        return result;
    }

    private static Money money(String raw) {
        if (raw == null || raw.isBlank() || raw.strip().equals("-")) return null;
        String text = raw.strip();
        boolean parentheses = text.startsWith("(") && text.endsWith(")");
        if (parentheses) text = text.substring(1, text.length() - 1).strip();
        var match = AMOUNT.matcher(text);
        if (text.length() > 64 || !match.matches()) throw new IllegalArgumentException("Invalid amount or grouping.");
        var marker = agree(direction(match.group("prefix")), direction(match.group("suffix")));
        if (parentheses || "-".equals(match.group("sign"))) marker = agree(marker, DEBIT);
        if ("+".equals(match.group("sign"))) marker = agree(marker, CREDIT);
        BigDecimal value = new BigDecimal(match.group("number").replace(",", ""));
        if (value.stripTrailingZeros().scale() > 4) throw new IllegalArgumentException("Amount exceeds four decimal places.");
        return new Money(value, marker, match.group("currency"));
    }

    static BigDecimal amount(String raw) {
        var money = money(raw);
        if (money == null) return null;
        return money.marker() == DEBIT ? money.value().negate() : money.value();
    }

    private static String sanitized(String text, CsvSanitizer sanitizer) {
        return text == null || text.isBlank() ? null : sanitizer.sanitize(text);
    }

    static ParsedRow parse(Function<String, String> read, CsvColumnMapping mapping,
                           ExtraColumns extras, CsvSanitizer sanitizer) {
        LocalDate date = null;
        String description = null;
        String merchant = null;
        String category = null;
        String code = null;
        try {
            description = sanitized(read.apply(mapping.descriptionColumn()), sanitizer);
            merchant = sanitized(read.apply(mapping.merchantColumn()), sanitizer);
            category = sanitized(read.apply(mapping.categoryColumn()), sanitizer);
            String rawDate = read.apply(mapping.dateColumn());
            if (rawDate == null || rawDate.isBlank()) throw new IllegalArgumentException("Missing transaction date.");
            date = date(rawDate);
            code = extras.currency() == null ? null : currencyCode(read.apply(extras.currency()));

            String directionColumn = extras.direction();
            TransactionDirection indicator = direction(read.apply(directionColumn));
            // Some exports use Type for a category or payment channel instead of a DR/CR flag.
            if (directionColumn != null && indicator == null
                    && !Set.of("type", "txntype", "transactiontype").contains(normalize(directionColumn))) {
                throw new IllegalArgumentException("Missing or invalid debit/credit indicator.");
            }
            if (indicator != null && directionColumn.equals(mapping.categoryColumn())) category = null;

            Money selected;
            String amountColumn;
            if (mapping.debitColumn() != null || mapping.creditColumn() != null) {
                var debit = money(read.apply(mapping.debitColumn()));
                var credit = money(read.apply(mapping.creditColumn()));
                boolean hasDebit = debit != null && debit.value().signum() > 0;
                boolean hasCredit = credit != null && credit.value().signum() > 0;
                if (hasDebit && hasCredit) throw new IllegalArgumentException("Both debit and credit contain amounts.");
                if (!hasDebit && !hasCredit) throw new IllegalArgumentException("Missing or zero debit and credit.");
                selected = hasDebit ? debit : credit;
                amountColumn = hasDebit ? mapping.debitColumn() : mapping.creditColumn();
                indicator = agree(indicator, hasDebit ? DEBIT : CREDIT);
            } else {
                amountColumn = mapping.amountColumn();
                selected = money(read.apply(amountColumn));
                if (selected == null || selected.value().signum() == 0) throw new IllegalArgumentException("Missing or zero amount.");
            }
            var side = agree(indicator, selected.marker());
            if (side == null) throw new IllegalArgumentException("Specify debit or credit with DR/CR, +/- or separate columns.");
            var evidence = com.finsight.imports.dto.StatementEvidence.table(
                    extras.balance == null ? null : amount(read.apply(extras.balance)),
                    extras.opening == null ? null : amount(read.apply(extras.opening)),
                    extras.closing == null ? null : amount(read.apply(extras.closing)));
            return new ParsedRow(true, date, description == null ? "Imported Transaction" : description, merchant,
                    selected.value().setScale(4, RoundingMode.UNNECESSARY), side, category, null, currency(amountColumn, code, selected)).withEvidence(evidence);
        } catch (IllegalArgumentException exception) {
            // Keep the row identifiable in review without displaying an untrusted amount.
            return new ParsedRow(false, date, description, merchant, null, null, category, exception.getMessage(), code);
        }
    }
}
