# FinSight · Obsidian Aurora

[Desktop](obsidian-dashboard.png) · [Tablet](obsidian-tablet.png) · [Phone](obsidian-phone.png) · [Sign-in](obsidian-login.png) · [Earlier theme](night-dashboard.png)

These screenshots show synthetic demo records on localhost.

## Explore the update

1. Open [FinSight](https://finsight-divyanshu.vercel.app/login), choose **Dark**, then use **Auto-fill Demo Credentials** and **Sign In**. System follows the device preference. Light keeps its original palette.
2. On **Dashboard**, hover or focus the income or expenses sparkline for six monthly totals. Select it to open that six-month range in Transactions. Net worth shows the current balance. There is no inferred net worth history.
3. In **Cash flow**, use **Net** for income less expenses, **Trends** for separate income and expense lines or **Columns** for grouped bars. Choose **Weekly** or **Monthly** or expand the dates to choose a range of up to 366 days. Use the arrow keys or tap a point. The links below the plot open the selected period. [Tooltip](obsidian-tooltip.png) · [Mobile comparison](obsidian-comparison.png)
4. In **Breakdown**, choose a category to see the underlying spending. In **Where your money went**, select **Merchants** and open a merchant. Select a payment to see its details.
5. In **Statement analyzer**, select **Use sample** and **Parse & Preview Statement**. Check reconciliation, then **Review → Bank details** for source information. Reports with more than 25 matching entries offer **Quick scan**. Arrow keys, Home, End and Enter open the selected entry in the full editor. The preview can be closed without importing. [Report](obsidian-report390.png) · [Source details](obsidian-evidence.png)
6. In **Copilot**, ask “How much did I spend this month?” and open the source links. Choose the spending comparison to see the monthly chart. [Local answer and evidence](obsidian-chat.png)

## Design and data choices

The first paint and the app background use the same near-black colour. The existing semantic Tailwind palette uses the dark CSS variables. Graphite cards, violet highlights and cyan controls distinguish data and actions. Muted text and negative amounts use lighter shades for small text. Inter is the first local font choice for its compact numerical layout. Plus Jakarta Sans follows. System fonts handle devices without either font. No remote font request or new dependency is needed. Installed font availability affects appearance.

The net area uses a zero baseline, including when a period is negative. All three views use the same authenticated daily records. Income and expenses are summed in units of 0.0001 before subtraction. Only plotting coordinates use floating point. The income and expense mini charts share the existing six-month query. Each has its own scale. Compare absolute magnitudes in **Trends**, which uses one scale for both lines.

Statement Quick scan renders a small window of rows, including a few just outside the viewport. The full editor stays paginated at 25 rows to preserve variable-height source details, and the transaction ledger requests 15 rows per page. Search temporarily disables printing to prevent exporting the previous selection. The original confirmation step and duplicate handling remain in place.

## Local measurements

One comparable run per build on the same machine with local synthetic data. The baseline is the immediately preceding charcoal theme. Chrome Lighthouse used its mobile preset on the sign-in route. The dashboard run used Playwright, switching from light to dark and selecting 20 periods. Requests were restricted to the two local origins. Browser interception disables normal caching.

| Measurement | Before | Obsidian Aurora |
| --- | ---: | ---: |
| Lighthouse performance / accessibility | 100 / 100 | 100 / 100 |
| Sign-in largest contentful paint | 902 ms | 901 ms |
| Layout shift / blocking time | 0 / 0 ms | 0 / 0 ms |
| Dashboard URL to selectable period, polling estimate | 784 ms | 787 ms |
| Requests through the chart interaction run | 34 | 34 |
| Frame sampling during interaction | 60 fps | 60 fps |
| Longest observed event duration | 32 ms | 32 ms |
| Compressed entry JavaScript | 144.62 kB | 144.63 kB |
| Compressed main CSS | 18.00 kB | 19.30 kB |
| Compressed dashboard JavaScript | 12.06 kB | 13.41 kB |
| Compressed analyzer JavaScript | 21.50 kB | 22.35 kB |

The measured timings were effectively steady within single-run variation. The added visuals cost some CSS and route code. The measurements do not establish production latency or cold-start performance.

## Verification and limits

- Frontend production build with TypeScript, lint and 48 tests across 15 files passed. Cases cover exact decimals, negative net flow, zero totals, leap days, filtered reports and keyboard selection.
- Chrome and WebKit checked both themes at nine viewport widths from 320 to 1920 px on sign-in, dashboard, transactions, accounts, planning, analyzer and Copilot. Chrome axe checks sampled light desktop and dark mobile. Additional checks covered the report, Quick scan and a Copilot answer. Automated checks cannot establish complete accessibility or physical-device compatibility.
- A separate Chrome run verified one request for the initial cash flow and both sparklines, unchanged tooltip amounts across modes, merchant navigation and three source links in a local Copilot response. The demo provider was off. Live Groq and network delivery of streamed status events remain unverified.
- The built-in eight-entry sample reconciled. A generated 87-row CSV reached the last row by keyboard. The confirmation dialog was dismissed and import requests were blocked. No real statements or production accounts were used.
- These measurements describe the local build. The update includes no database migration.

See [the existing test setup](README.md) and run the local browser checks with a disposable demo backend. Screenshots from different runs can show different session times and dates.
