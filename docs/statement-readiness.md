# FinSight statement engineering report

> Historical baseline. See the [six-file follow-up](statement-followup.md) for current results, including the new split-column scan path and updated test counts.

## Audit and implementation order

The starting point was GitHub main `2d34c3d` plus local statement changes on `codex/statement-narrations`. The audit covered the Java 21 modular monolith, Spring Boot 3.4.1 security, controllers, import services, analytics, planning, Copilot, JPA entities, SQL, Flyway V1–V12, React queries, forms, report and release configuration.

1. Preserve the existing PDFBox, POI and Commons CSV readers, exact decimal DTO, full preview, duplicate overrides, transaction-scoped import lock and retry token. Guard signature, resource, partial-confirmation and privacy boundaries first.
2. Address the all-or-nothing PDF dispatch. Classify by physical page, carry evidence and preserve ordering. Require a supported grid for scanned rows. Test unavailable OCR and corrupted files independently of Groq.
3. Parse bank narrations separately from category estimates. Keep rule keys separate from display names. Add owner-scoped review and correction. Never change historical postings on a rule edit.
4. Reconcile balances outside the category model. Improve payee, channel and credit analysis and add exact Copilot queries. Preserve transfer accounting. Measure performance and record unsupported cases before any release.

The existing browser reads scans locally. The original API accepted OCR observations supplied by a client, treated every page with a glyph as readable, and never handled a mixture. The in-memory preview held raw CSV bytes for remapping and was only purged on later requests. Smart category rules were writable at confirmation with no management UI. A name alone could not reliably distinguish a person, seller or gateway. Amount-based transaction matching alone would discard genuine repeats.

Existing ledger analytics and planning already filter internal transfers. Account balances include the movements. Copilot uses the owner's filtered SQL results, with optional consent-gated Groq/OpenAI support. Redis is offered in Compose, but the application has no Redis client or durable import queue. The Render blueprint uses the backend Dockerfile. A root Dockerfile is available for a prebuilt jar. Neon is an external deployment setting, not a database identifier hardcoded in the source. No production settings or data were queried.

## Local release decision

**Hold deployment.** This is a local implementation with narrow, measured layout support. It is suitable for comparing a preview with its source. Never treat incomplete totals as a bank-certified statement. The five positive synthetic cases reuse eight transactions. They cannot establish the proposed 99.5% precision, 99% recall or 99.9% amount and direction targets across banks. No live user data, deployment settings, repository history or migration checksums were changed.

## What runs where

1. React accepts a file and account. For PDFs, the browser loads [PDF.js](https://github.com/mozilla/pdf.js) on demand and looks for usable dates and amounts per page. Digital pages stay on [PDFBox 3.0.8](https://pdfbox.apache.org/download.html). Text is extracted in reading order and in normalized table coordinates. The two positional readers require matching headers. The existing text parser handles other supported single-line entries. Unknown transaction pages can cause the entire upload to fail, including a non-transaction cover page.
2. For image pages the browser uses [Tesseract.js 7](https://github.com/naptha/tesseract.js) in a worker. It renders a normalized A4 page at 288 dpi, checks horizontal rules and retries an upside-down grid. It compares the layout pass with numeric crops and a contrast pass. TSV word boxes and word scores exist during processing. Only row bands, cell readings and an average recognition score travel with the original PDF. The browser releases the canvas, worker and document after processing. This does not authenticate the file. A client can supply its own observations. Always review the original.
3. Spring checks the account and input type. Small digital files use the existing synchronous preview. Browser scans and files larger than 1 MiB use the bounded job API below. Independent of OCR provider, Java validates page order, columns, directions, amounts, dates and balances. A missing page, malformed payload, mismatched currency or unrecognized grid blocks the upload. Low-quality text can still pass a text-layer heuristic. An entire unreadable table must never be treated as zero spending.
4. A preview contains evidence, suggestions, exclusions, duplicate matches and possible transfer pairs. **Statement** includes valid matches. **Proposed import** follows skip and keep choices. Filters only affect analysis. **Confirm import** processes the full proposal in one transaction, rechecking ownership, duplicate status and the target account under a user lock. An already-completed token returns the same batch. Existing ledger queries read confirmed transactions only.
5. Java uses decimal arithmetic. Browser totals use integers in ten-thousandths. Net movement is credits minus debits. A printed opening balance plus movement is checked against a printed close where both are available. Running balances are checked independently in transaction order, including reverse-dated exports. An amount must be printed to qualify automatically. The OCR reader can disambiguate alternate printed readings with adjacent balances. It does not fill missing amounts by subtraction. Failed or inconsistent transactions and ambiguous readings are excluded. A closing mismatch blocks confirmation. Partial and unavailable balances are separate states. A matched total cannot detect offsetting errors.

### Identity, learning and analysis

- The new narration parser separates rail, reference, UPI address, bank code, remark, counterparty, possible entity type and evidence. Merchant aliases can merge variants of Swiggy. Amazon Pay alone cannot identify the underlying seller. A person called Rahul, a small debit or a UPI reference cannot prove a tea purchase. Unknown purpose stays open for review.
- Explicit corrections take priority. A saved merchant or unique payment-address rule is scoped to owner and direction. Category changes and removal affect future previews. A file category and then contextual estimates fill the gaps. Estimates are displayed separately. Confirming a suggestion is an explicit action. No new user-based retraining runs on upload.
- Use **Bank details** to inspect the original and **Edit row** to correct a transaction. A successful edit rotates the token, refreshes validation and clears sensitive choices. The original parsed values go in notes if the edited row is imported. Unreadable fields can only be recorded as unknown. Editing a preview does not alter an existing posting.
- Duplicate matching includes account, date, exact amount, direction and normalized description. Name and amount alone never trigger an automatic transfer. A transfer suggestion needs one opposite entry on a different active account belonging to the same owner, same currency, same date, amount, rail and reference of at least eight characters. Linking requires explicit confirmation and updates both sides. Cash movements remain visible in the preview. Ledger spending excludes linked transfers.
- In the report, tap a month, channel, category or payee. Compare monthly inflows and outflows and inspect repeated identical debits to the same payee on three distinct dates, with the last two intervals each 26–35 days. These are candidates. Review unclear names and transfers before acting on spending suggestions. A 20% reduction illustration is hypothetical. Print uses the current selection.
- **Ask about this selection** runs a small grammar over matching valid rows in the browser. Exact payee queries can filter the supporting entries. Names shared by several payment addresses need disambiguation. The existing Copilot uses authenticated database queries, including amount sent or received, most frequent payees, uncategorized debits and outgoing internal transfers. Two people with the same stored merchant name may still be grouped in the ledger. Optional provider-assisted chat retains the existing consent flow. No new model sees PDF contents, does arithmetic, selects SQL or writes financial records.

### Jobs, privacy and failure handling

- Under `/api/v1/transactions/import`, use `POST /jobs` with multipart file, accountId and optional scan and password. A 202 returns a private job ID. `GET /jobs/{id}` returns PENDING, PROCESSING, READY_FOR_REVIEW, REVIEW_REQUIRED, FAILED, CANCELLED or EXPIRED. A ready response includes the preview. `DELETE /jobs/{id}` asks an active job to stop. A worker that finishes late discards its result. The owner can correct via `POST /previews/{token}/correct`, review future rules via `GET /rules` and update or remove via `PUT /rules`. Existing confirmation requires `reviewedExceptions` for edits, scans and exclusions. Old clients must handle REVIEW_REQUIRED.
- One background worker, one waiting task, one active job per owner and two overall parser slots. There is no new database queue. Jobs stop after about 120 seconds with a five-second watchdog interval. Cancellation is cooperative. Browser recognition has a 90-second timeout per recognition stage and can stop between pages. The optional native helper is separately gated. The browser must stay open during OCR. Server restarts require a new upload. A failed poll makes a best-effort cancellation. Do not blindly resubmit a confirmation. Check history first.
- At most 10 MiB per file, 11 MiB multipart, 10,000 rows, 500 PDF pages, 12 scan pages, 50 scanned rows per page and 512,000 characters of OCR JSON. Preview memory is bounded by 16 previews, 25,000 rows and 20 MiB of original CSV buffers across the instance. Eviction can be earlier than the 20-minute TTL. Expired previews are purged every minute and on access. Job metadata is capped at 32 entries for up to about 20 minutes. A preview token expires when corrected or successfully confirmed.
- The server uses a PDF password transiently for decryption. No new permanent document storage is used. Request handling can use servlet-managed temporary storage. File name, hash, batch details, saved transactions, original correction notes and opted-in rules persist after confirmation. Printed PDFs and exported files are sensitive. Keep them outside Git. Avoid request-body logging at the reverse proxy and keep all API keys server-side. The local profile disables SQL display and verbose security logging. Micrometer records preview duration, rows, exclusions, failures and reconciliation outcomes without names or account labels. Browser OCR timing is measured in the local harness. No new third-party telemetry was enabled.
- No Flyway migration. Existing tables and V1–V12 remain intact. The current columns for transfers, notes, merchant information and category rules suffice. Preview evidence is temporary. Permanent evidence history, original-image retention and a durable job queue would require separate design and review.

## OCR selection and measured results

The two packaged [English model variants](https://github.com/naptha/tessdata) were exercised through the same browser pipeline. The default integerized model is about 2.8 MiB compressed versus about 10 MiB for the alternative. It gave equal results on these fixtures and lower elapsed times across the image cases. The alternatives are the exact npm paths below. They are not a comparison of every upstream model.

| Two-page synthetic case | Correct accepted / expected | Balance result | Default 4.0.0_best_int | Alternate 4.0.0 |
|---|---:|---|---:|---:|
| Text PDF | 8/8 | Match | 308 ms | 193 ms |
| Password-protected text PDF | 8/8 | Match | 184 ms | 183 ms |
| Ruled 288 dpi scans | 8/8 | Match | 1,709 ms | 1,977 ms |
| Digital first, scanned second | 8/8 | Match | 1,071 ms | 1,340 ms |
| Scans with 180° page rotation | 8/8 | Match | 1,672 ms | 1,981 ms |
| Degraded 90 dpi scans | 0/8 | Rejected at table check | 1,890 ms | 2,117 ms |

A correct row matches the expected index, ISO date, direction and four-decimal amount simultaneously. Across the five readable variants the observed precision and recall were 40/40 each. Amount, direction and date each matched on 40/40. No extra rows appeared. Including the deliberately rejected case gives recall 40/48 (83.3%). Precision on that rejected case is undefined. The expected debits were ₹325, credits ₹400, opening ₹1,000 and closing ₹1,075. The test also exercised preview questions, edits and the acknowledgement reset on scan and mixed inputs. The eight original labels are reused across all variants, so these fractions are descriptive only.

### Supplied PDFs

Final browser workflow with the default model, original files only on the local machine. Sample files are excluded from the repository. A candidate count measures detection, not completeness. There are no independently verified transaction labels for these documents.

| File | Candidates | Included in analysis | Held out | Time to result |
|---|---:|---:|---:|---:|
| Sample Bank Statement.pdf | 162 | 144 | 18 | 270 ms |
| 00001.pdf | 161 | 144 | 17 | 279 ms |
| 00010.pdf | 168 | 130 | 38 | 19.565 s |
| 00023.pdf | 157 | 141 | 16 | 18.022 s |
| 00025.pdf | 162 | 139 | 23 | 18.849 s |
| 00004.pdf | Unsupported split-column scan | — | Entire file | 783 ms |

All five previews were partial. The two most recent six-page scans took about 3.00 and 3.14 seconds per page including upload and validation. These measurements do not consistently meet the 3 s/page goal. The unsupported scan was refused before upload. Use the bank's CSV or Excel export. No import requests were allowed in browser benchmarks.

### Quality of categorization and identification

`NarrationTest` matched channel, normalized display name and entity type on 12 of 12 hand-labelled examples including four Swiggy variants. The tests also check gateway uncertainty and conflicting addresses. This is a regression suite assembled around supported formats, not an independent sample of the population. Unknown merchants, misleading remarks, altered narrations or two people with similar names can still produce incorrect suggestions.

The existing token classifier was reproduced in a temporary directory from the pinned [public synthetic corpus](https://huggingface.co/datasets/Sumeetgpt/indian-transaction-categorization-synthetic/tree/8c1257ed776f74f83871a182ac06548efd8c1308). It generated the same TSV as the workspace. Holding out every fifth public row gave 103 correct among 103 predictions on 194 rows. Coverage was 53.1%, with 91 abstentions. The final fit uses 970 public examples and 185 weak aggregate labels, producing 98 feature entries. Repeated templates can occur across splits. This measures the token component only. Merchant rules and contextual overrides need separate evaluation. No custom OCR or generative model was trained. A word score or a training agreement threshold is not a calibrated probability of transaction accuracy.

### Performance and verification

- macOS on Apple M5, 16 GiB, Chrome headless at 390×844 CSS pixels, local Spring and local PostgreSQL. One run per variant per model. The build was served from Vite preview through local Playwright routing. Timings start at the preview action and finish on receipt of the synchronous result, the first completed poll or the displayed error. They include loading required assets and exclude human review. Digital timings vary independently of the OCR model. The synthetic variants are short and sparse.
- Default model run, 20 sequential authenticated warm GETs for each endpoint, nearest-rank p95 including the localhost proxy, 11 ms for accounts and 11 ms for dashboard summary. Four job acknowledgements, including local upload, took 11–24 ms. The larger three scans took 34–47 ms to acknowledge after browser OCR. These are local single-client observations. No claim about network latency, concurrency, sleep recovery or hosted p95 follows from them.
- JVM process sampled every 400 ms during the default run reached 358,528 KiB RSS and 73.6% CPU in separate sample maxima. These are not browser memory or guaranteed peaks. The final Docker health snapshot showed 271.5 MiB of 512 MiB, 0.11% CPU after startup, with one CPU allowed. The Docker test used a fresh temporary PostgreSQL 16 container and an internal network. Health reported UP and Flyway reached V12. This is a startup test. The 0.1 CPU environment, Docker load under sustained scans, browser memory, worker-only initialization time and physical phones remain unmeasured.
- `./mvnw -o verify` succeeded with 108 tests, zero failures, errors or skips, including Testcontainers, confirmation retry and isolation, competing matches, corrections, job access and cancellation. Frontend typecheck, ESLint, 32 Vitest tests in nine files and production build passed. Vite reported a 530.31 kB minified main chunk. npm audit reported zero known issues in its scan after dependency updates. No full dependency security certification is implied. Docker built the runtime jar image and web image. The web image contains the trained data, OCR worker and PDF worker module. The final Vite development URL passed the same six synthetic fixtures. The Docker nginx configuration uses the configured hosted API proxy, so use Vite for isolated testing.
- No production smoke test, external Groq call, real-account import, mobile device farm, Linux native OCR test, sustained concurrent load test or browser matrix was run. The benchmark explicitly blocks confirmation. Testcontainers covers database writes in a disposable instance.

### Other engines considered

| Component | Role and decision |
|---|---|
| [PDFBox](https://pdfbox.apache.org/download.html) and [PDF.js](https://github.com/mozilla/pdf.js) | Reuse Java text positioning and browser rendering. A digital result bypasses OCR. Both were exercised. |
| [Tesseract.js](https://github.com/naptha/tesseract.js) and [language packages](https://github.com/naptha/tessdata) | Primary English WebAssembly worker. Self-hosted. Compared two packaged variants above. |
| [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) and [tessdata_best](https://github.com/tesseract-ocr/tessdata_best) | Useful upstream reference families for speed and precision work. No separate controlled benchmark of their standalone binaries was performed. |
| [Tess4J](https://github.com/nguyenq/tess4j) | Java binding to native Tesseract. It would add a native installation to the API container. No server benchmark. |
| [Tabula Java](https://github.com/tabulapdf/tabula-java) | Candidate for additional digital tables. No demonstrated gain on the supported fixed grids. Would still need OCR for image-only pages. |
| [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) and [PP-StructureV3](https://www.paddleocr.ai/latest/en/version3.x/pipeline_usage/PP-StructureV3.html) | Candidate for complex tables and variable page geometry. Research only. No local RAM or speed evidence for these models. Benchmark separately before adding another runtime. |
| macOS Vision | Optional Swift helper for image-only API testing. The default browser flow has no Swift dependency. The comparison above excludes Vision. |

Both recognition paths feed observations into the same Java validation layer. A new provider should emit cell observations with page numbers, positions and alternatives. It must pass the same independent tests before it can propose entries. No hosted OCR service or additional paid provider was introduced.

## Reproduce locally

Follow [local setup](../README.md#run-locally) with JDK 21, Docker, Node 24 and the private local database settings already in place. Keep the existing database credentials. On a new checkout only, configure `DB_PASSWORD`, `JWT_SECRET` and the documented local demo. The benchmark requires an enabled demo with an INR account. Do not seed an existing account to run a benchmark. Use an isolated local database if needed. No OCR keys or new required environment variables. For direct macOS Vision testing, `make backend-run-vision` sets `FINSIGHT_OCR_EXECUTABLE` to the helper built under the ignored target directory. Leave it unset elsewhere.

```sh
make dev-up
make backend-run
# Run in another terminal from the repository root.
npm --prefix frontend ci
make frontend-dev
```

Run the tests and build both images from the repository root. The root image copies only the verified jar. The Render service separately uses the multi-stage backend Dockerfile.

```sh
(cd backend && ./mvnw verify)
npm --prefix frontend run typecheck
npm --prefix frontend run lint
npm --prefix frontend run test:run
npm --prefix frontend run build
docker build -t finsight-idp-test .
docker build -t finsight-idp-web-test frontend
```

The benchmark needs local Chrome, Poppler's `pdftoppm`, Python and optional test-only packages. Keep fixtures in a fresh directory outside the repository. The script defaults to the dev server. To measure production assets, run `npm --prefix frontend run preview -- --port 4173` in another terminal after the build, leave Vite running on 5173 for the local API and set `STATIC_PREVIEW=1` for both runs below. The script only allows localhost browser requests. Ensure Vite's API target is the local backend.

```sh
work="$(mktemp -d)"
python3 -m venv "$work/venv"
"$work/venv/bin/pip" install pypdf reportlab
npm install --prefix "$work" playwright-core@1.65.1
"$work/venv/bin/python" scripts/statement_fixtures.py "$work/fixtures"
NODE_PATH="$work/node_modules" node scripts/benchmark_statements.cjs "$work/fixtures"
FULL_ENGLISH=1 NODE_PATH="$work/node_modules" node scripts/benchmark_statements.cjs "$work/fixtures"
```

### Changes to dependencies and configuration

PDFBox moved from 3.0.3 to 3.0.8. The browser adds `pdfjs-dist` 6.5.438, `tesseract.js` 7.0.0 and `@tesseract.js-data/eng` 1.0.0. Vite copies the pinned worker, language pack, WebAssembly loaders and available license notices into ignored assets. The Docker frontend and CI use Node 24. Nginx handles module worker MIME types. The form validation and test toolchain updates include Zod, React Hook Form resolvers, React Hook Form, Vitest and TypeScript ESLint. Account and transaction forms use the correct input/output generics for coercion. The Python and Playwright utilities are benchmark-only. No new separately deployed service, data store or mandatory API subscription is required to run the app.

### Release blockers and next tests

1. Add anonymized ground truth for split debit and credit scans like `00004.pdf`. Validate line breaks, missing grid lines, multilingual narrations, genuine refunds, negative balances, non-A4 formats, skew and weak text overlays. Add separate train and evaluation banks. Continue to reject uncertain layouts. No generic deskew or arbitrary-layout extractor is enabled.
2. Validate counterparty identity, category precision, coverage and uncertainty on separate reviewed records. Keep payee rules owner-scoped. There is no automated learning across users and no inference of an exact item from a payment amount. Budget-aware statement advice, universal language understanding, permanent correction histories and a new AI agent for uploads remain out of scope for this build.
3. Measure physical devices, cold starts and concurrent uploads on a staging service, including maximum-size files, disconnections and abuse resistance. Confirm authenticated upload limits, log redaction, worker and model cache headers, request timeouts and low-memory behavior. Application capacity limits do not provide a full per-IP rate limiter or hard isolation against malicious documents. Add stronger edge controls and provider monitoring before public scale.
4. Keep the default browser worker and a single API instance. Multiple instances require sticky routing or a reviewed shared preview store. Keep the database on an authenticated TLS PostgreSQL connection with the existing environment variables. Do not enable native or heavier OCR on a small Render instance without separate performance measurements. After approval, use the existing PR and CI pipeline, release the compatible backend first and verify job ownership, a known preview, cancellation, report and normal sign-in on staging before production.

## File inventory

Includes the local work already in progress when the audit started. Generated assets, statements and build outputs are excluded.

### Created

- [`.dockerignore`](../.dockerignore)
- [`backend/ocr/StatementVision.swift`](../backend/ocr/StatementVision.swift)
- [`backend/src/main/java/com/finsight/imports/dto/StatementCorrection.java`](../backend/src/main/java/com/finsight/imports/dto/StatementCorrection.java)
- [`backend/src/main/java/com/finsight/imports/dto/StatementEvidence.java`](../backend/src/main/java/com/finsight/imports/dto/StatementEvidence.java)
- [`backend/src/main/java/com/finsight/imports/service/Narration.java`](../backend/src/main/java/com/finsight/imports/service/Narration.java)
- [`backend/src/main/java/com/finsight/imports/service/NarrationClassifier.java`](../backend/src/main/java/com/finsight/imports/service/NarrationClassifier.java)
- [`backend/src/main/java/com/finsight/imports/service/ScannedStatementReader.java`](../backend/src/main/java/com/finsight/imports/service/ScannedStatementReader.java)
- [`backend/src/main/java/com/finsight/imports/service/StatementChecks.java`](../backend/src/main/java/com/finsight/imports/service/StatementChecks.java)
- [`backend/src/main/java/com/finsight/imports/service/StatementGrid.java`](../backend/src/main/java/com/finsight/imports/service/StatementGrid.java)
- [`backend/src/main/java/com/finsight/imports/service/StatementJobs.java`](../backend/src/main/java/com/finsight/imports/service/StatementJobs.java)
- [`backend/src/main/java/com/finsight/imports/service/StatementRules.java`](../backend/src/main/java/com/finsight/imports/service/StatementRules.java)
- [`backend/src/main/java/com/finsight/imports/service/TransferReview.java`](../backend/src/main/java/com/finsight/imports/service/TransferReview.java)
- [`backend/src/main/resources/statement-model.tsv`](../backend/src/main/resources/statement-model.tsv)
- [`backend/src/test/java/com/finsight/imports/service/NarrationTest.java`](../backend/src/test/java/com/finsight/imports/service/NarrationTest.java)
- [`backend/src/test/java/com/finsight/imports/service/ScannedStatementReaderTest.java`](../backend/src/test/java/com/finsight/imports/service/ScannedStatementReaderTest.java)
- [`backend/src/test/java/com/finsight/imports/service/StatementJobsTest.java`](../backend/src/test/java/com/finsight/imports/service/StatementJobsTest.java)
- [`docs/statement-readiness.md`](../docs/statement-readiness.md)
- [`frontend/src/features/transactions/StatementReview.tsx`](../frontend/src/features/transactions/StatementReview.tsx)
- [`frontend/src/features/transactions/scanPdf.ts`](../frontend/src/features/transactions/scanPdf.ts)
- [`frontend/src/features/transactions/scanTable.test.ts`](../frontend/src/features/transactions/scanTable.test.ts)
- [`frontend/src/features/transactions/scanTable.ts`](../frontend/src/features/transactions/scanTable.ts)
- [`scripts/benchmark_statements.cjs`](../scripts/benchmark_statements.cjs)
- [`scripts/statement_fixtures.py`](../scripts/statement_fixtures.py)
- [`scripts/train_statement_categories.py`](../scripts/train_statement_categories.py)

### Modified

- [`.github/workflows/frontend-ci.yml`](../.github/workflows/frontend-ci.yml)
- [`.gitignore`](../.gitignore)
- [`Makefile`](../Makefile)
- [`README.md`](../README.md)
- [`backend/.dockerignore`](../backend/.dockerignore)
- [`backend/pom.xml`](../backend/pom.xml)
- [`backend/src/main/java/com/finsight/FinSightApplication.java`](../backend/src/main/java/com/finsight/FinSightApplication.java)
- [`backend/src/main/java/com/finsight/common/exception/GlobalExceptionHandler.java`](../backend/src/main/java/com/finsight/common/exception/GlobalExceptionHandler.java)
- [`backend/src/main/java/com/finsight/copilot/FinanceQuestions.java`](../backend/src/main/java/com/finsight/copilot/FinanceQuestions.java)
- [`backend/src/main/java/com/finsight/imports/controller/ImportController.java`](../backend/src/main/java/com/finsight/imports/controller/ImportController.java)
- [`backend/src/main/java/com/finsight/imports/dto/ConfirmImportRequest.java`](../backend/src/main/java/com/finsight/imports/dto/ConfirmImportRequest.java)
- [`backend/src/main/java/com/finsight/imports/dto/CsvPreviewResponse.java`](../backend/src/main/java/com/finsight/imports/dto/CsvPreviewResponse.java)
- [`backend/src/main/java/com/finsight/imports/dto/CsvPreviewRow.java`](../backend/src/main/java/com/finsight/imports/dto/CsvPreviewRow.java)
- [`backend/src/main/java/com/finsight/imports/service/CsvParserService.java`](../backend/src/main/java/com/finsight/imports/service/CsvParserService.java)
- [`backend/src/main/java/com/finsight/imports/service/ImportService.java`](../backend/src/main/java/com/finsight/imports/service/ImportService.java)
- [`backend/src/main/java/com/finsight/imports/service/PdfStatementParser.java`](../backend/src/main/java/com/finsight/imports/service/PdfStatementParser.java)
- [`backend/src/main/java/com/finsight/imports/service/StatementCategoryReview.java`](../backend/src/main/java/com/finsight/imports/service/StatementCategoryReview.java)
- [`backend/src/main/java/com/finsight/imports/service/StatementParserFactory.java`](../backend/src/main/java/com/finsight/imports/service/StatementParserFactory.java)
- [`backend/src/main/java/com/finsight/imports/service/StatementTableParser.java`](../backend/src/main/java/com/finsight/imports/service/StatementTableParser.java)
- [`backend/src/main/resources/application-local.yml`](../backend/src/main/resources/application-local.yml)
- [`backend/src/test/java/com/finsight/FinSightApplicationTests.java`](../backend/src/test/java/com/finsight/FinSightApplicationTests.java)
- [`backend/src/test/java/com/finsight/unit/imports/PdfStatementParserTest.java`](../backend/src/test/java/com/finsight/unit/imports/PdfStatementParserTest.java)
- [`frontend/.dockerignore`](../frontend/.dockerignore)
- [`frontend/Dockerfile`](../frontend/Dockerfile)
- [`frontend/nginx.conf`](../frontend/nginx.conf)
- [`frontend/package-lock.json`](../frontend/package-lock.json)
- [`frontend/package.json`](../frontend/package.json)
- [`frontend/src/features/accounts/AccountsPage.tsx`](../frontend/src/features/accounts/AccountsPage.tsx)
- [`frontend/src/features/transactions/StatementImportModal.tsx`](../frontend/src/features/transactions/StatementImportModal.tsx)
- [`frontend/src/features/transactions/StatementReport.tsx`](../frontend/src/features/transactions/StatementReport.tsx)
- [`frontend/src/features/transactions/TransactionsPage.tsx`](../frontend/src/features/transactions/TransactionsPage.tsx)
- [`frontend/src/features/transactions/statementAnalysis.test.ts`](../frontend/src/features/transactions/statementAnalysis.test.ts)
- [`frontend/src/features/transactions/statementAnalysis.ts`](../frontend/src/features/transactions/statementAnalysis.ts)
- [`frontend/vite.config.ts`](../frontend/vite.config.ts)
