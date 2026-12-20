package com.finsight.imports.service;

import com.finsight.imports.service.CsvParserService.ParsedRow;
import com.finsight.transactions.entity.TransactionDirection;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.Pattern;

/** Estimates only. A saved user rule or statement category always takes precedence. */
final class NarrationClassifier {
    private static final Map<String, String> MODEL = load();
    static final Pattern HANDLE = Pattern.compile("(?i)(?<![a-z0-9._-])([a-z0-9][a-z0-9._-]{1,62}@[a-z][a-z0-9]{1,30})(?![a-z0-9.])");
    private static final Pattern UPI = Pattern.compile("(?i)\\bupi(?:in|out)?\\b");
    private static final Pattern UNSURE = Pattern.compile("\\b(failed|declined|unsuccessful|pending|rejected|insufficient)\\b");
    private static final Pattern REFUND = Pattern.compile("\\b(refund|reversal|reversed|chargeback)\\b");
    private static final Pattern CAFES = Pattern.compile("\\b(chaayos|chaipoint|chai point|starbucks|blue tokai|bluetokai|cafe coffee day|third wave coffee)\\b");
    private static final Pattern TOKEN = Pattern.compile("[a-z]+");
    private static final Set<String> TRANSFER = Set.of("neft", "rtgs", "imps", "transfer", "transfers");
    record Estimate(String label, String evidence) {}

    private static Map<String, String> load() {
        var model = new HashMap<String, String>();
        try (var reader = new BufferedReader(new InputStreamReader(Objects.requireNonNull(
                NarrationClassifier.class.getResourceAsStream("/statement-model.tsv")), StandardCharsets.UTF_8))) {
            for (String line; (line = reader.readLine()) != null;) {
                String[] fields = line.split("\\t");
                model.put(fields[0], fields[1]);
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return Map.copyOf(model);
    }

    // A single complete UPI address can identify the same payee on another day. Never key a rule by
    // a person's display name, a reference number or just the payment channel.
    static String payee(ParsedRow row) {
        if (row.merchant() != null && !row.merchant().isBlank()) return row.merchant();
        if (!row.valid() || row.description() == null || !UPI.matcher(row.description()).find()) return null;
        var match = HANDLE.matcher(row.description());
        if (!match.find()) return null;
        String address = match.group(1).toLowerCase(Locale.ROOT);
        return match.find() ? null : address;
    }

    static Estimate estimate(ParsedRow row) {
        var parsed = Narration.parse(row.description(), row.merchant());
        if ("Multiple payment addresses".equals(parsed.evidence())) return new Estimate(null, parsed.evidence());
        String raw = (row.description() + " " + Objects.toString(row.merchant(), "")).toLowerCase(Locale.ROOT);
        String text = raw.replace('_', ' ').replaceAll("@[a-z0-9]+", " ");
        boolean credit = row.direction() == TransactionDirection.CREDIT;
        if (UNSURE.matcher(text).find()) return new Estimate(null, "Check payment status");
        if (REFUND.matcher(text).find()) return new Estimate("Refund or reversal", "Reversal or refund marker");
        if ("Payment service".equals(parsed.type())) return new Estimate(null, "Payment service only · purpose unclear");
        if (credit && text.matches(".*\\bcash[ -]+(?:deposit|bna)\\b.*")) return new Estimate("Cash deposit", "Cash deposit marker");
        if (!credit && "BANK CHARGES".equals(parsed.channel()))
            return new Estimate("Bank charges", "Explicit bank fee");
        if (!credit && text.matches(".*\\bemi\\b.*")) return new Estimate("Loan Payment", "EMI marker");
        if (credit && text.matches(".*\\bdividend\\b.*")) return new Estimate("Dividends", "Dividend marker");
        if (!credit && text.matches(".*\\b(?:swiggy)?instamart\\b.*")) return new Estimate("Groceries", "Instamart");
        if (!credit && text.matches(".*\\b(swiggy|restaurant|dining|bakery)\\b.*")) return new Estimate("Dining Out", "Food merchant");
        if (!credit && text.matches(".*\\b(railway|ola cabs)\\b.*")) return new Estimate("Transportation", "Transport merchant");
        if (!credit && text.matches(".*\\b(broadband|utility bill)\\b.*")) return new Estimate("Utilities", "Service description");
        if (!credit && text.matches(".*\\b(tea|chai|coffee|chaiwala|cafe|café)\\b.*")) return new Estimate("Tea & coffee", "Description keyword");
        var cafe = CAFES.matcher(text);
        if (!credit && cafe.find()) return new Estimate("Café purchases", "Merchant · " + cafe.group());
        if ("Organization".equals(parsed.type()) && !text.matches(".*\\b(?:salary|payroll|service charges|emi)\\b.*"))
            return new Estimate(null, "Organization name alone does not establish purpose");
        String rail = null;
        Map<String, String> matches = new LinkedHashMap<>();
        var tokens = TOKEN.matcher(text);
        while (tokens.find()) {
            String word = tokens.group();
            if (TRANSFER.contains(word)) rail = word;
            String label = MODEL.get(word);
            if (label == null || ("Salary".equals(label) && !credit)) continue;
            if (credit && !Set.of("Salary", "Cheque clearing").contains(label)) continue;
            matches.putIfAbsent(label, word);
        }
        if (matches.containsKey("Salary")) return new Estimate("Salary", "Payroll marker");
        if (matches.containsKey("Bank charges") && text.contains("service charges"))
            return new Estimate("Bank charges", "Service charges");
        if (matches.size() > 1) return new Estimate(null, "Conflicting category signals");
        if (matches.size() == 1) {
            var entry = matches.entrySet().iterator().next();
            return new Estimate(entry.getKey(), "Narration match · " + entry.getValue());
        }
        if (rail != null && parsed.counterparty() != null) return new Estimate(null, "Payment channel alone does not establish purpose");
        if (rail != null) return new Estimate("Possible transfers", "Payment channel · " + rail.toUpperCase(Locale.ROOT));
        return new Estimate(null, "Payment purpose unclear");
    }
}
