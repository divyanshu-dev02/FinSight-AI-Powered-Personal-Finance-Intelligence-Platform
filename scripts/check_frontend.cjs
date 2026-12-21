// Run against a local production preview and isolated demo backend only.
const assert = require("node:assert/strict");
const playwright = require("playwright");
const origin = "http://127.0.0.1:15173";
const local = new Set([origin, "http://127.0.0.1:18088"]);
async function check(engine) {
  const browser = await playwright[engine].launch(
    engine === "chromium" ? { channel: "chrome" } : {},
  );
  const issues = [];
  try {
    const p = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    p.setDefaultTimeout(8500);
    await p.route("**/*", (route) =>
      local.has(new URL(route.request().url()).origin)
        ? route.continue()
        : route.abort(),
    );
    p.on("pageerror", (e) =>
      issues.push(
        "runtime " +
          e.name +
          " " +
          e.message.slice(0, 160) +
          " " +
          e.stack?.slice(0, 100),
      ),
    );
    p.on("console", (m) => {
      if (m.type() === "error") issues.push("console " + m.text().slice(0, 75));
    });
    const button = (name) => p.getByRole("button", { name, exact: true });
    const matrix = async (path) => {
      if (new URL(p.url()).pathname !== "/" + path)
        await p.goto(origin + "/" + path);
      await p
        .locator(
          {
            dashboard: ".flow",
            transactions: ".ledger",
            accounts: ".account-summary",
            planning: "#plan-goals",
            copilot: ".copilot-chat",
            analyzer: ".drop",
            login: "input[type=password]",
          }[path],
        )
        .first()
        .waitFor();
      await p.waitForLoadState("networkidle");
      if (engine === "chromium" && process.env.ACCESSIBILITY)
        await p.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
      for (const theme of ["light", "dark"]) {
        await p.getByLabel("Color theme").first().selectOption(theme);
        for (const width of [320, 360, 390, 430, 768, 1024, 1280, 1440, 1920]) {
          await p.setViewportSize({ width, height: width < 600 ? 808 : 940 });
          const overflow = await p.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          );
          if (overflow > 1)
            issues.push(path + " " + width + " overflow " + overflow);
          assert.equal(
            await p.locator("html").getAttribute("data-theme"),
            theme,
          );
          if (
            engine === "chromium" &&
            process.env.ACCESSIBILITY &&
            width === (theme === "light" ? 1440 : 390)
          ) {
            const problems = await p.evaluate(async () =>
              (
                await window.axe.run({
                  runOnly: {
                    type: "tag",
                    values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
                  },
                })
              ).violations.map((v) => [
                v.id,
                v.nodes.length,
                v.nodes.slice(0, 12).map((n) => n.target),
                v.nodes[0].failureSummary.slice(0, 160),
              ]),
            );
            if (problems.length) issues.push([path, theme, problems]);
          }
        }
      }
      console.log(
        engine,
        path,
        JSON.stringify(
          issues.splice(0).map((i) => {
            process.exitCode = 1;
            return i;
          }),
        ),
      );
    };
    await matrix("login");
    await p.getByRole("button", { name: /Auto-fill Demo/ }).click();
    await button("Sign In").click();
    await p.waitForURL("**/dashboard");
    await matrix("dashboard");
    await button("Collapse sidebar").click();
    await button("Expand sidebar").click();
    await button("Weekly").click();
    await p.locator(".flow-bars button").last().click();
    await p.locator(".flow-reading a").last().click();
    await p.waitForURL(/transactions.*type=EXPENSE/);
    await p.locator("main h1").filter({ hasText: "Transactions" }).waitFor();
    await p.waitForLoadState("networkidle");
    await p.goto(origin + "/transactions");
    await matrix("transactions");
    await p.setViewportSize({ width: 390, height: 844 });
    await p.locator(".payment-name").first().press("Enter");
    await p.getByRole("dialog").waitFor();
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({ state: "hidden" });
    await button("More").click();
    await p.getByRole("dialog").getByRole("link", { name: "Accounts" }).click();
    await p.waitForURL("**/accounts");
    for (const route of ["accounts", "planning", "analyzer", "copilot"])
      await matrix(route);
    await p
      .locator("textarea")
      .first()
      .fill("How much did I spend this month?");
    await button("Send").click();
    await p.getByRole("log").locator("article").waitFor();
    assert.equal(issues.length, 0);
    console.log(engine, "interactions passed");
  } finally {
    await browser.close();
  }
}
(async () => {
  for (const engine of process.argv.slice(2))
    try {
      await check(engine);
    } catch (e) {
      console.log(engine, e.message.slice(0, 1200));
      process.exitCode = 1;
    }
})();
