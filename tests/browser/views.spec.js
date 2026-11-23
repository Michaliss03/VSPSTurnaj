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
