import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";

test("map banners, results, responsive board and broadcast layouts", async ({
  page,
  request,
  baseURL,
}, testInfo) => {
  const output = testInfo.outputPath("screenshots");
  mkdirSync(output, { recursive: true });
  const capture = async (name) => {
    await page.locator(".map-image").evaluateAll(images => Promise.all(images.map(image => image.decode())));
    await expect(page.getByText("Reconnecting", {exact: true})).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath("screenshots", name + ".png"),
      omitBackground: true,
    });
  };
  const created = await request.post("/api/lobbies", {
    data: {
      settings: { title: "Summer Cup · Quarterfinal", format: 3, seconds: 120, sides: "disabled",
        presentation: { banDurationMs: 0, pickDurationMs: 0, deciderDurationMs: 0 } },
      A: { name: "North Harbor" },
      B: { name: "Iron Valley" },
    },
  });
  expect(created.status()).toBe(201);
  const { admin } = await created.json();
  const token = new URL(admin, baseURL).searchParams.get("token");
  const headers = { Authorization: "Bearer " + token };
  const snapshot = async () =>
    (await request.get("/api/state", { headers })).json();
  const { links } = await snapshot();
  async function move(op, extra = {}) {
    const { state } = await snapshot();
    const r = await request.post("/api/command", {
      headers,
      data: { op, version: state.version, ...extra },
    });
    expect(r.status()).toBe(200);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(admin);
  await expect(page.locator(".map-row.AVAILABLE")).toHaveCount(7);
  await expect(page.locator(".connection.on")).toBeVisible();
  await capture("waiting-admin");
  await page.goto(admin);
  await page.getByRole("button", { name: "links", exact: true }).click();
  const overlaySettings = page.locator(".obs-settings");
  await overlaySettings.locator("summary").click();
  await expect(overlaySettings.locator("select").first()).toHaveValue(
    "cinematic",
  );
  await expect(overlaySettings.locator('input[readonly]')).toHaveValue(
    /mode=cinematic&layout=pillars/,
  );
  await move("ready", { team: "A" });
  await move("ready", { team: "B" });
  await move("start");
  for (const [action, map] of [
    ["BAN", "Ancient"],
    ["BAN", "Nuke"],
    ["PICK", "Mirage"],
  ])
    await move("action", { action, map });
  await page.goto(links.B);
  await expect(page.getByText("Your turn — pick a map")).toBeVisible();
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1280, 720],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator(".map-row .map-image")).toHaveCount(7);
    for (const img of await page.locator(".map-row img").all())
      await img.evaluate((i) => i.decode());
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const boxes = await page.locator(".map-row").evaluateAll((rows) =>
      rows.map((e) => {
        const r = e.getBoundingClientRect();
        return {
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          bottom: r.bottom,
        };
      }),
    );
    expect(
      boxes.every(
        (b, i) =>
          b.x === boxes[0].x &&
          b.width === boxes[0].width &&
          (!i || b.y > boxes[i - 1].bottom),
      ),
    ).toBe(true);
    if (width > 390) expect(boxes.at(-1).bottom).toBeLessThanOrEqual(height);
    await capture("team-" + width + "x" + height);
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  for (const layout of ["compact", "full", "pillars", "minimal", "results"]) {
    await page.goto(links.overlay + "?layout=" + layout);
    await expect(page.locator(".obs-" + layout)).toBeVisible();
    await expect(page.locator(".obs-map")).toHaveCount(
      layout === "minimal" || layout === "results" ? 1 : 7,
    );
    const transparent = await page.evaluate(() =>
      [
        document.documentElement,
        document.body,
        document.querySelector("#root"),
        document.querySelector(".obs-stage"),
      ].every(
        (e) => getComputedStyle(e).backgroundColor === "rgba(0, 0, 0, 0)",
      ),
    );
    expect(transparent).toBe(true);
    expect(await page.locator("button,nav,header").count()).toBe(0);
    if (layout === "pillars") {
      await expect(page.locator(".obs-map.BAN")).toHaveCount(2);
      const pillarLayout = await page.locator(".obs-pillars .obs-maps").evaluate((grid) => {
        const bounds = grid.getBoundingClientRect();
        const pillars = [...grid.children].map((item) => item.getBoundingClientRect());
        return {
          grid: bounds,
          pillars,
          grayscale: getComputedStyle(grid.querySelector(".obs-map.BAN .map-image")).filter,
        };
      });
      expect(pillarLayout.grayscale).toContain("grayscale(1)");
      expect(pillarLayout.pillars.every((pillar) =>
        Math.abs(pillar.height - pillarLayout.grid.height) < 1,
      )).toBe(true);
      expect(pillarLayout.grid.height).toBeGreaterThan(900);
      expect(pillarLayout.grid.width).toBeGreaterThan(1900);
    }
    await capture("obs-" + layout);
  }
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(
    links.overlay +
      "?layout=full&banned=false&position=top&history=true&accent=f2ce67&opacity=.6&scale=.8&logos=false&timer=false",
  );
  await expect(page.locator(".obs-map")).toHaveCount(5);
  await expect(page.locator(".obs-history span")).toHaveCount(3);
  await expect(page.locator(".obs-head time")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.reload();
  await expect(page.locator(".obs-map")).toHaveCount(5);
  for (const [action, map] of [
    ["PICK", "Inferno"],
    ["BAN", "Anubis"],
    ["BAN", "Dust2"],
  ])
    await move("action", { action, map });
  await page.goto(links.overlay + "?layout=pillars");
  await expect(page.locator(".obs-series .obs-map")).toHaveCount(3);
  await expect(page.locator(".obs-series .obs-map strong")).toHaveText([
    "Mirage", "Inferno", "Cache",
  ]);
  await expect(page.locator(".cinematic-DECIDER")).toHaveCount(0);
  await page.goto(links.overlay + "?layout=results");
  await expect(page.locator(".obs-map.order")).toHaveCount(3);
  await capture("obs-final-results");
  await page.goto(links.watch);
  await expect(
    page.getByRole("heading", { name: "Final map order" }),
  ).toBeVisible();
  await capture("spectator-final");
});
