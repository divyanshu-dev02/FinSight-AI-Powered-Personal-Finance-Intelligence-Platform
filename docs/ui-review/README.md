# FinSight visual quality and performance review

**Latest local review** · [Obsidian Aurora screenshots, usage, measurements and limitations](obsidian.md)

Local production builds compared the clean application at `f46db9e` with the working tree. Both used an isolated Spring Boot hosted demo and a disposable PostgreSQL database on the same Mac. No live credentials, bank records or external provider calls were needed. All screenshot amounts are synthetic demo records.

## See the changes

| View | Before | After |
| --- | --- | --- |
| Sign-in | [Original](before-login.png) | [Product tour](after-login.png) |
| Dashboard | [Original](before-dashboard.png) | [Light](after-dashboard.png) |
| Dashboard at night | [Original](before-dark.png) | [Dark](after-dark.png) |
| Phone, 390 px | [Original](before-phone.png) | [Mobile](after-phone.png) |

![FinSight sign-in and introductory tour](after-login.png)

## Try it

- On a wide screen, select Statements, Trends or Copilot beside the sign-in form. The wallet illustrates the product and contains no bank identifiers. Phone sign-in prioritizes access and skips the wallet download.
- Open **Settings → Visual quality** on desktop or **More → Visual quality** on mobile. The browser remembers the selection. Light, dark and system remain separate controls.
- Use the left and right arrow keys on a cash flow bar, or tap a period. Select income or expenses below it to open that date range. The hover label uses the same four-decimal integer totals as the reading. Numbers remain available with motion disabled.
- In Accounts, hide balances on the current screen or select an active account name for its ledger. The visibility toggle resets on leaving the page. It does not hide the rest of the application. In Planning expand Milestones for the 25%, 50%, 75% and completion thresholds.
- Open the Copilot monthly comparison to select either period by currency. Results link to the underlying spending filters. Under Statement analyzer, review the actual scan and validation messages and verify each preview before confirming.

## Engineering decisions

The baseline already used Vite route splitting, debounced and paginated records, TanStack Query caching, abortable chart queries, separate OCR assets, Recharts for balance history and native two-dimensional charts. The ledger and preview display 15 and 25 records per page. Virtualization would introduce more complexity at those sizes. Cash flow previously rebuilt every accessible bar caption on selection, and account distribution rescanned all accounts for each row. Captions now share the series cache, CashFlow skips unrelated parent updates and distribution builds one total per currency. No arithmetic or SQL changes were needed for these results.

The workspace shell now loads separately. Submitting sign-in starts the shell and dashboard imports together without fetching private data before authentication. The old unconditional illustration preload is gone. CSS perspective, inline SVG and Lucide render the layered wallet. It has a separate dynamic chunk and a static fallback. Native transitions cover short feedback and CSS scroll timelines enhance the orbit where supported. The dashboard has no canvas or animation loop. A 3D transaction graph would obscure comparisons and duplicate the existing drill-downs, so it was deferred. No dependency, rendering service, new server, migration, connection limit or cache configuration was added.

| Preference | Behavior |
| --- | --- |
| Auto | Checks CSS support, available CPU count, memory and data saver hints. Samples 16 frame intervals once when eligible. Up to 20 ms enables depth, above 32 ms drops decoration, otherwise balanced. |
| High quality | Enables perspective and fine-pointer tilt where supported. |
| Balanced | Keeps static layers and short transitions without interactive perspective. |
| Performance | Disables decorative animation, transitions and backdrop filtering. |

Reduced motion takes priority. Visibility changes stop pending frame sampling and pause animation. The Copilot orb runs only during a request, with viewport observation where supported. Charts and amounts are independent of these preferences.

## Data and deployment contracts

The ordinary JSON chat remains available. Consented requests can opt into `POST /api/v1/copilot/chat?stream=true`. The same deterministic path runs first. A provider call can flush newline-delimited JSON stage codes for model requests, financial tool lookups and response checking. The terminal event contains the complete answer and citations. Raw tokens, hidden reasoning and tool arguments never appear in progress events. A failed stream after headers are committed can report a status and retry interval. A truncated response fails closed. There is no extra model call for animation. The backend still executes within its existing provider limits and request thread. Streaming unverified text was deliberately excluded.

Statement progress uses browser PDF text detection and OCR page numbers, upload events and actual job polling. Server-side validation, reconciliation and category assignment do not have individual progress events. Their results appear in review. No timer invents percentages. The browser cancels the request on exit. Server work already accepted may finish independently.

Existing Vercel, Render, Docker and PostgreSQL settings still apply. Deploy the backend first when authorized. A buffering proxy may combine events, leaving only the final answer visible. Verify first-event delivery with an authorized provider before advertising live streaming. Production cold starts, real provider latency and hosted database capacity were outside this run.

## Measurements

Single local lab comparisons, rounded. Small differences can come from scheduling and cache warmth. They are insufficient evidence of a faster live site.

| Measurement | Before | After |
| --- | ---: | ---: |
| Vite main JS, minified / gzip kB | 446.67 / 146.17 | 439.38 / 144.58 |
| Main CSS gzip kB | 17.20 | 18.60 |
| Dashboard chunk gzip kB | 11.59 | 11.96 |
| Separate wallet JS + CSS gzip kB | absent | 0.86 + 1.06 |
| Lighthouse mobile sign-in transfer bytes | 167,858 | 166,420 |
| Mobile performance / accessibility | 100 / 100 | 100 / 100 |
| Sign-in LCP | 901 ms | 901 ms |
| CLS / total blocking time | 0 / 0 ms | 0 / 0 ms |
| Desktop requests through chart interactions | 26 | 32 |
| Dashboard URL to first selectable bar, polling estimate | 791 ms | 783 ms |
| Longest observed interaction event | 32 ms | 40 ms |
| Frame callbacks per second during chart exercise | 60 | 60 |
| Main thread task time during 20 selections | 95 ms | 81 ms |
| Post-GC JS heap after selections, decimal MB | 5.49 | 5.94 |
| Warm accounts p95 | 9 ms | 4 ms |
| Warm dashboard summary p95 | 15 ms | 6 ms |
| Warm recent transactions p95 | 14 ms | 6 ms |
| Warm cash flow p95 | 13 ms | 4 ms |

Budgets for subsequent builds are 150 kB compressed main JS, 20 kB compressed main CSS and 3 kB compressed combined optional art. Code splitting added requests on the desktop journey and the retained heap sample grew. The mobile sign-in lab result meets the 2.5 s LCP and 0.1 CLS goals. The local endpoints fell within 300 ms standard and 500 ms dashboard targets. These are loopback timings across 25 warm samples with concurrent endpoint requests, excluding authentication. No database-only latency or production p95 was inferred. The event maximum is a lab proxy. Field INP, sustained device FPS, CPU percentage and GPU utilization remain unmeasured.

## Verification and limits

- The production build, strict TypeScript, ESLint, 43 Vitest checks and 124 Maven tests passed. Backend integration includes isolated Testcontainers PostgreSQL, cross-user data separation and an equality check between ordinary and streamed replies with a mocked provider.
- Chrome and WebKit on macOS exercised sign-in, dashboard, transactions, accounts, planning, analyzer and Copilot at 320, 360, 390, 430, 768, 1024, 1280, 1440 and 1920 px in light and dark themes. Automated axe checks ran in Chrome at 1440 light and 390 dark. Tests include reduced motion, quality persistence, keyboard selection, privacy masking, drill-down and chat.
- Emulated Pixel 7 and iPhone 13 touch paths completed. Chrome also used 4× CPU throttling, 140 ms network latency, 200 kB/s down and disabled WebGL. No wallet or OCR chunks were fetched on those phone journeys.
- Twelve dashboard → accounts → planning → dashboard cycles with theme changes and rapid interval changes preserved overview values. Post-GC DOM nodes at cycles 2, 7 and 12 were 1,471, 1,457 and 1,465. Heap was 6.76, 7.26 and 7.47 MB. Longer profiling is needed to distinguish cache growth from retention.
- Six generated two-page PDFs were previewed with confirmation blocked. Digital, encrypted, scanned, mixed and rotated previews matched all 40 expected dates, directions and exact amounts and reconciled. Durations were 155, 138, 1,520, 953 and 1,497 ms respectively. The low-resolution scan stopped safely after 1,804 ms. These fixtures do not establish universal OCR accuracy.
- Firefox failed to initialize its profile even with an alternate temporary directory. Physical devices, native Safari, Edge, Windows, Linux, screen readers and live Groq were not verified. No claim of production readiness follows from the lab checks alone.

## Repeat locally

Follow the [isolated demo setup and test tool instructions](../frontend-upgrade.md#verification) using a fresh database, the demo API on 127.0.0.1 port 18088 and the production preview on port 15173. Set NODE_PATH to the temporary QA dependencies and PLAYWRIGHT_BROWSERS_PATH to the browser installation. Run from the repository root.

```sh
node scripts/check_dashboard_latency.cjs
node scripts/measure_ui.cjs "$(mktemp -d)/captures"
ACCESSIBILITY=1 node scripts/check_frontend.cjs chromium webkit
(cd frontend && npm run typecheck && npm run lint && npm run test:run)
(cd backend && ./mvnw verify)
```

Lighthouse used the mobile preset on /login with performance and accessibility categories and headless Chrome. The screenshot harness restricts traffic to the two local origins. Its interception disables browser caching. Keep the same settings on both sides when comparing runs.

## Chart interaction follow-up

[Original cash-flow tooltip](hover-before.png) · [Updated desktop](hover-after.png) · [320 px dark theme](hover-narrow.png)

On the original dashboard, the cash flow popup inherited the bar's width and could grow to 462 px tall at a 320 px viewport. The new shared chart overlay renders outside the scrolling plot, sizes to its content and stays inside the viewport. The same demo values fit in 212 × 117 px on the narrow test. Hover or keyboard focus shows values. Escape, scrolling, resizing, navigation and data replacement dismiss the overlay. Touch users can tap a period to see its persistent reading. Spending trend keeps its vertical scale visible while the plot scrolls horizontally.

The follow-up build passed 45 Vitest checks, typechecking, lint, Chrome and WebKit layout checks and the synthetic statement preview exercise. The shared chart code adds 0.88 kB of compressed JavaScript and 0.55 kB of compressed CSS to chart routes. Main JavaScript measured 144.62 kB compressed. The Lighthouse table above describes the earlier design pass.

## Dark theme follow-up

[Desktop dashboard](night-dashboard.png) · [Phone dashboard](night-phone.png) · [Sign-in](night-login.png)

Choose Dark in the appearance control or use System with the device in dark mode. The overview uses the light theme’s card layout with charcoal backgrounds, off-white figures and muted icons. Cash flow pairs grey income bars with blue expense bars. Signed changes and transaction amounts keep their financial colours. The sign-in artwork is monochrome.

The local production build passed type checking, lint and 45 frontend tests. Playwright checked seven screens across nine viewport widths in both themes in Chrome and WebKit. Automated accessibility checks ran in Chrome at 390 px in dark mode and 1440 px in light mode. The light mobile dashboard comparison changed only at the demo expiry time. One local mobile Lighthouse run on the sign-in page scored 100 for performance and 100 for accessibility with zero layout shift. These results describe the local demo.
