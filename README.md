# FinSight

FinSight is a personal finance workspace that turns bank statements into
spending charts, budgets, and insights you can trace back to individual
transactions. Created and maintained independently by Divyanshu.

**[Launch FinSight](https://finsight-divyanshu.vercel.app/login)** ·
[See features](#features) · [Run locally](#run-locally)

## Live demo

1. Select **Auto-fill Demo Credentials**, then **Sign In** to open the
   read-only workspace with sample data.
2. On **Dashboard**, choose a date range in **Spending trend**.
3. Select **View range transactions** to see the records behind the chart.

[Create an account](https://finsight-divyanshu.vercel.app/register) to use your
own workspace, or [open FinSight on Render](https://finsight-web-divyanshu.onrender.com/login).
Both sites share a backend that may take time to wake up after inactivity.

## Features

| Area | What you can do |
| --- | --- |
| Dashboard | Review balances and cash flow. Inspect spending by date, category, or merchant. |
| Transactions | Search and filter records, record account activity, and export CSV. |
| Statement imports | Preview CSV, Excel, and PDF statements and review possible duplicates and category suggestions before saving. |
| Planning | Set budgets and savings goals. Track recurring bills and expected income. |
| Spending brief and Copilot | Compare periods, spot potential recurring charges, and ask questions about your records. Conversational AI requires provider configuration and user consent. |
| Appearance | Choose Light, Dark, or System from the theme picker on the sign-in page or in the workspace header. The picker also works with the keyboard. |

## Architecture

```mermaid
flowchart LR
    V["Vercel frontend"] --> API["Spring Boot API · Render"]
    R["Render frontend"] --> API
    API --> DB[("PostgreSQL · Neon")]
    API -.-> AI["Optional AI provider"]
```

The Render Blueprint reads `render.yaml` from `main`. Only changes under
`backend/` trigger a Git-based automatic backend build. Blueprint configuration
changes still sync separately.

The backend container caps the JVM heap relative to its memory limit and uses
first-tier JIT compilation to reduce startup work on Render's low-CPU free
tier. This trades some potential peak throughput for faster startup. Local
development through Maven continues to use its normal JVM settings.

For a local runtime-only image, build the executable JAR first and then use
the root Dockerfile.

```sh
cd backend && ./mvnw verify && cd ..
docker build -t finsight-backend-local .
```

The Render service builds its own JAR with `backend/Dockerfile`.

Production PostgreSQL is hosted on Neon. Configure `SPRING_DATASOURCE_URL`
with the TLS-enabled JDBC URL, plus `SPRING_DATASOURCE_USERNAME` and
`SPRING_DATASOURCE_PASSWORD` in the Render backend's environment. Use the
direct connection for Flyway migrations and database exports. Keep database
archives and credentials outside Git. The local `DB_*` settings remain supported.

## Run locally

FinSight uses React, TypeScript, Vite, and Tailwind CSS on the frontend, and
Java 21, Spring Boot, and PostgreSQL on the backend.

Install Java 21, Node.js 20 or later, Docker Compose, and Make. Clone the
repository, open it in a terminal, and copy the environment template.

```sh
cp .env.example .env
```

Set `DB_PASSWORD` and a random `JWT_SECRET` of at least 32 bytes in `.env`.
Start the infrastructure and backend.

```sh
make dev-up
make backend-run
```

In a second terminal, install and start the frontend.

```sh
make frontend-install
make frontend-dev
```

Open the [local app](http://localhost:5173).

<details>
<summary>Load local demo data</summary>

Set
`DEMO_LOGIN_ENABLED=true` and a private `DEMO_PASSWORD` of 16–72 UTF-8 bytes
in `.env.local`. Restart the backend and run `make demo-seed` after migrations
finish.

</details>

<details>
<summary>Configure Copilot</summary>

The suggested questions work without a provider key or AI consent, including
during a Groq cooldown. FinSight reads the signed-in user's records directly.
Try “What is the progress of my savings goals?”, “Show my account balances”,
“Show my budgets” or “Show upcoming bills and income”. Budgets use the
selected month. Upcoming items cover today and the following 29 days.
Open the source link for the full list when a summary is shortened.

Choose English or Hindi in Copilot and pick a period, then a question.
The menu reads the database with a fresh request and no AI conversation history.
Typed questions also support common English, Hindi and some Hinglish phrases.
For example, try the following.

- How much have I spent in November 2026?
- What was my largest expense last month?
- Spending by category from 2026-11-01 to 2026-11-30
- Spending at "Cafe" last 30 days
- Spending on "Groceries" last month
- Spending from account "Demo Everyday" this year
- इस महीने कितना खर्च हुआ?

Quoted names use exact case-insensitive matching. Use one filter at a time.
Dates are inclusive. Explicit relative dates use the account owner's time zone.
Without dates, the new summary queries use the selected statement month.
Only active accounts are included. Transfers are excluded and currencies stay
separate. Credits can include refunds. Net cash flow is credits minus debits.
Merchant and category results show up to five groups per currency, with a
12-row display cap. Limited results are not overall totals.

Other questions can require provider consent and remain subject to provider
limits. A configured provider alone does not guarantee available quota.

Set one provider in the backend environment or in the ignored `.env.copilot`
file for local development, then restart the backend.

| Provider | Environment variables |
| --- | --- |
| Groq | `COPILOT_PROVIDER=groq`, `COPILOT_GROQ_API_KEY` |
| OpenAI | `COPILOT_PROVIDER=openai`, `COPILOT_OPENAI_API_KEY`, `COPILOT_OPENAI_MODEL` |

</details>

<details>
<summary>Run tests</summary>

```sh
make backend-test
npm --prefix frontend run test:run
```

The backend integration tests use Docker to start an isolated PostgreSQL instance.

</details>
