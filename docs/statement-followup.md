# Statement Analyzer follow-up

**Local release decision — hold.** All six synthetic documents produced partial reports. The application keeps incomplete entries out of the analyzed totals. No benchmark posting was confirmed. This report supersedes the earlier [baseline](statement-readiness.md) for these six files. See [machine-readable measurements](statement-benchmark.json).

## Results from the application

I used the six Downloads files the owner confirmed. Each local file matched the size and Git blob or LFS object identifier in the [AgamiAI repository at the measured revision](https://huggingface.co/datasets/AgamiAI/Indian-Bank-Statements/tree/e921370fcd61cdeeb25a55fa34e476dfabf18be8/train). This matters because the two files numbered 00001 have different layouts. The file called Sample Bank Statement maps to digital type 1, number 00001. The other 00001 maps to digital type 2. No fixture contents or private identifiers are included in Git.

All documents were six pages. Every page returned candidate rows. No pages were reported unreadable. All six are business current accounts, so the app suppresses the personal café savings illustration. The two type 1 files have separate debit and credit columns. Type 2 uses a direction marker and one amount.

| File | Reader | Found / expected | Failed | Exact amount / posted | Exact direction / posted | Accepted | Preview | Sampled JVM RSS |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Sample Bank Statement | PDFBox 1 | 162/162 | 0 | 162/162 | 162/162 | 142 | 597 ms | 349.8 MiB |
| 00001 | PDFBox 2 | 161/161 | 1 | 160/160 | 160/160 | 144 | 303 ms | — |
| 00004 | Tesseract 1 | 155/155 | 1 | 147/154 | 154/154 | 138 | 21.132 s | 365.1 MiB |
| 00010 | Tesseract 2 | 168/168 | 3 | 165/165 | 165/165 | 130 | 23.396 s | 285.8 MiB |
| 00018 | PDFBox 2 | 157/157 | 3 | 154/154 | 154/154 | 145 | 405 ms | — |
| 00023 | Tesseract 2 | 157/157 | 2 | 152/155 | 155/155 | 141 | 21.426 s | 298.1 MiB |

Measurements are one local headless Chrome workflow on an Apple M5 Mac with 16 GiB memory. Preview time covers clicking Parse through the response, including rendering, OCR, submission and polling. The JVM's resident set was sampled every 500 ms. Two files finished before the first sample. Browser memory and a guaranteed peak were not measured. A separate run with competing work took over 45 seconds on some scans. The scans exceed the 3 s/page target. These timings cannot predict hosted latency.

### Field quality

The comparison aligns rows in file order and checks the exact date, monetary amount and direction independently. Missing and ambiguous values count as misses. A row count alone cannot establish extraction precision. In the table, accepted means eligible for the unfiltered preview before duplicate choices. It does not mean that the merchant or category has been verified.

| File | Posted date | Value date | Running balance | Description | Bank transaction ID |
|---|---:|---:|---:|---:|---:|
| Sample Bank Statement | 162 | 162 | 162 | 151 | — |
| 00001 | 161 | 161 | 161 | 157 | 161 |
| 00004 | 155 | 154 | 155 | 79 | — |
| 00010 | 168 | 167 | 165 | 141 | 146 |
| 00018 | 157 | 157 | 157 | 155 | 157 |
| 00023 | 157 | 156 | 157 | 134 | 135 |

Counts are exact matches out of all rows for each file. Description comparison collapses whitespace. Type 1 lacks a dedicated transaction ID field. Posted date is evaluated by day, without time-of-day accuracy. All 10 labelled failures were recognized, with no false failures in these samples. All 960 posted days matched. The 950 nonfailed rows had 940 exact amounts (98.95%) and 950 correct directions. The 840 accepted rows all matched the reference on day, amount and direction together. Coverage on nonfailed rows was 840/950 (88.42%). Counterparties do not have independent AgamiAI labels, so there is no defensible six-file merchant accuracy percentage. Exact normalized narration matched 817/960. Truncated names, word breaks, OCR punctuation and ID substitutions remain material risks, especially on 00004.

## Financial reconciliation

The scorer independently uses decimal arithmetic over all paired reference movements. Failed records are excluded. A break counts a disagreement between adjacent printed balances and the labelled movement, starting from the opening balance. A single erroneous printed balance can produce two breaks. The reference gap is opening plus credits minus debits minus reported close.

| File | Reference breaks | Reference gap in INR | What the preview can establish |
|---|---:|---:|---|
| Sample Bank Statement | 20 | −27,987.73 | Same whole-file gap |
| 00001 | 16 | −816.29 | Same whole-file gap |
| 00004 | 10 | −6,15,633.34 | Seven unresolved amounts prevent a full check |
| 00010 | 30 | −50,99,934.89 | Same whole-file gap, three running balances missing |
| 00018 | 9 | −4,51,920.12 | Same whole-file gap |
| 00023 | 14 | −19,18,578.21 | Three unresolved amounts prevent a full check |

For Sample Bank Statement, ₹59,131.72 + ₹6,07,801.88 − ₹6,73,259.51 gives **−₹6,325.91**. The document reports **₹21,661.82**. The source already has inconsistencies. The app preserves negative balances, flags broken transitions and never changes an amount to close a gap. A discrepancy in a paired label file is independent of OCR. The UI does not load the labels and cannot claim their reference gaps when an amount is missing.

## What changed and what remains

| Roadmap | Current status |
|---|---|
| 1–4, audit, digital PDF, OCR and mixed files | Baseline verified. Added the ruled split-column scan, bounded viewport checks, page and row evidence, value dates, bank IDs and signed balances. Improved the capture of three-line failed narrations. Multi-layout and degraded image support remains limited. |
| 5–7, names, suggestions and learning | Better handling of cheque clearing, intermediary bank codes, organization names, payroll, service charges and RTGS separators. Reused explicit per-user rules and correction history. An unfamiliar name or channel is insufficient evidence of purpose. No identity registry or automatic cross-user training. |
| 8, validation | Separate readable source totals from validated selection totals. Keep gross movement distinct from income or spending. Explicitly label unresolved amounts and failed payments. A failed payment cannot be converted to a posting through the correction form. Refunds and reversals stay visible with their actual direction. Original-to-reversal matching remains manual. |
| 9–11, insights and experience | Grouped inflows and outflows, monthly debit mix, active-day buttons, channel counts and amounts, balance points with gaps, counterparty profiles, counts, averages and recent payments. Search includes bank IDs. Mobile totals now stack. Use **Bank details** for original evidence. Preview questions cover exact names, largest debit, organizations, channels, reversals and whole-file discrepancies. These use exact local calculations and the API summary. Existing ledger Copilot and its AI consent rules remain separate. |
| 12–14, reliability and verification | Concurrency checks, independent reference scoring, local desktop and phone checks, updated tests and this report. No new database migration or production change. Sustained load, additional browsers, hardware phones, production OCR memory and live provider tests remain open. |

A displayed name is a grouping hint. Distinct UPI addresses on personal names stay separate. Identical names without a strong ID may still group together. Profiles describe the filtered document. Permanent identity resolution, historical budget or goal advice, recurring commitment verification and event-level links for all free-text questions remain unfinished. Existing categories and explicit user choices take precedence. A loan keyword, transfer candidate or charge marker is descriptive evidence, not a verified tax or accounting classification.

## External assets and alternatives

- [AgamiAI](https://huggingface.co/datasets/AgamiAI/Indian-Bank-Statements) publishes synthetic PDF and JSON pairs under Apache-2.0. This exercise covers two current-account layouts. Personal savings and card PDFs still need separate, authorized validation.
- [TARizvi transaction parsing](https://huggingface.co/datasets/TARizvi/indian-bank-txn-parsing) is Apache-2.0 synthetic narration data with structured labels. I ran the two 500-row test sets through the Java narration parser, supplying the labelled direction to the category component. Full texts include SMS and transaction exports. Exact normalized counterparty matches among named labels were 107/396 on the in-distribution sample and 145/461 on the out-of-distribution sample. Literal channel matches were 332/500 and 325/500. With a basic category mapping, 131/170 and 152/183 suggested labels matched. The rest had no suggestion. Different taxonomies, abbreviations and bank wrappers affect these figures. These are exploratory results, far below reliable automatic identification.
- The existing compact classifier uses the [MIT synthetic transaction corpus](https://huggingface.co/datasets/Sumeetgpt/indian-transaction-categorization-synthetic) plus aggregate patterns. The [MIT SetFit categorizer](https://huggingface.co/Sumeetgpt/indian-transaction-categorizer) also uses that corpus. I reviewed the metadata, training overlap, label set and saved classifier head. No third-party pickle was executed. No SetFit inference benchmark or external AI classification was performed. Synthetic savings and card movement tests, the personal-spending CSV and public narration examples supplement the business statements. They do not measure personal PDF layout support.
- I ran the PP-OCRv4 detector and recognizer via [RapidOCR](https://github.com/RapidAI/RapidOCR) on the 18 original scan images in a temporary ONNX environment. A multiset comparison of recognized monetary tokens in the amount columns yielded 149/154, 165/165 and 154/155 matches respectively. These are upper bounds without row association, direction or balance validation. Six-page processing times were 20.19, 24.42 and 39.25 seconds. Peak Python process RSS reached about 1,175 MiB. That exceeds a 512 MiB service budget even before Java. The app keeps the browser OCR path. This is a component benchmark, not a native PaddlePaddle or [PP-StructureV3](https://www.paddleocr.ai/latest/en/version3.x/pipeline_usage/PP-StructureV3.html) deployment. No new runtime or model training was introduced.

## Verification and reproduction

- Baseline after starting Docker Desktop was 108 backend and 32 frontend tests. The final run passed **118 backend and 36 frontend tests**. Maven verify, TypeScript, ESLint, Vitest and production build passed. The main bundle still triggers Vite's size warning. An RTGS delimiter bug, a payee omitted from print and a timing-sensitive cancellation test were corrected during verification.
- Regression checks returned all eight exact transactions per two-page synthetic fixture for digital, encrypted, clean scan, hybrid and rotated input. The 90 dpi copy was rejected. A second six-PDF run using the local workflow script also passed.
- All six files passed local Chrome checks at 390×860 light and 1366×860 dark. I checked the rendered screenshots before and after the change. Assertions covered report totals and a monthly bar against the underlying valid rows, resetting filters, opening a profile, inspecting the balance chart, preview questions and failed or review filters. Per file, the test generated a PDF from the print view, selected a category, edited a preview and verified confirmation stayed disabled until review. No benchmark confirmation request was allowed. Confirmation and isolation are tested in disposable PostgreSQL. This is not a real-device or complete accessibility audit.
- A four-request localhost burst for 00018 returned two full 157-row previews in 84 ms and two busy responses in 19 ms. Four concurrent job submissions from the same owner yielded one 202 and three duplicate-active responses in 20 ms. The accepted job reached review. These are small admission-control checks, not multitenant capacity measurements.
- Start the app using the [local instructions](../README.md#run-locally) with the local INR demo. Keep the authorized PDFs and paired JSON outside Git. Use identical stems for each pair, including Sample Bank Statement. The JSON references and exact dataset revision are in the metrics file. Set PDF_DIR to the private directory with the six supplied synthetic PDFs. The helper verifies each local file before downloading its pinned public JSON label. Chrome and Python 3 are required.

```sh
work="$(mktemp -d)"
npm install --prefix "$work" playwright-core@1.65.1
python3 scripts/get_statement_labels.py "$PDF_DIR" "$work/labels"
NODE_PATH="$work/node_modules" node scripts/check_statement_workflow.cjs "$PDF_DIR" "$work/labels"
```

The browser script only permits localhost requests during the upload and blocks confirmation. Ensure the local Vite proxy targets the local Spring service. Use only the six benchmark fixtures. A separate scorer accepts `python3 scripts/score_statement_preview.py reference.json preview.json` with the API's inner preview object. Do not commit generated previews, names, labels, prints or account details.

## Files changed in this follow-up

- Backend import services under `backend/src/main/java/com/finsight/imports` — `dto/StatementEvidence.java`, `service/StatementGrid.java`, `service/ScannedStatementReader.java`, `service/StatementChecks.java`, `service/ImportService.java`, `service/Narration.java`, `service/NarrationClassifier.java`.
- Backend tests under `backend/src/test/java/com/finsight/imports/service` — `StatementAccuracyTest.java` and `StatementJobsTest.java`.
- Web app under `frontend/src/features/transactions` — `scanPdf.ts`, `scanTable.ts`, `scanTable.test.ts`, `statementAnalysis.ts`, `statementAnalysis.test.ts`, `StatementImportModal.tsx`, `StatementReport.tsx`, `StatementReview.tsx`, `StatementInsights.tsx`.
- Tooling and documentation — `scripts/check_statement_workflow.cjs`, `scripts/get_statement_labels.py`, `scripts/score_statement_preview.py`, `README.md`, `docs/statement-readiness.md`, `docs/statement-followup.md` and `docs/statement-benchmark.json`.

The existing uncommitted work on the local branch was retained. No GitHub updates or deployment.
