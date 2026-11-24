import { test, expect } from "@playwright/test";

test("mobile homepage, artwork and creation form fit the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "CS2 Map Veto" }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(".map-row img")
        .evaluateAll(
          (imgs) => imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
        ),
    )
    .toBe(7);
  const fits = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  expect(await fits()).toBe(true);
  await page.getByRole("link", { name: "Create lobby" }).last().click();
  await expect(
    page.getByRole("heading", { name: "Create lobby" }),
  ).toBeVisible();
  expect(await fits()).toBe(true);
});

test("live bans expand, show their name, and return the pillars in sequence", async ({
  page,
  request,
  baseURL,
}) => {
  const creation = await request.post("/api/lobbies", {
    data: { settings: { format: 3 } },
  });
  expect(creation.status()).toBe(201);
  const { admin } = await creation.json();
  const token = new URL(admin, baseURL).searchParams.get("token");
  const headers = { Authorization: "Bearer " + token };
  const snapshot = async () =>
    (await request.get("/api/state", { headers })).json();
  const { links } = await snapshot();
  async function move(op, extra = {}) {
    const { state } = await snapshot();
    const response = await request.post("/api/command", {
      headers,
      data: { op, version: state.version, ...extra },
    });
    expect(response.status()).toBe(200);
  }
  await move("ready", { team: "A" });
  await move("ready", { team: "B" });
  await move("start");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(links.overlay + "?layout=pillars");
  await expect(page.getByText("Reconnecting", { exact: true })).toHaveCount(0);
  const original = await page.locator(".obs-map").evaluateAll((maps) =>
    maps.map((map) => {
      const { x, y, width, height } = map.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
  await move("action", { action: "BAN", map: "Inferno" });
  await expect(page.locator(".obs-action-caption h1")).toHaveText("Inferno");
  await expect(page.locator(".obs-action-caption span")).toHaveText("BAN");
  await expect(page.locator(".obs-action-reveal")).toHaveCSS(
    "animation-name",
    "obs-ban-expand",
  );
  const atTime = (time) =>
    page.evaluate((time) => {
      for (const animation of document
        .querySelector(".obs-stage")
        .getAnimations({ subtree: true })) {
        animation.pause();
        animation.currentTime = time;
      }
      const rect = (element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      };
      return {
        reveal: rect(document.querySelector(".obs-action-reveal")),
        left: rect(document.querySelector(".obs-action-away-left")),
        right: rect(document.querySelector(".obs-action-away-right")),
        caption: getComputedStyle(document.querySelector(".obs-action-caption"))
          .opacity,
        filter: getComputedStyle(
          document.querySelector(".obs-action-reveal .map-image"),
        ).filter,
      };
    }, time);
  const expanded = await atTime(3400);
  expect(expanded.reveal).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  expect(expanded.left.x + expanded.left.width).toBeLessThan(0);
  expect(expanded.right.x).toBeGreaterThanOrEqual(1920);
  expect(Number(expanded.caption)).toBe(1);
  expect(expanded.filter).toContain("grayscale(1)");
  const returning = await atTime(5190);
  expect(Math.abs(returning.reveal.x - original[3].x)).toBeLessThan(2);
  expect(Math.abs(returning.reveal.width - original[3].width)).toBeLessThan(2);
  expect(Math.abs(returning.left.x - original[0].x)).toBeLessThan(2);
  expect(Math.abs(returning.right.x - original[4].x)).toBeLessThan(2);
  await page.waitForTimeout(1400);
  await move("action", { action: "BAN", map: "Ancient" });
  await expect(page.locator(".obs-map.AVAILABLE").first()).toContainText(
    "Ancient",
  );
  await expect(page.locator(".obs-action-caption h1")).toHaveText("Ancient", {
    timeout: 5000,
  });
  await expect(page.locator(".obs-action-reveal")).toHaveCount(0, {
    timeout: 7000,
  });
  await expect(page.locator(".obs-map")).toHaveCount(7);
  await expect(page.locator(".obs-map.BAN")).toHaveCount(2);
  await expect(page.locator(".obs-map.BAN .map-image").first()).toHaveCSS(
    "filter",
    "grayscale(1) brightness(0.38)",
  );
});

for (const format of [1, 3, 5]) {
  test(`pillar overlay presents BO${format} veto and final maps`, async ({
    page,
    request,
    baseURL,
  }) => {
    const creation = await request.post("/api/lobbies", {
      data: {
        settings: { format },
        A: { name: "Alpha" },
        B: { name: "Bravo" },
      },
    });
    expect(creation.status()).toBe(201);
    const { admin } = await creation.json();
    const token = new URL(admin, baseURL).searchParams.get("token");
    const headers = { Authorization: "Bearer " + token };
    const snapshot = async () =>
      (await request.get("/api/state", { headers })).json();
    const { links } = await snapshot();
    async function move(op, extra = {}) {
      const { state } = await snapshot();
      const response = await request.post("/api/command", {
        headers,
        data: { op, version: state.version, ...extra },
      });
      expect(response.status()).toBe(200);
    }
    await move("ready", { team: "A" });
    await move("ready", { team: "B" });
    await move("start");
    const maps = ["Ancient", "Anubis", "Dust2", "Inferno", "Mirage", "Nuke"];
    const actions =
      format === 1
        ? ["BAN", "BAN", "BAN", "BAN", "BAN", "BAN"]
        : format === 3
          ? ["BAN", "BAN", "PICK", "PICK", "BAN", "BAN"]
          : ["BAN", "BAN", "PICK", "PICK", "PICK", "PICK"];
    for (let i = 0; i < 5; i++)
      await move("action", { action: actions[i], map: maps[i] });

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(links.overlay + "?layout=pillars");
    await expect(page.getByText("Reconnecting", { exact: true })).toHaveCount(
      0,
    );
    await expect(page.locator(".obs-map")).toHaveCount(7);
    await move("action", { action: actions[5], map: maps[5] });
    const reveal = page.locator(
      actions[5] === "BAN"
        ? ".obs-action-reveal-ban"
        : ".obs-action-reveal-pick",
    );
    await expect(reveal).toHaveCount(1);
    await expect(reveal).toHaveCSS("animation-name", "obs-ban-expand");
    await expect(reveal.locator(".obs-action-caption span")).toHaveText(
      actions[5],
    );
    await expect(page.locator(".obs-decider-caption h1")).toHaveText("Cache", {
      timeout: 8000,
    });
    await expect(
      page.locator(".obs-decider-reveal .map-image"),
    ).toHaveAttribute("src", "/assets/maps/cache.webp");
    if (format === 1) {
      await expect(page.locator(".obs-decider-reveal")).toBeVisible();
    } else {
      await expect(page.locator(".obs-decider-reveal")).toHaveCount(0, {
        timeout: 8000,
      });
      const picks =
        format === 3
          ? ["Dust2", "Inferno", "Cache"]
          : ["Dust2", "Inferno", "Mirage", "Nuke", "Cache"];
      await expect(page.locator(".obs-series .obs-map strong")).toHaveText(
        picks,
      );
      await expect(page.locator(".obs-series .obs-map").first()).toContainText(
        "Picked by Alpha",
      );
      await expect(page.locator(".obs-series .obs-map").nth(1)).toContainText(
        "Picked by Bravo",
      );
      await expect(page.locator(".obs-series .obs-map").last()).toContainText(
        "decider",
      );
      await page.reload();
      await expect(page.locator(".obs-series .obs-map")).toHaveCount(format);
      await expect(page.locator(".obs-decider-reveal")).toHaveCount(0);
    }
  });
}

test("active team link revocation and automatic timer pause reach live clients", async ({
  request,
  browser,
  baseURL,
}) => {
  const creation = await request.post("/api/lobbies", {
    data: { settings: { seconds: 2 } },
  });
  expect(creation.status()).toBe(201);
  const { admin } = await creation.json();
  const token = new URL(admin, baseURL).searchParams.get("token");
  const headers = { Authorization: "Bearer " + token };
  const adminState = async () =>
    (await request.get("/api/state", { headers })).json();
  async function change(op, extra = {}, key = token) {
    const s = await adminState();
    const response = await request.post("/api/command", {
      headers: { Authorization: "Bearer " + key },
      data: { op, version: s.state.version, ...extra },
    });
    expect(response.ok()).toBe(true);
  }
  const { links } = await adminState();
  const captain = await browser.newPage(),
    watch = await browser.newPage();
  try {
    await captain.goto(new URL(links.A, baseURL).href);
    await watch.goto(new URL(links.watch, baseURL).href);
    await expect(captain.getByText("Connected", { exact: true })).toBeVisible();
    await expect(watch.getByText("Connected", { exact: true })).toBeVisible();
    await change("rotate", { team: "A" });
    await expect(
      captain.getByRole("heading", { name: "Invalid or revoked capability." }),
    ).toBeVisible();
    const fresh = await adminState();
    expect(fresh.links.A).not.toBe(links.A);
    expect(fresh.links.B).toBe(links.B);
    await change("ready", {}, fresh.links.A.split("/").pop());
    await change("ready", {}, links.B.split("/").pop());
    await change("start");
    await expect(watch.getByText("Turn timer expired.")).toBeVisible();
    const state = await adminState();
    expect(state.state.status).toBe("PAUSED");
    const spectator = await (
      await request.get("/api/state?public=" + state.state.publicId)
    ).json();
    expect(spectator.links).toBeUndefined();
    for (const key of [
      token,
      links.A.split("/").pop(),
      links.B.split("/").pop(),
    ])
      expect(JSON.stringify(spectator)).not.toContain(key);
  } finally {
    await captain.close();
    await watch.close();
  }
});
