# FinSight

FinSight helps you see where your money goes. Import a bank statement, explore spending by date, category or merchant, and open the transactions behind a chart. Use Copilot to ask questions about the same records.

**[Open FinSight](https://finsight-divyanshu.vercel.app/login)** · [Create an account](https://finsight-divyanshu.vercel.app/register) · [Try Copilot](#copilot) · [Run locally](#run-locally)

## Try the live demo

1. Select **Auto-fill Demo Credentials**, then **Sign In**. Each hosted demo sign-in creates a separate temporary workspace with sample records. You can edit, analyze and confirm imports, and try planning tools. Use synthetic files only.
2. Open **Dashboard → Spending trend**. Choose **1 month**, **3 months**, **6 months** or **Custom**. For custom dates, select both endpoints and apply them.
3. Pick a currency and select **View range transactions** to check the total against the underlying expenses.
4. Open **Copilot**, choose **English** or **हिन्दी**, select the same dates and tap **Spending** or **कुल खर्च**. Compare the amount for the same currency.

### Check the demo balances

Each fresh hosted demo includes the current month through today and five complete months. Open **Accounts** to inspect Demo Everyday, Demo Savings, Demo Credit Card, Demo Pocket and the USD Travel Wallet. The ledger includes recurring bills, variable grocery purchases, ₹25.50 tea payments, freelance work and occasional larger expenses. Select **Dark** in the theme menu to view the charcoal dashboard and its moonlit net-worth card.

- **Check a complete month.** Select last month on the dashboard. INR income should be ₹62,000 and expenses ₹25,377. That includes ₹255 for ten visits to Demo Chai. Transfers to savings and payments against the card move balances without adding expenses. The course charged to the card counts once.
- **Try a statement.** In a fresh temporary demo, open **Statement analyzer → Use sample → Parse & Preview Statement**. The eight entries contain ₹800 in credits and ₹986.25 in debits. Previewing leaves Demo Pocket at ₹2,000. Review the rows and confirm all eight to change it to ₹1,813.75. The sample shortcut disappears when the balance changes.
- **Verify the result.** In **Copilot → Planning, balances and comparisons**, select **Show my account balances**. Compare the answer with **Accounts**. The dashboard converts the USD wallet to INR for net worth using the app’s configured rate. Account balances and net worth are current even when you select an earlier reporting month.

Personal accounts start with their own data. Add a financial account under **Accounts** before uploading a statement in the matching currency.

The hosted demo ends at the time shown in the banner (normally 15 minutes). Sign out and sign back in if you still have an older read-only demo session. Each new sign-in starts fresh. The server removes expired workspaces every five minutes while running, including records created inside them. Personal accounts and the local development fixture have no demo expiry.

**Currency totals.** Monthly income, expenses, savings rate and comparisons use transactions in the account owner’s base currency. Spending trend and Copilot show other currencies separately. Net worth continues to use converted account balances.

[The Render frontend](https://finsight-web-divyanshu.onrender.com/login) and the Vercel site share the same API and database. After inactivity, the first sign-in or data request can take longer while the backend wakes up.

## Features

| Workspace | What you can do |
| --- | --- |
| Dashboard | Review net worth, income, expenses and savings rate. Switch between spending bars and a running total. Explore categories, merchants and recent transactions. |
| Accounts | Track balances across accounts and currencies. Review opening balances and archive inactive accounts. |
| Transactions | Record income and expenses, search and filter entries, and export CSV. |
| Statement analysis | Search a full statement, compare months and see which payments add up. Check balances, print a report and review possible duplicates before saving. |
| Planning | Set monthly category budgets and savings goals. Track recurring bills and expected income, and link occurrences to recorded transactions. |
| Spending brief | Compare periods and investigate changes or possible recurring charges. |
| Copilot | Ask about your records in chat or select a guided question. Open source links to check the answer. |
| Appearance | Choose Light, Dark or System from the sign-in page or workspace header. Dark mode includes distinct chart highlights, financial amount colors and an opaque mobile navigation bar. |

### How the numbers work

- **Account balance** equals opening balance plus credits minus debits.
- **Spending** includes recorded debits from active accounts, excluding transfers. A refund recorded as a credit does not reduce gross spending.
- **Net cash flow** equals recorded credits, including refunds, minus debits, excluding transfers. FinSight reports each currency separately in the spending chart and direct cash-flow answers.
- **Date ranges** include both endpoints. The dashboard groups up to 31 days by day and longer ranges by calendar month, up to 366 days. The first and last months can be partial.
- **Currency conversion** for consolidated dashboard figures uses a [fixed rate table](backend/src/main/java/com/finsight/analytics/service/CurrencyConversionService.java). Treat cross-currency figures as estimates.

### Explore cash flow and payment history

On **Dashboard → Cash flow**, choose monthly or weekly totals. Select the date line to set an inclusive range. Choose **Net**, **Trends** or **Columns** to see the same records from different angles. Select a period, then open **Income** or **Expenses** to see matching records. The small income and expense charts open six months of transactions. Use **Breakdown → Accounts** for native balances grouped by currency. Net worth uses the existing fixed conversion rates.

In **Transactions**, select a payment name to see its original description. A saved merchant name links to payment history for active accounts in the same currency. For eligible records, you can correct the name or category and choose whether to remember a category for future matching imports.

See [Obsidian Aurora screenshots and usage](docs/ui-review/obsidian.md) and the [visual quality guide and local benchmarks](docs/ui-review/README.md) for the settings, before-and-after screenshots and test coverage. The [earlier interface review](docs/frontend-upgrade.md) covers the original dashboard and analyzer workflows.

### Import a statement

Open **Statement analyzer** from the sidebar, **Analyze** on your phone, or **Transactions → Analyze or import statement**. Select an account in the statement currency and choose **Parse & Preview Statement**. Try the [six-month INR sample](sample_spending.csv) without saving anything. Use **Overview**, **Spending**, **People & merchants**, **Transactions** and **Review** to explore the file. Close the preview to leave without saving. **Review & import** opens the review list. Check the count before confirming because filters can hide included rows.

1. **Statement** includes all valid rows from the file, including possible matches. Invalid rows are excluded. Compare the counts and totals with your original. The optional balance check uses opening balance + credits − debits across the whole file, even when you filter. A match cannot detect errors that cancel out.
2. Tap a month, category or payee to see its payments. Search descriptions or combine direction, date and amount limits. Both endpoints are inclusive. Filters run before pagination. The monthly average includes only months with records in the selection, including months with credits alone.
3. **Small payments** starts at 100 units of the selected currency, inclusive. Tea, coffee and possible transfer groups can overlap. A UPI label alone does not establish a transfer. Debits include withdrawals and transfers. Refunds appear as credits. Estimated categories use merchant clues and a small trained classifier. Confirm a category to save it.
4. Choose **Print / Save PDF** to export the current selection. The report can include sensitive descriptions and payee names. The preview runs on the FinSight server and in your browser without sending statement data to Groq.
5. **Proposed import** reflects duplicate choices. A matching account, date, amount, direction and normalized description can represent a genuine repeat purchase. Use **Keep row** for individual matches. Only **Confirm import** writes transactions, using the entire file with your duplicate choices, regardless of report filters. Check import history if confirmation is interrupted.

#### Verify the report before saving

- Open **Check the whole statement** for the opening balance, gross movements read from the file, calculated close and any difference from the reported close. Gross amounts may include disputed entries. The filtered cards exclude them. Open **Bank details** to compare the original narration, page, direction, channel and running balance with the bank export. An OCR word score describes the text recognition. Check every digit independently. **Edit row** lets you correct a date, description, direction, amount or counterparty. Recheck duplicate and transfer choices after an edit.
- Open **People & businesses** for a filtered payment profile, **Running balance** for printed balances with gaps, or **Monthly debit mix** for category changes. Use **Payment activity & channels** and **Sources, channels & repeating payments** to inspect income sources, debit channels and possible monthly patterns. Select a group to filter the entries. The preview includes cash and transfers in money out. A transfer candidate needs an explicit decision to link both sides in the ledger.
- Open **Ask about this selection** and try **Summary**, **Small payments**, `How much did I send to Rahul?` or `Received from Rahul`. Use the exact payee label. These limited questions use the current filters on this device. Copilot on the main navigation uses confirmed records. It also supports frequent payees, incoming and outgoing payments, uncategorized debits and internal transfers.
- Check **Proposed import**, the excluded count and the whole-file balance status. A closing mismatch blocks import. Unresolved rows stay out. Scans, corrections and partial results require acknowledgement. **Saved category rules** on the upload screen lets you change or remove a rule for future previews.

The synthetic sample contains 32 rows. With no filters, debits are ₹6,841.75, credits are ₹72,075.25 and net change is +₹65,233.50. An opening balance of ₹1,000 gives a closing balance of ₹66,233.50. The 15 debits up to ₹100 total ₹580.50. Try keeping the second ₹25 chai payment on 2 December and compare the proposed totals on an empty account.

#### Supported statement layouts

| File | What the reader expects |
| --- | --- |
| UTF-8 CSV, TSV or delimited TXT | Comma, tab or semicolon. Put the header within the first 50 lines. Prefer date, description and separate debit/credit fields. A single amount requires an explicit direction, DR/CR or sign. |
| Excel (`.xlsx`, `.xls`) | One statement sheet, with the header in the first 50 rows. Export values instead of formulas. For a single numeric amount column without a direction, negative values establish the signed convention. |
| Text PDF, including password-protected files | Up to 500 pages. Dated single-line entries with decimal amounts and clear DR/CR markers or supported debit, credit and balance columns. Wrapped descriptions work in two supported table layouts. |
| Scanned or mixed PDF (web browser) | Up to 12 image pages in the supported ruled A4 INR layout. Two aligned grids are recognized. One uses a posted date and Cr/Dr amount. The other uses a transaction date with separate debit and credit columns. Both need descriptions and running balances. Mixed files must have recognizable transaction rows on every page. |

Use day-first dates or ISO dates. Two-digit years mean 2000–2099. Use one currency per statement. FinSight rejects recognized currency mismatches and assumes the account currency where none is identified. The parser tests cover synthetic HDFC-, ICICI- and SBI-style examples. Individual exports vary by bank and account.

The upload limit is **10 MB per file** and **10,000 rows**. Previews expire after 20 minutes and can become unavailable earlier on restart or eviction. Existing API clients receive 25 preview rows by default. The web app requests the entire preview with `includeAllRows=true` and sums the four-decimal `exactAmount` strings using scaled integers.

### Reviewing scanned statements

In **Transactions → Analyze or import statement**, select your INR account, choose the PDF and press **Parse & Preview Statement**. The counter shows the page being read. Check **Review errors** and compare row counts, dates, names and balances with the original before importing. A partial report excludes flagged entries and cannot establish total spending for the period.

The web app uses [PDF.js](https://github.com/mozilla/pdf.js) to render scans and [Tesseract.js](https://github.com/naptha/tesseract.js) with a pretrained English model to read the table in your browser. Use a current browser with WebAssembly and Web Workers. Scanning one page at a time limits memory use. Mobile performance varies. The browser retries upside-down tables. Faint scans, unsupported page layouts or cover sheets may require a bank CSV or Excel export.

- The browser detects table lines and reads the full table, numeric columns and a higher-contrast crop separately. The upload still sends the original PDF, optional password and extracted cells to the FinSight backend for validation. No external OCR provider or Groq call is involved. Uploads do not train either model.
- PDFBox checks the page count and text layer. Java validates page order and column headers, then checks each printed amount and debit or credit against adjacent running balances using decimal arithmetic. If two balances support the same amount, a unique reading on the next row can resolve the balance. Missing digits are never calculated from the difference.
- Failed payments, ambiguous amounts and inconsistent balances stay out of totals and imports. A matching balance cannot verify the narration, category or transaction date. Unreadable tables stop the preview.

Run the usual web and backend commands. Vite copies the pinned OCR assets from npm packages into the ignored `frontend/public/ocr/` directory during startup and build. Serve the generated assets with the web app, including the JavaScript MIME type for `.mjs`. No native OCR installation is needed. For optional direct API testing on macOS, `make backend-run-vision` builds the Swift helper. The web flow uses browser recognition by default.

Scans and uploads over 1 MiB use a temporary, owner-only validation job. Keep this tab open. The browser does OCR before submitting the job. If validation is cancelled, expires or the server restarts, re-upload the file. No additional API key is required. Manually corrected entries retain the prior parsed values in the saved transaction notes.

**Six-file follow-up** — All 960 reference rows were detected. Each statement had source discrepancies. The preview included 840 entries and excluded 120, including 10 failed payments. See the [application benchmark](docs/statement-followup.md) and [field measurements](docs/statement-benchmark.json) before interpreting any totals.

**Earlier local evaluation** covered five readable two-page PDF variants with eight known transactions each. Each returned all eight exact dates, directions and amounts. A low-resolution copy was rejected. Larger scanned examples required manual review. See the [implementation report and reproducible benchmark](docs/statement-readiness.md) for timings, model comparison, limitations and release blockers. This describes the local branch. Hosted deployment is pending.

### How FinSight estimates a category

FinSight first uses your review, a saved rule for this payee and direction, or a category supplied by the file, in that order. Otherwise a small classifier looks for merchant names and transaction terms. The review screen shows the clue behind the estimate. An ATM withdrawal, cheque or possible transfer describes the movement of money. The final purchase can still be unknown.

For an unfamiliar UPI address, choose the correct category once. You can apply it to other uncategorized rows for the same address and direction across this file. Check **Use for future** to save a rule for your account when confirming the import. A personal name, amount or reference number alone cannot establish what was purchased.

#### Reproducing the category model

Run `python3 scripts/train_statement_categories.py /tmp/finsight-training.csv` from the repository root. The script downloads the pinned [Indian synthetic transaction corpus](https://huggingface.co/datasets/Sumeetgpt/indian-transaction-categorization-synthetic/tree/8c1257ed776f74f83871a182ac06548efd8c1308) by Sumeetgpt (MIT), verifies its checksum and rebuilds `backend/src/main/resources/statement-model.tsv`. The runtime needs no network access for classification.

The corpus has 970 labeled examples. Six aggregate pattern counts represent 185 additional weakly labeled examples from sample statements. Only approved vocabulary, category names and counts enter the model. Each term requires at least two occurrences for the winning category and 90% agreement. This is a training threshold, not a calibrated probability. The script reports coverage on a synthetic split before the final fit. Similar templates can occur in both partitions, so the result cannot measure accuracy on unfamiliar banks.

## Copilot

**Guided questions** read the signed-in user's latest records directly. Choose a period, then tap spending, income, net cash flow, top merchants, spending by category, largest expense or expense count. Reopen the menu to ask another question with the same dates. These requests work without an AI key, provider consent or Groq quota.

**Typed questions** support common English and Hindi phrases and some Hinglish. Try these examples with dates and names from your own records.

| Ask | What to expect |
| --- | --- |
| How much have I spent in November 2026? | Spending totals by currency |
| Spending by category from 2026-11-01 to 2026-11-30 | Highest-spend categories in that interval |
| What was my largest expense last month? | Largest individual expense per currency |
| Spending at "Cafe" last 30 days | Expenses matching the merchant name |
| Spending on "Groceries" last month | Expenses in the named category |
| Spending from account "Demo Everyday" this year | Spending from one account |
| इस महीने कितना खर्च हुआ? | Month-to-date spending in Hindi |
| Pichle mahine kitna kharcha hua? | Last month's spending |
| What is the progress of my savings goals? | Saved, target and remaining amounts |

Use one quoted filter at a time. Names match exactly, ignoring case. Relative dates use your account time zone. Typed summaries without dates use the selected statement month. Merchant and category rankings show up to five groups per currency, capped at 12 displayed rows.

**Planning, balances and comparisons** includes shortcuts for account balances, savings goals, monthly budgets and upcoming bills and income. Budgets follow the selected month. Upcoming items cover today and the next 29 days.

**Optional AI chat** handles broader questions with a configured provider and your consent. Enabling it allows FinSight to send conversation context and relevant financial data to the provider. Groq can return a usage limit even when its credentials are valid. The guided questions remain available during a cooldown. If a typed request is unsupported, try a narrower question or use the menu.

## Architecture

```mermaid
flowchart LR
    Web["React web app · Vercel or Render"] -->|HTTPS| API["Spring Boot API · Render"]
    API -->|Authenticated reads and writes| DB[("PostgreSQL · Neon")]
    API -->|Supported questions| Ledger["Financial query engine"]
    Ledger -->|Read-only queries| DB
    API -.->|With consent| AI["Groq or OpenAI"]
```

| Layer | Implementation |
| --- | --- |
| [Frontend](frontend/src) | React 19, TypeScript, Vite, Tailwind CSS, React Router and TanStack Query |
| [Backend](backend/src/main/java/com/finsight) | Java 21, Spring Boot, Spring Security, JWT, Spring Data JPA and JDBC |
| [Database](backend/src/main/resources/db/migration) | PostgreSQL with versioned Flyway migrations. Hibernate schema generation is disabled. |
| [Copilot](backend/src/main/java/com/finsight/copilot) | Direct financial queries, planning tools and optional provider-assisted answers |
| Tests | JUnit, Testcontainers, Vitest and React Testing Library |

## Run locally

Install JDK 21, Node.js 24 or later, Docker with Compose, and Make. Run the following commands from the repository root. Local PostgreSQL uses its own Docker volume and does not synchronize with Neon.

### 1. Configure the backend

For a new checkout, create the local environment file without replacing existing settings.

```sh
test -f .env || cp .env.example .env
```

Set a private `DB_PASSWORD` and a random `JWT_SECRET` of at least 32 bytes in `.env`. If you already have a local database, keep its existing credentials. The local profile also reads `.env.copilot` and `.env.local`. Keep all credentials outside Git and out of frontend variables.

### 2. Start the services

Start Docker, then run the following in the first terminal.

```sh
make dev-up
make backend-run
```

Wait for the [backend health check](http://localhost:8080/actuator/health) to report `UP`. In a second terminal, install dependencies and start Vite.

```sh
npm --prefix frontend ci
make frontend-dev
```

Open [localhost:5173](http://localhost:5173). Vite forwards `/api` requests to port 8080. Register a local account or enable the optional demo below.

To stop, press **Ctrl+C** in both terminals and run `make dev-down`. Avoid `make dev-reset` during normal development because it removes local database volumes.

<details>
<summary>Load local demo data</summary>

Set `DEMO_LOGIN_ENABLED=true` and a private `DEMO_PASSWORD` of 16–72 UTF-8 bytes in `.env.local`. Restart the backend, wait for migrations to finish, then run `make demo-seed` from the repository root.

</details>

<details>
<summary>Enable optional AI chat</summary>

Set one provider in the backend environment or the ignored `.env.copilot` file and restart the backend.

| Provider | Settings |
| --- | --- |
| Groq | `COPILOT_PROVIDER=groq`, `COPILOT_GROQ_API_KEY` and optionally `COPILOT_GROQ_MODEL` |
| OpenAI | `COPILOT_PROVIDER=openai`, `COPILOT_OPENAI_API_KEY` and `COPILOT_OPENAI_MODEL` |

Verify the provider with a general question after enabling consent. A successful guided answer verifies the database path only.

</details>

## Test and build

Keep Docker running. Backend integration tests start an isolated PostgreSQL instance.

```sh
(cd backend && ./mvnw verify)
npm --prefix frontend run typecheck
npm --prefix frontend run lint
npm --prefix frontend run test:run
npm --prefix frontend run build
```

The [backend workflow](.github/workflows/backend-ci.yml) and [frontend workflow](.github/workflows/frontend-ci.yml) run on pull requests targeting `main` and pushes to `main`.

## Deployment

- **Frontend** — Vercel and Render serve the web app. Set `VITE_API_BASE_URL` to the backend origin for a separately hosted static frontend. The API client appends `/api/v1`.
- **Backend** — The [Render Blueprint](render.yaml) follows `main`. Changes under `backend/` trigger automatic API builds. Blueprint configuration syncs separately. The [backend Dockerfile](backend/Dockerfile) builds the JAR and uses a memory-aware heap cap and first-tier JIT compilation to reduce startup work on the free instance.
- **Database** — Configure `SPRING_DATASOURCE_URL` with a TLS-enabled PostgreSQL JDBC URL, plus `SPRING_DATASOURCE_USERNAME` and `SPRING_DATASOURCE_PASSWORD` on the backend. Use a direct Neon connection for migrations and database exports. Keep backups outside the repository and test restores in an isolated database.

For a local runtime-only image, run the backend verification command above first, then build the [root Dockerfile](Dockerfile) with `docker build -t finsight-backend-local .`.

After a release, check [API health](https://finsight-backend-xctn.onrender.com/actuator/health), sign in to the demo, and compare a guided answer with the same dashboard dates and currency. Verify optional AI chat separately.

---

Created and maintained independently by Divyanshu.
