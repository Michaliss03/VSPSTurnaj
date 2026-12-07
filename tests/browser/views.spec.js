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

for (const format of [1, 5]) {
  test(`BO${format} presents the last action, decider and ordered OBS results`, async ({
    page,
    request,
    baseURL,
  }) => {
    const created = await request.post("/api/lobbies", {
      data: {
        settings: {
          format,
          sides: "disabled",
          bo1Label: "MATCH MAP",
          presentation: {
            banDurationMs: 1200,
            pickDurationMs: 1200,
            deciderDurationMs: 1700,
          },
        },
      },
    });
    expect(created.status()).toBe(201);
    const { admin } = await created.json();
    const headers = {
      Authorization:
        "Bearer " + new URL(admin, baseURL).searchParams.get("token"),
    };
    const snapshot = async () =>
      (await request.get("/api/state", { headers })).json();
    const move = async (op, extra = {}) => {
      const { state } = await snapshot();
      expect(
        (
          await request.post("/api/command", {
            headers,
            data: { version: state.version, op, ...extra },
          })
        ).status(),
      ).toBe(200);
    };
    await move("ready", { team: "A" });
    await move("ready", { team: "B" });
    await move("start");
    const { links } = await snapshot();
    await page.emulateMedia({
      reducedMotion: format === 1 ? "reduce" : "no-preference",
    });
    await page.goto(links.overlay);
    await expect(page.locator(".obs-map")).toHaveCount(7);
    const maps = ["Ancient", "Anubis", "Dust2", "Inferno", "Mirage", "Nuke"];
    for (const [index, map] of maps.entries()) {
      const action = format === 1 || index < 2 ? "BAN" : "PICK";
      await move("action", { action, map });
      const reveal = page.locator(".obs-action-reveal-" + action.toLowerCase());
      await expect(reveal.locator("h1")).toHaveText(map);
      await expect(reveal).toHaveCSS(
        "animation-name",
        format === 1 ? "none" : "obs-ban-expand",
      );
      if (format === 5 && (index === 0 || index === 2)) {
        const geometry = await reveal.evaluate((element) => {
          const stage = element.closest(".obs-stage");
          const selected = stage
            .querySelector(".obs-action-selected")
            .getBoundingClientRect();
          for (const animation of stage.getAnimations({ subtree: true })) {
            if (animation.animationName?.startsWith("obs-ban-")) {
              const { delay, duration } = animation.effect.getTiming();
              animation.pause();
              animation.currentTime = delay + duration / 2;
            }
          }
          const expanded = element.getBoundingClientRect();
          const left = stage
            .querySelector(".obs-action-away-left")
            ?.getBoundingClientRect();
          const right = stage
            .querySelector(".obs-action-away-right")
            ?.getBoundingClientRect();
          return {
            narrow: selected.width < innerWidth / 2,
            fullscreen:
              expanded.x === 0 &&
              expanded.y === 0 &&
              expanded.width === innerWidth &&
              expanded.height === innerHeight,
            leftOffscreen: !left || left.right <= 0,
            rightOffscreen: !right || right.left >= innerWidth,
          };
        });
        expect(geometry).toEqual({
          narrow: true,
          fullscreen: true,
          leftOffscreen: true,
          rightOffscreen: true,
        });
      }
      await expect
        .poll(async () => (await snapshot()).state.presentation?.type)
        .not.toBe(action);
    }
    const decider = page.locator(".cinematic-DECIDER");
    await expect(decider.locator("h1")).toHaveText("Cache");
    await expect(decider.locator(".cinematic-label")).toHaveText(
      format === 1 ? "MATCH MAP" : "DECIDER",
    );
    await expect(decider.locator(".map-image")).toHaveAttribute(
      "src",
      "/assets/maps/full/cache.webp",
    );
    await expect(decider).toHaveCount(0);
    const order = format === 1 ? ["Cache"] : [...maps.slice(2), "Cache"];
    await expect(page.locator(".obs-series .obs-map strong")).toHaveText(order);
    await page.reload();
    await expect(page.locator(".obs-series .obs-map strong")).toHaveText(order);
    await expect(page.locator(".cinematic")).toHaveCount(0);
  });
}
