# FinSight

FinSight is a personal finance app for reviewing bank statements, tracking
spending, planning budgets, and asking questions about your finances. Created
and maintained independently by Divyanshu.

**[Launch FinSight](https://finsight-divyanshu.vercel.app/login)** ·
[See features](#features) · [Run locally](#run-locally)

## Live demo

Select **Auto-fill Demo Credentials**, then **Sign In** to explore the read-only
workspace with sample data. On the dashboard, change the chart’s date range
and select **View range transactions** to see the records behind the totals.

[Create an account](https://finsight-divyanshu.vercel.app/register) to use your
own workspace, or [open FinSight on Render](https://finsight-web-divyanshu.onrender.com/login).
Both sites share a backend that may take time to wake up after inactivity.

## Features

- **Dashboard** with account balances, cash flow, and spending charts. Choose
  a date range and open the transactions behind a chart.
- **Transactions and statement imports** with filters, CSV export, and a
  review step for CSV, Excel, and PDF imports. Review possible duplicates and
  category suggestions before saving.
- **Planning** with budgets, savings goals, recurring bills, and expected income.
- **Spending brief and Copilot** for comparing periods, spotting potential
  recurring charges, and asking questions about your records. Conversational
  AI requires provider configuration and user consent.
- **Light, Dark, and System themes** available from the **Color theme** menu.
  The browser remembers the selection.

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
