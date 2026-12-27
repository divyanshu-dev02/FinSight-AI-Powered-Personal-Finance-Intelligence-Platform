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
    await button("Trends").click();
    await p.locator('.wallet-model[data-step="1"]').waitFor();
    assert.equal(await p.locator("html").getAttribute("data-quality"), "flat");
    await p.getByRole("button", { name: /Auto-fill Demo/ }).click();
    await button("Sign In").click();
    await p.waitForURL("**/dashboard");
    await matrix("dashboard");
    await button("Settings").click();
    const quality = p.getByLabel("Visual quality");
    await quality.selectOption("High quality");
    assert.equal(await p.locator("html").getAttribute("data-quality"), "flat");
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await p.waitForSelector('html[data-quality="high"]');
    await quality.selectOption("Performance");
    await p.reload();
    await p.waitForSelector('html[data-quality="flat"]');
    await button("Settings").click();
    assert.equal(await quality.inputValue(), "Performance");
    await quality.selectOption("Auto");
    await p.keyboard.press("Escape");
    await p.emulateMedia({ reducedMotion: "reduce" });
    await button("Collapse sidebar").click();
    await button("Expand sidebar").click();
    const hint = p.locator(".chart-hint");
    const flow = p.locator(".flow-bars button");
    for (const [width, theme] of [
      [320, "dark"],
      [1440, "light"],
    ]) {
      await p.setViewportSize({ width, height: 820 });
      await p.getByLabel("Color theme").first().selectOption(theme);
      for (const bar of [flow.first(), flow.nth(2), flow.last()]) {
        await bar.evaluate((el) =>
          el.scrollIntoView({ block: "center", inline: "center" }),
        );
        await p.waitForTimeout(80);
        await bar.hover();
        await hint.waitFor();
        const name = await bar.getAttribute("aria-label");
        const amounts = await hint.locator("b").allTextContents();
        assert.equal(amounts.length, 3);
        for (const amount of amounts) assert.ok(name.includes(amount));
        assert.ok(
          await hint.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return (
              rect.left >= 0 &&
              rect.right <= innerWidth &&
              rect.top >= 0 &&
              rect.bottom <= innerHeight &&
              [...el.querySelectorAll("b")].every(
                (value) =>
                  value.offsetHeight <=
                  Math.ceil(parseFloat(getComputedStyle(value).lineHeight)),
              )
            );
          }),
          "Chart tooltip clipped or wrapped",
        );
        await p.keyboard.press("Escape");
        await hint.waitFor({ state: "hidden" });
      }
    }
    // Every display mode must preserve the selected period and its exact amounts.
    const reading = p.locator(".flow-reading");
    const expected = await reading.innerText();
    for (const mode of ["Trends", "Net", "Columns"]) {
      await button(mode).click();
      assert.equal(await reading.innerText(), expected);
      assert.equal(await button(mode).getAttribute("aria-pressed"), "true");
    }
    const monthly = p
      .getByRole("group", { name: "Monthly spending" })
      .locator("button");
    await monthly.last().hover();
    await hint.waitFor();
    await button("Running total").click();
    await p
      .getByRole("group", { name: "Cumulative spending" })
      .locator("button")
      .last()
      .hover();
    await hint.getByText("Running total").waitFor();
    await button("Bars").click();
    await button("Weekly").click();
    const bars = p.locator(".flow-bars button");
    await bars.first().press("ArrowRight");
    assert.equal(await bars.nth(1).getAttribute("aria-pressed"), "true");
    await bars.last().click();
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
    await button("Hide balances").click();
    assert.match(await p.locator(".account-summary").innerText(), /••••/);
    await button("Show balances").click();
    for (const route of ["accounts", "planning", "analyzer", "copilot"])
      await matrix(route);
    await p
      .locator("textarea")
      .first()
      .fill("How much did I spend this month?");
    await button("Send").click();
    await p.getByRole("log").locator("article").waitFor();
    // Review the disposable demo file only. Never allow the browser test to import it.
    await p.route("**/transactions/import/confirm", (route) => {
      issues.push("Unexpected statement import");
      return route.abort();
    });
    await p.goto(origin + "/analyzer");
    await button("Use sample").click();
    await button("Parse & Preview Statement").click();
    await p.locator(".balance-plot[role=group]").waitFor();
    for (const section of ["Transactions", "Review"]) {
      await p.locator("#report-sections").getByRole("button", { name: section, exact: true }).click();
      await p.locator(".statement-rows tbody tr").first().waitFor();
      for (const width of [320, 390, 768, 1440]) {
        await p.setViewportSize({ width, height: 844 });
        assert.ok(
          await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          section + " overflow at " + width,
        );
      }
    }
    await button("Confirm import").click();
    await p.getByRole("dialog").waitFor();
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({ state: "hidden" });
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
