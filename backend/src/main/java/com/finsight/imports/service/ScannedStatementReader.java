package com.finsight.imports.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finsight.imports.dto.StatementEvidence;
import com.finsight.common.exception.BusinessException;
import com.finsight.imports.service.CsvParserService.ParsedRow;
import com.finsight.transactions.entity.TransactionDirection;

import java.io.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;

/** A scanned table must provide its own date, direction, amount and running balance.
 * Never manufacture a missing value from a balance difference. */
final class ScannedStatementReader {
    record Text(double x, double y, String text) {}
    record Page(List<Text> layout, List<Text> alternatives) {}
    private static final Semaphore SLOT = new Semaphore(1);
    private static final Pattern MONEY = Pattern.compile("-?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,2}(?:,[0-9]{2})+,[0-9]{3})\\.[0-9]{2}");
    private static final Pattern POSTED = Pattern.compile("^([0-9]{2}/[0-9]{2}/[0-9]{4})(?:\\s|$)");
    private static final Pattern STATUS = Pattern.compile("(?i)\\b(failed|insufficient|declined|pending|rejected)\\b");
    private static final Pattern MARKER = Pattern.compile("(?i)^(?:UPI/|(?:NEFT|RTGS|IMPS)\\s+)(DR|CR)\\b");
    private final CsvSanitizer sanitizer;

    ScannedStatementReader(CsvSanitizer sanitizer) {
        this.sanitizer = sanitizer;
    }

    List<ParsedRow> read(String executable, byte[] bytes, String password, int expectedPages) {
        if (expectedPages > 12) throw new BusinessException("SCAN_LIMIT", "Split scanned statements into files of up to 12 pages.");
        if (!SLOT.tryAcquire()) throw new BusinessException("SCAN_BUSY", "Another scan is running. Try again shortly.");
        Process child = null;
        try {
            child = new ProcessBuilder(executable).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            var running = child;
            var exchange = CompletableFuture.supplyAsync(() -> {
                try (var input = running.getInputStream()) {
                    try (var output = new DataOutputStream(running.getOutputStream())) {
                        byte[] key = Objects.requireNonNullElse(password, "").getBytes(StandardCharsets.UTF_8);
                        output.writeInt(key.length);
                        output.write(key);
                        output.write(bytes);
                    } // EOF starts recognition. The helper never receives a filename.
                    return input.readNBytes(4_000_001);
                } catch (IOException e) {
                    throw new UncheckedIOException(e);
                }
            }, Thread::startVirtualThread);
            byte[] json = exchange.get(100, TimeUnit.SECONDS);
            if (json.length > 4_000_000 || !child.waitFor(2, TimeUnit.SECONDS) || child.exitValue() != 0) throw unavailable();
            Page[] pages = new ObjectMapper().readValue(json, Page[].class);
            if (pages.length != expectedPages) throw unavailable();
            return parse(List.of(pages));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException | ExecutionException | TimeoutException ex) {
            throw unavailable();
        } finally {
            if (child != null && child.isAlive()) child.destroyForcibly();
            SLOT.release();
        }
    }

    private static BusinessException unavailable() {
        return new BusinessException("SCAN_FAILED", "Could not finish reading the scan. Try a clearer PDF or a bank CSV export.");
    }

    private static BusinessException unsupported(int page) {
        return new BusinessException("SCAN_LAYOUT", "Could not verify the transaction table on page " + page
                + ". Use a clearer scan with posted date, Cr/Dr, amount and balance columns, or export CSV.");
    }

    private static List<Text> band(List<Text> words, double y, int left, int right) {
        return words.stream().filter(w -> w.x > left && w.x < right && Math.abs(w.y - y) < 4).toList();
    }

    private static String single(List<Text> words, double y, int left, int right) {
        List<Text> matches = band(words, y, left, right);
        return matches.size() == 1 ? matches.getFirst().text.strip() : "";
    }

    private static Set<BigDecimal> amounts(Page page, double y, int left, int right) {
        List<String> candidates = new ArrayList<>();
        for (var words : List.of(page.layout, page.alternatives)) {
            for (Text item : band(words, y, left, right)) candidates.add(item.text);
        }
        return amounts(candidates);
    }

    private static Set<BigDecimal> amounts(List<String> readings) {
        Set<BigDecimal> values = new HashSet<>();
        for (String item : readings) {
            if (item == null || item.length() > 32) continue;
            String raw = item.strip().replace(" ", "");
            // An OCR engine can swap a comma and a point. Only normalize
            // complete thousands groups followed by exactly two paise digits.
            if (raw.matches("-?[0-9]{1,3}([,.][0-9]{3})+[,.][0-9]{2}")) {
                raw = raw.substring(0, raw.length() - 3).replace('.', ',') + "." + raw.substring(raw.length() - 2);
            }
            if (raw.length() <= 24 && MONEY.matcher(raw).matches()) values.add(new BigDecimal(raw.replace(",", "")));
        }
        return values.size() <= 4 ? values : Set.of();
    }

    record GridRow(String posted, String description, String side, List<String> amounts, List<String> balances, Double top, Double bottom, Integer confidence, String valueDate, String transactionId) {}
    record GridPage(int number, String header, String currency, String opening, String closing, List<GridRow> rows, String bank, String accountType) {}

    // Browser OCR supplies observations only. Never accept calculated totals,
    // validation flags, categories or account identifiers from the scan.
    List<ParsedRow> browser(String scan, int pageCount) {
        return browser(scan, pageCount, Map.of());
    }

    List<ParsedRow> browser(String scan, int pageCount, Map<Integer,List<ParsedRow>> digital) {
        if (scan.length() > 512_000) throw unavailable();
        GridPage[] pages;
        try {
            pages = new ObjectMapper().readValue(scan, GridPage[].class);
        } catch (IOException e) {
            throw unavailable();
        }
        if (pages == null || pages.length == 0 || pages.length > 12 || pageCount == 0) throw unavailable();
        var ledger = new Ledger();
        int cursor = 0;
        for (int i = 0; i < pageCount; i++) {
            var parsed = digital.get(i + 1);
            if (parsed != null && !parsed.isEmpty()) {
                // An OCR payload cannot replace a digital transaction page.
                ledger.result.addAll(parsed);
                ledger.pending = null;
                ParsedRow last = parsed.getLast();
                var source = last.evidence();
                ledger.lastDate = last.date();
                ledger.previous = source != null && source.balance() != null
                        ? Set.of(new BigDecimal(source.balance())) : Set.of();
                continue;
            }
            if (cursor >= pages.length) throw unsupported(i+1);
            GridPage page = pages[cursor++];
            if (page == null || page.number != i + 1 || page.rows == null || page.rows.isEmpty() || page.rows.size() > 50
                    || (page.bank != null && page.bank.length() > 100) || (page.accountType != null && page.accountType.length() > 80)
                    || page.header == null || !page.header.matches("(?i)(?:Txn Posted Date Description,? Cr[/i]Dr Amount Balance|Txn Date Description Debit Credit Balance)")) {
                throw unsupported(i + 1);
            }
            if (i == 0) {
                if (!"INR".equals(page.currency) || page.opening == null) throw unsupported(1);
                ledger.previous = amounts(List.of(page.opening));
            }
            boolean first = i == 0;
            for (GridRow row : page.rows) {
                if (row == null || row.posted == null || row.posted.length() > 32 || row.side == null
                        || (row.transactionId != null && row.transactionId.length() > 64) ||
                        (row.valueDate != null && row.valueDate.length() > 64) ||
                        row.description == null || row.description.length() > 1024 || row.side.length() > 4
                        || row.amounts == null || row.balances == null || row.amounts.size() > 4 || row.balances.size() > 4) {
                    throw unsupported(i + 1);
                }
                if ((row.top == null) != (row.bottom == null) || (row.top != null &&
                        !(row.top >= 0 && row.top < row.bottom && row.bottom <= 842))
                        || (row.confidence != null && (row.confidence < 0 || row.confidence > 100))) throw unsupported(i+1);
                ledger.evidence = new StatementEvidence(i+1, "Browser OCR", null, first ? singleValue(ledger.previous) : null,
                        first && page.closing != null ? singleValue(amounts(List.of(page.closing))) : null,
                        row.top, row.bottom, row.confidence, null)
                        .observed(row.valueDate, row.transactionId, null, null, page.bank, page.accountType, row.top, row.bottom);
                first = false;
                ledger.add(i + 1, row.posted, sanitizer.sanitize(row.description), row.side,
                        amounts(row.amounts), amounts(row.balances));
            }
        }
        if (cursor != pages.length) throw unavailable();
        return ledger.result;
    }

    private static String singleValue(Set<BigDecimal> values) {
        return values.size() == 1 ? values.iterator().next().toPlainString() : null;
    }

    List<ParsedRow> parse(List<Page> pages) {
        var ledger = new Ledger();
        for (int index = 0; index < pages.size(); index++) {
            int number = index + 1;
            Page page = pages.get(index);
            List<Text> words = page.layout;
            var headers = words.stream().filter(w -> w.x > 510 && w.text.equalsIgnoreCase("Balance")).toList();
            if (headers.size() != 1) throw unsupported(number);
            double header = headers.getFirst().y;
            if (!single(words, header, 145, 228).equalsIgnoreCase("Txn Posted Date")
                    || !single(words, header, 288, 430).equalsIgnoreCase("Description")
                    || !single(words, header, 430, 455).equalsIgnoreCase("Cr/Dr")
                    || !single(words, header, 458, 512).equalsIgnoreCase("Amount")) throw unsupported(number);
            if (index == 0) {
                var opening = words.stream().filter(w -> w.y < header && w.text.equalsIgnoreCase("Opening Balance")).toList();
                if (opening.size() == 1) ledger.previous = amounts(page, opening.getFirst().y, 235, 380);
                if (words.stream().noneMatch(w -> w.y < header && w.text.equalsIgnoreCase("INR"))) throw unsupported(number);
            }
            // Use several independent anchors so an unreadable date doesn't silently drop a payment.
            var anchors = words.stream().filter(w -> w.y > header + 8 && w.y < 805 && (
                    (w.x > 145 && w.x < 228 && POSTED.matcher(w.text).find())
                    || (w.x > 430 && w.x < 455 && w.text.matches("(?i)DR|CR"))
                    || (w.x > 515 && w.x < 575 && w.text.matches(".*[0-9].*") && !w.text.startsWith("Page "))
                    || (w.x > 48 && w.x < 90 && w.text.matches("S[0-9]{6,}"))))
                    .sorted(Comparator.comparingDouble(Text::y)).toList();
            if (anchors.isEmpty()) throw unsupported(number);
            double last = -100;
            for (Text anchor : anchors) {
                if (anchor.y - last < 4) continue;
                if (anchor.y - last < 12) throw unsupported(number);
                double y = anchor.y;
                // A three-line narration can begin well above its date. Don't take
                // the previous row's last line when two rows are close together.
                double top = Math.max(header + 4, Math.max(last + 8, y - 17));
                last = y;
                String description = sanitizer.sanitize(words.stream()
                        .filter(w -> w.x > 287 && w.x < 430 && w.y >= top && w.y < y + 8)
                        .sorted(Comparator.comparingDouble(Text::y).thenComparingDouble(Text::x))
                        .map(Text::text).collect(java.util.stream.Collectors.joining(" ")));
                String side = single(words, y, 430, 455).toUpperCase(Locale.ROOT);
                ledger.add(number, single(words, y, 145, 228), description, side,
                        amounts(page, y, 458, 512), amounts(page, y, 515, 575));
            }
        }
        return ledger.result;
    }

    private static final class Ledger {
        private final List<ParsedRow> result = new ArrayList<>();
        private Set<BigDecimal> previous = Set.of();
        private LocalDate lastDate;
        private ParsedRow pending;
        private StatementEvidence evidence;
        private final Set<BigDecimal> pendingBalances = new HashSet<>();

        void add(int number, String postedText, String description, String side,
                 Set<BigDecimal> values, Set<BigDecimal> balances) {
            var posted = POSTED.matcher(postedText);
            LocalDate date = null;
            if (posted.find()) {
                try { date = StatementTableParser.date(posted.group(1)); }
                catch (IllegalArgumentException ignored) { /* Reject this row below. */ }
            }
            boolean debit = side.equals("DR");
            var marker = MARKER.matcher(description);
            String issue = null;
            if (date == null || (lastDate != null && date.isBefore(lastDate))) issue = "Check posted date.";
            else if (description.isBlank() || STATUS.matcher(description).find()) issue = "Check description or failed payment.";
            else if ((!debit && !side.equals("CR")) || (marker.find() && debit != marker.group(1).equalsIgnoreCase("DR")))
                issue = "Check debit or credit marker.";
            else if (balances.isEmpty() || values.isEmpty() || previous.isEmpty()) issue = "An amount or balance is unreadable.";
            BigDecimal accepted = null;
            BigDecimal confirmedBalance = null;
            BigDecimal confirmedBefore = null;
            Set<BigDecimal> matchingBalances = new HashSet<>();
            int matches = 0;
            for (var amount : values) for (var before : previous) {
                var after = before.add(debit ? amount.negate() : amount);
                if (amount.signum() > 0 && balances.contains(after)) {
                    matches++;
                    accepted = amount;
                    confirmedBefore = before;
                    confirmedBalance = after;
                    matchingBalances.add(after);
                }
            }
            // Two readings of a balance can support the same printed amount.
            // Resolve only if the very next unambiguous row independently
            // confirms one of those balances. Never choose between amounts.
            if (pending != null && issue == null && matches == 1 && values.size() == 1 && balances.size() == 1
                    && !date.isBefore(pending.date()) && pendingBalances.contains(confirmedBefore)) {
                var old = pending.evidence();
                result.set(result.size() - 1, pending.withEvidence(new StatementEvidence(old.page(), old.method(),
                        confirmedBefore.toPlainString(), old.opening(), old.closing(), old.top(), old.bottom(), old.recognition(), null, old.fields())));
            }
            pending = null;
            pendingBalances.clear();
            var meta = evidence == null ? new StatementEvidence(number, "Native OCR", null, null, null, null, null, null, null) : evidence;
            var source = new StatementEvidence(number, meta.method(), matches == 1 ? confirmedBalance.toPlainString() : singleValue(balances),
                    meta.opening(), meta.closing(), meta.top(), meta.bottom(), meta.recognition(), null);
            var fields = meta.fields();
            source = source.observed(fields == null ? null : fields.valueDate(), fields == null ? null : fields.transactionId(),
                    matches == 1 ? accepted.toPlainString() : singleValue(values),
                    debit ? "DEBIT" : "CR".equals(side) ? "CREDIT" : null,
                    fields == null ? null : fields.bank(), fields == null ? null : fields.accountType(), meta.top(), meta.bottom());
            if (matches > 1 && issue == null && values.size() == 1) {
                pending = new ParsedRow(true, date, description, null, accepted,
                        debit ? TransactionDirection.DEBIT : TransactionDirection.CREDIT, null, null, "INR", number, source);
                pendingBalances.addAll(matchingBalances);
            }
            if (matches != 1 && issue == null) issue = "Amount and direction do not uniquely reconcile with the running balance.";
            previous = matches == 1 && (debit || side.equals("CR")) ? Set.of(confirmedBalance) : balances;
            if (issue == null) lastDate = date;
            StatementTableParser.checkRowLimit(result.size());
            result.add(new ParsedRow(issue == null, date, description, null, issue == null ? accepted : null,
                    issue != null ? null : debit ? TransactionDirection.DEBIT : TransactionDirection.CREDIT,
                    null, issue, "INR", number, source));
        }
    }
}
