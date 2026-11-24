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
    await page.goto(links.overlay + "?layout=pillars");
    await expect(page.getByText("Reconnecting", { exact: true })).toHaveCount(
      0,
    );
    await expect(page.locator(".obs-map")).toHaveCount(7);
    await move("action", { action: actions[5], map: maps[5] });
    const animated = page.locator(
      ".obs-animate-" + actions[5].toLowerCase() + " .map-image",
    );
    await expect(animated).toHaveCount(1);
    await expect(animated).toHaveCSS(
      "animation-name",
      actions[5] === "BAN" ? "obs-ban-image" : "none",
    );
    await expect(page.locator(".obs-decider-caption h1")).toHaveText("Cache");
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
