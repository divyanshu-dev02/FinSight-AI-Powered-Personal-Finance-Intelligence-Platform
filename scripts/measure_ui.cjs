// Local production preview with disposable, synthetic demo sessions only.
// NODE_PATH must include Playwright. Use a fresh output folder for each run.
const fs = require("node:fs");
const output = process.argv[2];
if (!output) throw Error("Pass a new directory for screenshots");
fs.mkdirSync(output);
const { chromium } = require("playwright"),
  base = "http://127.0.0.1:15173";
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({
      viewport: { width: 1440, height: 930 },
      colorScheme: "light",
    });
    p.setDefaultTimeout(6000);
    await p.route("**/*", (route) =>
      [base, "http://127.0.0.1:18088"].includes(
        new URL(route.request().url()).origin,
      )
        ? route.continue()
        : route.abort(),
    );
    const c = await p.context().newCDPSession(p);
    await c.send("Performance.enable");
    await p.addInitScript(() => {
      window.stats = { cls: 0, lcp: 0, interaction: 0 };
      for (const type of ["largest-contentful-paint", "layout-shift", "event"])
        new PerformanceObserver((list) =>
          list.getEntries().forEach((e) => {
            if (type === "layout-shift" && !e.hadRecentInput)
              stats.cls += e.value;
            if (type === "largest-contentful-paint") stats.lcp = e.startTime;
            if (e.interactionId)
              stats.interaction = Math.max(stats.interaction, e.duration);
          }),
        ).observe({ type, buffered: true, durationThreshold: 16 });
    });
    let req = 0;
    p.on("request", () => req++);
    p.on("pageerror", (e) => console.log(e.message));
    const snap = async (name) => {
      await p.waitForTimeout(450);
      await p.screenshot({ path: output + "/" + name + ".png" });
    };
    await p.goto(base + "/login");
    await snap("login");
    console.log("login", req, await p.evaluate(() => stats));
    await p.getByRole("button", { name: /Auto-fill Demo/ }).click();
    await p.getByRole("button", { name: "Sign In", exact: true }).click();
    await p.waitForURL("**/dashboard");
    const t = Date.now();
    await p.locator(".flow-bars button").first().waitFor();
    console.log("bars ready", Date.now() - t);
    await snap("dashboard");
    await p.setViewportSize({ width: 390, height: 844 });
    await snap("phone");
    await p.setViewportSize({ width: 1440, height: 930 });
    await p
      .locator(".theme-select select:visible")
      .first()
      .selectOption("dark");
    await snap("dark");
    const met = async () => {
      await c.send("HeapProfiler.collectGarbage");
      return Object.fromEntries(
        (await c.send("Performance.getMetrics")).metrics
          .filter((m) =>
            ["TaskDuration", "JSHeapUsedSize", "Nodes"].includes(m.name),
          )
          .map((m) => [m.name, m.value]),
      );
    };
    console.log("before", await met());
    await p.evaluate(() => {
      window.framesSeen = [];
      function record(t) {
        framesSeen.push(t);
        if (t - framesSeen[0] < 1500) requestAnimationFrame(record);
      }
      requestAnimationFrame(record);
    });
    for (let i = 0; i < 20; i++)
      await p
        .locator(".flow-bars button")
        .nth(i % 5)
        .click();
    await p.waitForTimeout(1600);
    console.log(
      "after",
      await met(),
      req,
      await p.evaluate(() => [
        stats,
        (1000 * (framesSeen.length - 1)) / (framesSeen.at(-1) - framesSeen[0]),
      ]),
    );
  } finally {
    await b.close();
  }
})();
