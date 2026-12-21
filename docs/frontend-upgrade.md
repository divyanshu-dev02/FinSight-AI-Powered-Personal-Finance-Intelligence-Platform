# FinSight interface review

This review covers a local production build of the React application connected to Spring Boot and an isolated PostgreSQL database. The demo contained synthetic records. The public deployment and users’ existing databases were outside the test environment.

## What changed and why

| Area | Problem found | Change |
|---|---|---|
| Getting started | The welcome area displaced financial information and the analyzer was hard to find. | The sign-in page explains the product. The dashboard leads with figures and links to the analyzer. Empty accounts show a first step. |
| Navigation | A single layout gave smaller screens little room for records. | A collapsible rail, tablet icons, an opaque phone dock and a More sheet lead to the same routes. A skip link and native dialogs support keyboards. |
| Dashboard | It was difficult to connect a chart to the dates and records behind it. | Select monthly or weekly cash flow, adjust the inclusive range, then open income, expense or missing-category records. Spending trend retains its own daily, monthly and cumulative views. |
| Accounts and planning | Summing native balances could combine currencies. Budget use was difficult to scan. | Balances and liabilities are separated by currency. Dashboard net worth continues to use fixed conversion rates. Over-budget items have text and a distinct bar color. Savings goals show completion rings. Unfinished goals stay below 100% even when close to their target. |
| Statement analyzer | A modal crowded the preview, filters, warnings and import controls. | A dedicated route supports file selection or drop, optional PDF password, cancellation, history, a quality summary, five sections, filtered print and explicit save confirmation. |
| Statement detail | An apparently smooth curve can hide gaps or unreadable rows. | A lazy Recharts line uses printed balances in file order and breaks at skipped rows. The accessible list preserves precise values. Debit composition, active days, channels and counterparties lead back to entries. |
| Payment history | Wide tables crowded mobile screens. Bank narration was hard to scan. | Cards show payee, date, account, category, method and signed amount. The detail sheet keeps original text and supports reviewed edits, payment history and opt-in category rules. |
| Copilot | Provider assistance and calculated answers could be confused. | The conversation and monthly review share a screen. Guided questions use the local engine. Each turn reports provider permission and shows returned sources. Permission alone does not prove a provider generated the reply. Statement questions use preview data. |

The visual system uses the existing Tailwind setup, Lucide, TanStack Query, React Router and CSS. Original lightweight SVG files supply the sail mark, harbor illustration and share artwork. A skeleton from the official shadcn registry was adapted through local MCP discovery. Its upstream notice covers that component only. No Higgsfield assets, paid templates or new application packages were used. The editable Figma concepts use synthetic values only.

## Calculation and safety boundaries

- The Spring Boot endpoints for daily cash flow and monthly counterparty totals require authentication. Queries use the signed-in owner, active accounts and one currency. Internal transfers are excluded. The custom range is bounded to 366 days. Monthly labels are calendar months and weekly groups start at the selected range boundary.
- The UI rolls up cash flow using four-decimal integer units. Pixel positions and percentages are rounded for display. Existing account and dashboard summary fields retain their existing number representation. Consolidated net worth remains an estimate because exchange rates are fixed.
- Statement money out includes withdrawals and outgoing transfers. A debit does not establish the purpose of a payment. Estimated groups can overlap. Shared merchant names can combine unrelated recipients. A person's identity or a specific purchase cannot be established from a UPI reference alone.
- A preview is temporary. The server processes uploaded files. The file is never sent to an AI provider by these charts. Saving uses included rows across all pages, even if filters hide them. Review partial results, duplicates, failed payments and balance warnings before confirming. Closing mismatches block the import. Category rules are optional, direction-specific and scoped to the current user.
- The ledger renders 15 entries per page and statement review renders 25. The balance list uses chunks of 40 and category comparisons use six months per page. These limits keep the rendered lists small without adding a virtualization package. Search in the preview waits 180 ms. TanStack Query shares cached data and cancels obsolete reads where supported. Automatic retries are limited to one for network or server failures.

## Verification

| Check | Local result |
|---|---|
| TypeScript, ESLint and Vite production build | Passed |
| Vitest | 38 tests passed in 10 files, including leap-day cash flow, precise totals, review and confirmation |
| Backend Maven verification | 121 passed, zero failures, errors or skips |
| Playwright | Chrome and WebKit passed on macOS. Seven screens, two themes and nine widths per browser, 252 screen, theme and width combinations. No page overflow or recorded runtime or console errors in this matrix. |
| Accessibility | axe-core checked WCAG A and AA rules through 2.1 in Chrome on desktop light and mobile dark for seven screens. No violations reported in those 14 scans. Manual keyboard checks included payment details and Escape. This is not a full accessibility certification. |
| Additional interactions | Registration, empty state, sign-out, sign-in, delayed summary failure and retry, payment edit and saved rule, CSV preview, search, cancel and confirm, imported-row search and local Copilot reply passed. The seven-row CSV produced ₹2,820.25 out, ₹9,700.00 in and ₹6,879.75 net. |
| PDF previews | The six supplied cases passed browser checks for totals, month filters, counterparties, balance plot, questions, status filtering, correction and print at 390 and 1366 pixels. Printing was tested through a local PDF stream. The test intercepted permanent imports. |

The screen matrix covers sign-in, dashboard, transactions, accounts, planning, analyzer upload and Copilot at widths 320, 360, 390, 430, 768, 1024, 1280, 1440 and 1920. The test caught a collision with Tailwind's collapse utility, mismatched accessible labels and a navigation test that interrupted loading. These were corrected before the final run.

### Extraction coverage

| Fixture | Rows | Accepted with exact date, amount and direction | Withheld | Local preview |
|---|---:|---:|---:|---:|
| Sample Bank Statement | 162 | 142 | 20 | 367 ms |
| 00018 | 157 | 145 | 12 | 208 ms |
| 00001 | 161 | 144 | 17 | 181 ms |
| 00004 | 155 | 138 | 17 | 16.81 s |
| 00010 | 168 | 130 | 38 | 19.64 s |
| 00023 | 157 | 141 | 16 | 17.71 s |
| Total | 960 | 840 | 120 | |

**All six were partial.** The accepted rows matched the three tested fields. Coverage was 87.5%. The labels contained 99 balance breaks and 10 failed payments. All 10 failures were detected. Only 817 of 960 descriptions matched the reference under the scoring script. Review the source before relying on names or categories. No new model was trained.

An independent eight-entry test matched dates, amounts and directions on digital, scanned, rotated and mixed inputs. A low-resolution scan returned a visible failure with no import. A small digital example took 146 ms. Larger scan job acknowledgements took 32–33 ms including local upload. Full OCR latency is shown separately in the table.

### Performance

Lighthouse measured the public sign-in route against the local Vite preview, one run per device preset per build. Both builds scored 100 for performance and 100 for accessibility on each preset. Times below are lab observations.

| Metric | Before | Updated |
|---|---:|---:|
| Mobile largest contentful paint | 755 ms | 902 ms |
| Desktop largest contentful paint | 203 ms | 243 ms |
| Mobile cumulative layout shift | 0.0212 | 0 |
| Desktop cumulative layout shift | 0.0042 | 0 |
| Total blocking time on both presets | 0 ms | 0 ms |
| Login bytes transferred | 183,511 | 167,605 |
| Main JavaScript chunk, uncompressed | 531.53 kB | 446.65 kB |
| Main JavaScript chunk, gzip | 169.17 kB | 146.15 kB |

The main chunk shrank about 16%. The 400 kB Recharts chunk loads when a running-balance chart is needed. Both final LCP measurements were under 2.5 seconds, although paint was slower in these runs. A separate Chrome trace observed dashboard navigation CLS fall from about 0.120 to 0 and a 32 ms interaction event during sign-in. This event is insufficient to establish field INP, sustained frame rate or zero flicker on every device.

Two warm API runs each used 25 batches of four concurrent local requests after a warm-up. The observed p95 values were 8 and 33 ms for accounts, 13 and 39 ms for dashboard summary, 11 and 39 ms for recent transactions and 7 and 32 ms for daily cash flow. These are loopback measurements on a small database. They do not measure Render cold starts, internet latency, production congestion or Groq response times.

### Outstanding validation

Firefox failed to launch reliably using two temporary browser builds. Native Safari, Edge, Windows, Linux, physical iOS and Android devices, assistive technology and sustained low-power performance remain unverified. WebKit is an engine-level check. The isolated backend had external providers disabled. The measurements here exclude production checks and external AI requests.

## How to repeat the checks

Use an isolated hosted-demo backend at 127.0.0.1 port 18088, with an INR demo and CORS allowing the preview origin. Use a disposable PostgreSQL database and private environment settings. Never point sample import tests at production.

From the repository root, run the following commands. The last command starts the preview.

```sh
(cd backend && ./mvnw verify)
cd frontend
npm run typecheck && npm run lint && npm run test:run
VITE_API_BASE_URL=http://127.0.0.1:18088 npm run build
npm run preview -- --host 127.0.0.1 --port 15173 --strictPort
```

From a second terminal in the repository root, use a temporary QA installation with Chrome available. The PDF command requires local fixture and paired-label directories. Keep them outside Git.

```sh
QA_DIR=$(mktemp -d)
npm install --prefix "$QA_DIR" playwright@1.66.1 axe-core@4.14.1 lighthouse@13.9.1
export NODE_PATH="$QA_DIR/node_modules"
export PLAYWRIGHT_BROWSERS_PATH="$QA_DIR/browsers"
"$QA_DIR/node_modules/.bin/playwright" install webkit
ACCESSIBILITY=1 node scripts/check_frontend.cjs chromium webkit
node scripts/check_dashboard_latency.cjs
PREVIEW_BUILD=1 node scripts/check_statement_workflow.cjs "$PDF_DIR" "$LABEL_DIR"
"$QA_DIR/node_modules/.bin/lighthouse" http://127.0.0.1:15173/login --only-categories=performance,accessibility --chrome-flags=--headless --output-path="$QA_DIR/mobile.html"
"$QA_DIR/node_modules/.bin/lighthouse" http://127.0.0.1:15173/login --preset=desktop --only-categories=performance,accessibility --chrome-flags=--headless --output-path="$QA_DIR/desktop.html"
```

## Files changed

- `README.md`
- `backend/src/main/java/com/finsight/analytics/controller/DashboardController.java`
- `backend/src/main/java/com/finsight/imports/service/StatementRules.java`
- `backend/src/main/java/com/finsight/transactions/dto/TransactionFilter.java`
- `backend/src/main/java/com/finsight/transactions/dto/TransactionResponse.java`
- `backend/src/main/java/com/finsight/transactions/dto/UpdateTransactionRequest.java`
- `backend/src/main/java/com/finsight/transactions/repository/TransactionRepository.java`
- `backend/src/main/java/com/finsight/transactions/service/TransactionService.java`
- `backend/src/test/java/com/finsight/FinSightApplicationTests.java`
- `backend/src/test/java/com/finsight/unit/transactions/TransactionServiceTest.java`
- `docs/frontend-upgrade.md`
- `frontend/THIRD_PARTY_NOTICES.md`
- `frontend/index.html`
- `frontend/public/cover.svg`
- `frontend/public/horizon.svg`
- `frontend/public/mark.svg`
- `frontend/public/tide.svg`
- `frontend/src/app/App.tsx`
- `frontend/src/app/AppLayout.tsx`
- `frontend/src/components/Brand.tsx`
- `frontend/src/components/Elements.tsx`
- `frontend/src/components/ThemeSelect.tsx`
- `frontend/src/components/ui/skeleton.tsx`
- `frontend/src/features/accounts/AccountsPage.tsx`
- `frontend/src/features/auth/AuthShell.tsx`
- `frontend/src/features/auth/LoginPage.tsx`
- `frontend/src/features/copilot/CopilotChat.tsx`
- `frontend/src/features/copilot/CopilotPage.tsx`
- `frontend/src/features/dashboard/Allocation.tsx`
- `frontend/src/features/dashboard/CashFlow.test.tsx`
- `frontend/src/features/dashboard/CashFlow.tsx`
- `frontend/src/features/dashboard/DashboardPage.tsx`
- `frontend/src/features/dashboard/SpendingTrend.tsx`
- `frontend/src/features/planning/PlanningPage.test.tsx`
- `frontend/src/features/planning/PlanningPage.tsx`
- `frontend/src/features/transactions/Analyzer.tsx`
- `frontend/src/features/transactions/BalancePlot.tsx`
- `frontend/src/features/transactions/PaymentPanel.tsx`
- `frontend/src/features/transactions/StatementImportModal.test.tsx`
- `frontend/src/features/transactions/StatementImportModal.tsx`
- `frontend/src/features/transactions/StatementInsights.tsx`
- `frontend/src/features/transactions/StatementReport.tsx`
- `frontend/src/features/transactions/TransactionFilters.tsx`
- `frontend/src/features/transactions/TransactionsPage.tsx`
- `frontend/src/features/transactions/transactionFilterValues.ts`
- `frontend/src/lib/utils.ts`
- `frontend/src/main.tsx`
- `frontend/src/styles/product.css`
- `frontend/src/types/finance.ts`
- `scripts/check_dashboard_latency.cjs`
- `scripts/check_frontend.cjs`
- `scripts/check_statement_workflow.cjs`
