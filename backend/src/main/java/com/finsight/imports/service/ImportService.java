package com.finsight.imports.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finsight.accounts.service.AccountService;
import com.finsight.categories.repository.CategoryRepository;
import com.finsight.common.exception.BusinessException;
import com.finsight.common.exception.ResourceNotFoundException;
import com.finsight.identity.entity.User;
import com.finsight.imports.dto.ConfirmImportRequest;
import com.finsight.imports.dto.StatementCorrection;
import com.finsight.imports.dto.StatementEvidence;
import io.micrometer.core.instrument.MeterRegistry;
import com.finsight.imports.dto.ConfirmImportRequest.RowReview;
import com.finsight.imports.dto.CsvColumnMapping;
import com.finsight.imports.dto.CsvPreviewResponse;
import com.finsight.imports.dto.CsvPreviewRow;
import com.finsight.imports.dto.ImportBatchResponse;
import com.finsight.imports.entity.ImportBatch;
import com.finsight.imports.entity.ImportBatchStatus;
import com.finsight.imports.repository.ImportBatchRepository;
import com.finsight.imports.service.CsvParserService.ParsedRow;
import com.finsight.transactions.entity.Transaction;
import com.finsight.transactions.entity.TransactionDirection;
import com.finsight.transactions.repository.TransactionRepository;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;

@Service
public class ImportService {

    private static final int PAGE_SIZE = 25;
    static final int MAX_ROWS = 10_000;
    private static final Duration PREVIEW_TTL = Duration.ofMinutes(20);

    private final CsvParserService parserService;
    private final StatementParserFactory parserFactory;
    private final ImportBatchRepository importBatchRepository;
    private final TransactionRepository transactionRepository;
    private final AccountService accountService;
    private final CategoryRepository categoryRepository;
    private final JdbcClient jdbc;
    private final ObjectMapper json;
    private final MeterRegistry metrics;
    private final java.util.concurrent.Semaphore slots = new java.util.concurrent.Semaphore(2);
    private final Map<UUID, Preview> previews = new LinkedHashMap<>();

    public ImportService(CsvParserService parserService, StatementParserFactory parserFactory,
                         ImportBatchRepository importBatchRepository, TransactionRepository transactionRepository,
                         AccountService accountService, CategoryRepository categoryRepository, JdbcClient jdbc, ObjectMapper json, MeterRegistry metrics) {
        this.metrics = metrics;
        this.parserService = parserService;
        this.parserFactory = parserFactory;
        this.importBatchRepository = importBatchRepository;
        this.transactionRepository = transactionRepository;
        this.accountService = accountService;
        this.categoryRepository = categoryRepository;
        this.jdbc = jdbc;
        this.json = json;
    }

    public CsvPreviewResponse generatePreview(MultipartFile file, UUID accountId, User user, String password,
                                              boolean includeAllRows, String scan) {
        return generatePreview(prepare(file), accountId, user, password, includeAllRows, scan);
    }

    record Upload(String name, StatementParserFactory.FileFormat format, byte[] bytes) {}

    Upload prepareJob(MultipartFile file, UUID accountId, User user) {
        accountService.findAccountOrThrow(accountId, user);
        return prepare(file);
    }

    private Upload prepare(MultipartFile file) {
        if (file.isEmpty()) {
            throw new BusinessException("EMPTY_FILE", "Uploaded statement file is empty");
        }
        if (file.getSize() > 10L * 1024 * 1024) throw new BusinessException("TOO_LARGE", "Upload a file up to 10 MB.");
        try {
            byte[] bytes = file.getBytes();
            var format = parserFactory.detectFormat(file);
            parserFactory.validate(file, bytes, format);
            return new Upload(Objects.requireNonNullElse(file.getOriginalFilename(), "statement"), format, bytes);
        } catch (java.io.IOException ex) {
            throw new BusinessException("FILE_READ", "Upload the original statement again.");
        }
    }

    CsvPreviewResponse generatePreview(Upload upload, UUID accountId, User user, String password,
                                       boolean includeAllRows, String scan) {
        var account = accountService.findAccountOrThrow(accountId, user);
        if (!slots.tryAcquire()) throw new BusinessException("IMPORT_BUSY","Two statements are being processed. Try again shortly.");
        long start = System.nanoTime();
        try {
            byte[] bytes = upload.bytes();
            String name = upload.name();
            String fileHash = computeSha256(bytes);
            var format = upload.format();
            boolean csv = format == StatementParserFactory.FileFormat.CSV;
            List<String> headers = csv ? parserService.extractHeaders(new ByteArrayInputStream(bytes))
                    : List.of("Date", "Description", "Amount", "Direction");
            if (headers.isEmpty()) {
                throw new BusinessException("INVALID_CSV", "No headers found in CSV file");
            }
            CsvColumnMapping mapping = csv ? parserService.detectMapping(headers)
                    : new CsvColumnMapping("Date", "Description", "Merchant", "Amount", null, null, "Category", "AUTO");
            List<ParsedRow> rows;
            if (csv) {
                rows = parseCsv(bytes, mapping);
            } else {
                var parser = parserFactory.getParser(format);
                var stream = new ByteArrayInputStream(bytes);
                rows = parser instanceof PdfStatementParser pdf
                        ? pdf.parse(stream, password, scan) : parser.parse(stream, password);
            }
            rows = checked(rows);
            checkStatement(rows, account.getCurrency());
            UUID token = UUID.randomUUID();
            List<CsvPreviewRow> reviewRows = describe(rows, user, accountId, account.getCurrency());
            int errors = (int) reviewRows.stream().filter(row -> row.validationError() != null).count();
            int duplicates = (int) reviewRows.stream().filter(CsvPreviewRow::duplicate).count();
            var preview = new Preview(user.getId(), accountId, name.substring(0, Math.min(name.length(), 255)),
                    fileHash, format, csv ? bytes : null, rows, mapping, reviewRows, Instant.now());
            remember(token, preview);

            metrics.counter("statement.preview.rows", "format", format.name()).increment(rows.size());
            metrics.counter("statement.preview.excluded", "format", format.name()).increment(errors);
            var summary = StatementChecks.summary(rows);
            metrics.counter("statement.preview.reconciliation", "status", summary.status()).increment();
            return new CsvPreviewResponse(token.toString(), preview.fileName(), fileHash, headers,
                    mapping, includeAllRows ? reviewRows : page(reviewRows, 0), rows.size(),
                    rows.size() - errors - duplicates, duplicates, errors, summary);
        } catch (BusinessException exception) {
            metrics.counter("statement.preview.failures").increment();
            throw exception;
        } catch (Exception exception) {
            metrics.counter("statement.preview.failures").increment();
            throw new BusinessException("STATEMENT_PARSE_FAILED",
                    "Could not read this statement. Try a CSV export with date, description and debit/credit columns.");
        } finally {
            slots.release();
            metrics.timer("statement.preview.duration").record(System.nanoTime() - start, java.util.concurrent.TimeUnit.NANOSECONDS);
        }
    }

    private static List<ParsedRow> checked(List<ParsedRow> rows) {
        return StatementChecks.validate(rows.stream().map(row -> {
            String error = validationError(row);
            if (error != null) return row.reject(error);
            String text = row.description().strip().toLowerCase(Locale.ROOT);
            if (text.matches("(?s).*\\b(failed|declined|pending|rejected|unsuccessful)\\b.*"))
                return row.reject("Check the payment status against your original statement.");
            if (text.matches("(?s)^upi/(dr|cr)/.*") && (text.startsWith("upi/dr/") != (row.direction() == TransactionDirection.DEBIT)))
                return row.reject("The payment marker disagrees with the direction.");
            return row;
        }).toList());
    }

    @Transactional
    public CsvPreviewResponse correct(UUID token, User user, StatementCorrection correction) {
        jdbc.sql("SELECT id FROM users WHERE id = :id FOR NO KEY UPDATE").param("id", user.getId()).query(UUID.class).single();
        var old = previewFor(token, user);
        var account = accountService.findAccountOrThrow(old.accountId(), user);
        int index = correction.rowNumber() - 1;
        if (index < 0 || index >= old.rows().size()) throw new BusinessException("ROW_INVALID","Choose a valid row.");
        var before = old.rows().get(index);
        if (before.description() != null && before.description().matches("(?is).*\\b(?:FAILED|DECLINED|UNSUCCESSFUL)\\b.*"))
            throw new BusinessException("FAILED_PAYMENT", "A failed payment cannot be posted. Check for a separate successful entry.");
        var source = before.evidence() == null ? StatementEvidence.table(null, null, null) : before.evidence();
        String original = Objects.toString(before.date(), "Unknown date") + " · " + Objects.toString(before.direction(), "Unknown direction")
                + " · " + Objects.toString(before.amount(), "Unknown amount") + " · " + Objects.toString(before.description(), "")
                + " · " + Objects.toString(before.merchant(), "");
        var sanitizer = new CsvSanitizer();
        var edited = new ParsedRow(true, correction.date(), sanitizer.sanitize(correction.description()),
                sanitizer.sanitize(correction.merchant()), new BigDecimal(correction.amount()).setScale(4),
                correction.direction(), before.direction() == correction.direction() ? before.categoryName() : null,
                null, before.currencyCode(), before.scanPage(), source.corrected(original));
        var changed = new ArrayList<>(old.rows());
        changed.set(index, edited);
        var rows = checked(changed);
        checkStatement(rows, account.getCurrency());
        if (!rows.get(index).valid()) throw new BusinessException("INVALID_CORRECTION", rows.get(index).error());
        var review = describe(rows, user, old.accountId(), account.getCurrency());
        UUID next = UUID.randomUUID();
        var replacement = new Preview(user.getId(), old.accountId(),old.fileName(), old.fileHash(),
                old.format(), null, rows, old.mapping(), review, old.cachedAt());
        synchronized (this) {
            previewFor(token,user);
            forget(token);
            remember(next,replacement);
        }
        int errors = (int) review.stream().filter(r -> r.validationError() != null).count();
        int duplicates = (int) review.stream().filter(CsvPreviewRow::duplicate).count();
        return new CsvPreviewResponse(next.toString(), old.fileName(), old.fileHash(), List.of(), old.mapping(),
                review, rows.size(), rows.size() - errors - duplicates, duplicates, errors, StatementChecks.summary(rows));
    }

    public List<CsvPreviewRow> getPreviewRows(UUID token, User user, int pageNumber) {
        return page(previewFor(token, user).reviewRows(), pageNumber);
    }

    @Transactional
    public ImportBatchResponse confirmImport(ConfirmImportRequest request, User user) {
        // One import at a time per user, including distinct previews of overlapping statements.
        jdbc.sql("SELECT id FROM users WHERE id = :id FOR NO KEY UPDATE").param("id", user.getId())
                .query(UUID.class).single();

        var completed = importBatchRepository.findByIdAndUser(request.fileToken(), user);
        if (completed.isPresent() && request.accountId().equals(completed.get().getAccountId())) {
            return ImportBatchResponse.fromEntity(completed.get());
        }

        Preview preview = previewFor(request.fileToken(), user);
        if (!preview.accountId().equals(request.accountId())) {
            throw new BusinessException("ACCOUNT_MISMATCH", "Upload the statement again to change the target account.");
        }
        var account = accountService.findAccountOrThrow(request.accountId(), user);
        boolean remapped = preview.csvBytes() != null && request.mapping() != null
                && !request.mapping().equals(preview.mapping());
        List<ParsedRow> rows = preview.rows();
        if (remapped) {
            if (request.reviews() != null && !request.reviews().isEmpty()) {
                throw new BusinessException("INVALID_REVIEW", "Review the statement again after changing its column mapping.");
            }
            try {
                rows = checked(parseCsv(preview.csvBytes(), request.mapping()));
            } catch (Exception exception) {
                throw new BusinessException("STATEMENT_PARSE_FAILED", "The statement could not be read with this mapping.");
            }
        }
        checkStatement(rows, account.getCurrency());
        var summary = StatementChecks.summary(rows);
        if ("MISMATCH".equals(summary.status()))
            throw new BusinessException("BALANCE_MISMATCH","The closing balance does not match. Check your statement before importing.");
        if ((summary.excluded() > 0 || rows.stream().anyMatch(r -> r.scanPage() != null ||
                (r.evidence() != null && r.evidence().original() != null))) && !request.reviewedExceptions())
            throw new BusinessException("REVIEW_REQUIRED", "Check the statement and acknowledge excluded or corrected entries first.");
        Set<Integer> transfers = Objects.requireNonNullElse(request.transferRows(), Set.of());
        var transferReview = transfers.isEmpty() ? null : new TransferReview(jdbc, user, account.getId(), account.getCurrency(), rows);
        for (int number : transfers) {
            if (remapped || number > rows.size() || preview.reviewRows().get(number-1).possibleTransferId() == null)
                throw new BusinessException("INVALID_TRANSFER","Only matching bank movements can be paired.");
        }
        Set<Integer> keep = Objects.requireNonNullElse(request.keepDuplicateRows(), Set.of());
        for (int number : keep) {
            if (remapped || !request.skipDuplicates() || number < 1 || number > rows.size()
                    || !preview.reviewRows().get(number - 1).duplicate()) {
                throw new BusinessException("INVALID_REVIEW", "Only flagged matches can be kept individually.");
            }
        }
        Map<Integer, RowReview> reviews = new HashMap<>();
        for (RowReview review : Objects.requireNonNullElse(request.reviews(), List.<RowReview>of())) {
            if (review.rowNumber() > rows.size() || reviews.putIfAbsent(review.rowNumber(), review) != null) {
                throw new BusinessException("INVALID_REVIEW", "Review selections must refer to distinct statement rows.");
            }
        }

        var batch = new ImportBatch(user, preview.fileName(), preview.fileHash());
        batch.setId(request.fileToken());
        batch.setAccountId(account.getId());
        batch.setStatus(ImportBatchStatus.PROCESSING);
        batch = importBatchRepository.save(batch);

        var categories = new StatementCategoryReview(jdbc, categoryRepository, user);
        var seen = new HashSet<>(existingRows(user, account.getId(), rows).keySet());
        var source = parserFactory.toTransactionSource(preview.format());
        List<Transaction> imported = new ArrayList<>();
        int skipped = 0;
        int rejected = 0;
        List<RowIssue> issues = new ArrayList<>();
        for (int index = 0; index < rows.size(); index++) {
            ParsedRow row = rows.get(index);
            String error = validationError(row);
            if (error != null) {
                rejected++;
                if (issues.size() < PAGE_SIZE) {
                    issues.add(new RowIssue(index + 1, error));
                }
                continue;
            }
            Match key = match(row);
            if (!seen.add(key) && request.skipDuplicates() && !keep.contains(index + 1)) {
                if (transfers.contains(index+1)) throw new BusinessException("TRANSFER_CHANGED","Duplicate status changed. Review again.");
                skipped++;
                continue;
            }
            var category = categories.resolve(row, reviews.get(index + 1));
            var parsed = Narration.parse(row.description(), row.merchant());
            String merchant = row.merchant() == null || row.merchant().isBlank() ? parsed.counterparty() : row.merchant();
            var transaction = new Transaction(user, account, category, key.amount(), account.getCurrency(),
                    row.direction(), row.description(), merchant, row.date(), source);
            if (row.evidence() != null && row.evidence().original() != null)
                transaction.setNotes("Original statement row · " + row.evidence().original());
            if (transfers.contains(index+1))
                transferReview.link(jdbc, user, account.getId(), transaction, row, preview.reviewRows().get(index).possibleTransferId());
            transaction.setImportBatchId(batch.getId());
            transaction.setExternalFingerprint(computeFingerprint(user.getId(), account.getId(),
                    row.date(), key.amount(), row.direction(), row.description()));
            imported.add(transaction);
        }

        transactionRepository.saveAll(imported);
        batch.setTotalRows(rows.size());
        batch.setSuccessfulRows(imported.size());
        batch.setDuplicateRows(skipped);
        batch.setFailedRows(rejected);
        if (!issues.isEmpty()) {
            try {
                batch.setErrorSummary(json.writeValueAsString(issues));
            } catch (JsonProcessingException exception) {
                throw new IllegalStateException("Could not store statement review details", exception);
            }
        }
        batch.setStatus(ImportBatchStatus.COMPLETED);
        batch.setCompletedAt(Instant.now());
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                forget(request.fileToken());
            }
        });
        return ImportBatchResponse.fromEntity(batch);
    }

    public List<ImportBatchResponse> getImportBatchesForUser(User user) {
        return importBatchRepository.findByUserOrderByCreatedAtDesc(user).stream().map(ImportBatchResponse::fromEntity).toList();
    }

    public ImportBatchResponse getImportBatchById(UUID batchId, User user) {
        return importBatchRepository.findByIdAndUser(batchId, user).map(ImportBatchResponse::fromEntity)
                .orElseThrow(() -> new ResourceNotFoundException("ImportBatch", "id", batchId));
    }

    private List<CsvPreviewRow> describe(List<ParsedRow> rows, User user, UUID accountId, String currency) {
        var transfers = new TransferReview(jdbc, user, accountId, currency, rows);
        var existing = existingRows(user, accountId, rows);
        Set<Match> seen = new HashSet<>();
        var categories = new StatementCategoryReview(jdbc, categoryRepository, user);
        List<CsvPreviewRow> result = new ArrayList<>();
        for (int index = 0; index < rows.size(); index++) {
            ParsedRow row = rows.get(index);
            String error = validationError(row);
            UUID existingId = null;
            String reason = null;
            StatementCategoryReview.Suggestion suggestion = null;
            if (error == null) {
                Match key = match(row);
                existingId = existing.get(key);
                boolean first = seen.add(key);
                reason = existingId != null ? "EXISTING" : first ? null : "IN_FILE";
                suggestion = categories.suggest(row);
            }
            var category = suggestion == null ? null : suggestion.category();
            var estimate = suggestion == null ? null : suggestion.estimate();
            result.add(new CsvPreviewRow(index + 1, row.date(), row.description(), row.merchant(), row.amount(),
                    row.direction(), row.categoryName(), reason != null, error,
                    StatementCategoryReview.normalizedMerchant(NarrationClassifier.payee(row)), reason, existingId,
                    category == null ? null : category.getId(), category == null ? null : category.getName(),
                    suggestion != null && suggestion.savedRule(), estimate == null ? null : estimate.label(),
                    estimate == null ? null : estimate.evidence(), row.scanPage(), row.evidence(),
                    Narration.parse(row.description(), row.merchant()), reason == null ? transfers.suggestion(row) : null));
        }
        return result;
    }

    private Map<Match, UUID> existingRows(User user, UUID accountId, List<ParsedRow> rows) {
        var dates = rows.stream().filter(ParsedRow::valid).map(ParsedRow::date).sorted().toList();
        Map<Match, UUID> matches = new HashMap<>();
        if (dates.isEmpty()) {
            return matches;
        }
        jdbc.sql("""
                SELECT id, transaction_date, amount, direction, description FROM transactions
                WHERE user_id = :userId AND account_id = :accountId
                  AND transaction_date BETWEEN :start AND :end
                ORDER BY id
                """)
                .param("userId", user.getId()).param("accountId", accountId)
                .param("start", dates.getFirst()).param("end", dates.getLast())
                .query((rs, index) -> Map.entry(new Match(rs.getObject("transaction_date", LocalDate.class),
                        rs.getBigDecimal("amount"), TransactionDirection.valueOf(rs.getString("direction")),
                        normalizedDescription(rs.getString("description"))), rs.getObject("id", UUID.class)))
                .list().forEach(entry -> matches.putIfAbsent(entry.getKey(), entry.getValue()));
        return matches;
    }

    private List<ParsedRow> parseCsv(byte[] bytes, CsvColumnMapping mapping) throws Exception {
        return parserService.parseRecords(new ByteArrayInputStream(bytes)).stream()
                .map(record -> parserService.parseRow(record, mapping)).toList();
    }

    private static String validationError(ParsedRow row) {
        if (!row.valid()) {
            return row.error();
        }
        BigDecimal amount = row.amount().setScale(4, RoundingMode.HALF_UP);
        if (amount.signum() <= 0 || amount.precision() > 19) {
            return "Amount is outside the supported range.";
        }
        if (row.description() == null || row.description().length() > 255
                || (row.merchant() != null && row.merchant().length() > 100)
                || (row.categoryName() != null && row.categoryName().strip().length() > 100)) {
            return "Description, merchant, or category exceeds its supported length.";
        }
        return null;
    }

    private static Match match(ParsedRow row) {
        return new Match(row.date(), row.amount().setScale(4, RoundingMode.HALF_UP), row.direction(),
                normalizedDescription(row.description()));
    }

    private static String normalizedDescription(String description) {
        return description == null ? "" : description.strip().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
    }

    private static void checkStatement(List<ParsedRow> rows, String currency) {
        if (rows.isEmpty()) {
            throw new BusinessException("NO_TRANSACTIONS", "No transaction rows found. Try a tabular bank export.");
        }
        if (rows.size() > MAX_ROWS) {
            throw new BusinessException("TOO_MANY_ROWS", "Split the statement into files with 10,000 rows or fewer.");
        }
        if (rows.stream().anyMatch(row -> row.currencyCode() != null && !currency.equalsIgnoreCase(row.currencyCode()))) {
            throw new BusinessException("CURRENCY_MISMATCH",
                    "Use a single currency matching the selected account. Statement amounts are not converted.");
        }
    }

    private static List<CsvPreviewRow> page(List<CsvPreviewRow> rows, int number) {
        if (number < 0 || number > MAX_ROWS / PAGE_SIZE) {
            throw new BusinessException("INVALID_PAGE", "Invalid statement review page.");
        }
        int start = Math.min(rows.size(), number * PAGE_SIZE);
        return rows.subList(start, Math.min(rows.size(), start + PAGE_SIZE));
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay=60_000)
    public synchronized void purgeExpired() {
        previews.values().removeIf(this::expired);
    }

    private synchronized void remember(UUID token, Preview preview) {
        previews.values().removeIf(this::expired);
        // Bound retained records and raw CSV copies independently of preview count.
        while (!previews.isEmpty() && (previews.size() >= 16 ||
                previews.values().stream().mapToInt(p -> p.rows().size()).sum() + preview.rows().size() > 25_000 ||
                previews.values().stream().mapToInt(Preview::rawSize).sum() + preview.rawSize() > 20 * 1024 * 1024)) {
            previews.remove(previews.keySet().iterator().next());
        }
        previews.put(token, preview);
    }

    synchronized void forget(UUID token) {
        previews.remove(token);
    }

    CsvPreviewResponse statusPreview(UUID token, User owner) {
        var p = previewFor(token, owner);
        int errors = (int) p.reviewRows().stream().filter(r -> r.validationError() != null).count();
        int duplicates = (int) p.reviewRows().stream().filter(CsvPreviewRow::duplicate).count();
        return new CsvPreviewResponse(token.toString(), p.fileName(), p.fileHash(), List.of(), p.mapping(),
                p.reviewRows(), p.rows().size(), p.rows().size() - errors - duplicates,
                duplicates, errors, StatementChecks.summary(p.rows()));
    }

    private synchronized Preview previewFor(UUID token, User user) {
        previews.values().removeIf(this::expired);
        Preview preview = previews.get(token);
        if (preview == null || !preview.userId().equals(user.getId())) {
            throw new BusinessException("TOKEN_EXPIRED", "The import preview is unavailable. Please re-upload your file.");
        }
        return preview;
    }

    private boolean expired(Preview preview) {
        return preview.cachedAt().plus(PREVIEW_TTL).isBefore(Instant.now());
    }

    public String computeFingerprint(UUID userId, UUID accountId, LocalDate date,
                                     BigDecimal amount, TransactionDirection direction, String desc) {
        String raw = userId + ":" + accountId + ":" + date + ":" + amount.stripTrailingZeros().toPlainString()
                + ":" + direction + ":" + normalizedDescription(desc);
        return computeSha256(raw.getBytes(StandardCharsets.UTF_8));
    }

    public String computeSha256(byte[] data) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 not available", exception);
        }
    }

    private record RowIssue(int rowNumber, String message) {}
    private record Match(LocalDate date, BigDecimal amount, TransactionDirection direction, String description) {}
    private record Preview(UUID userId, UUID accountId, String fileName, String fileHash,
                           StatementParserFactory.FileFormat format, byte[] csvBytes, List<ParsedRow> rows,
                           CsvColumnMapping mapping, List<CsvPreviewRow> reviewRows, Instant cachedAt) {
        int rawSize() { return csvBytes == null ? 0 : csvBytes.length; }
    }
}
