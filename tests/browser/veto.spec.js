import { test, expect } from "@playwright/test";

test("independent captains, race, reconnect, live spectator and BO3 results", async ({
  browser,
  page,
  baseURL,
  request,
}) => {
  await page.goto("/create");
  await page.getByRole("button", { name: "Create lobby", exact: true }).click();
  await page.waitForURL("**/lobby/**");
  await page.getByRole("button", { name: "links", exact: true }).click();
  const links = {};
  for (const label of ["Team A", "Team B", "Spectator", "OBS overlay"])
    links[label] = await page.getByLabel(label, { exact: true }).inputValue();
  const contexts = [];
  async function join(label) {
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const p = await ctx.newPage();
    await p.addInitScript(() => {
      const Native = window.WebSocket;
      window.WebSocket = class extends Native {
        constructor(...args) {
          super(...args);
          window.disconnectMatch = () => this.close(1000);
        }
      };
    });
    await p.goto(links[label]);
    if (label === "OBS overlay")
      await expect(p.locator(".obs-compact .obs-map")).toHaveCount(7);
    else await expect(p.getByText("Connected", { exact: true })).toBeVisible();
    return p;
  }
  try {
    const [a, b, view, duplicate, overlay] = await Promise.all(
      ["Team A", "Team B", "Spectator", "Team A", "OBS overlay"].map(join),
    );
    await a.getByRole("button", { name: "team", exact: true }).click();
    await a.getByLabel("Team name").fill("Aurora");
    await a.getByRole("button", { name: "Save team A" }).click();
    await expect(view.getByText("Aurora", { exact: true })).toBeVisible();
    await a.getByRole("button", { name: "board", exact: true }).click();
    await a.getByRole("button", { name: "Mark ready" }).click();
    await expect(view.getByText("Ready · Online", { exact: true })).toHaveCount(
      1,
    );
    await b.getByRole("button", { name: "Mark ready" }).click();
    await page.getByRole("button", { name: "board", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Start veto" }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "Start veto" }).click();
    await expect(
      a.getByRole("button", { name: "Ancient available" }),
    ).toBeEnabled();
    await expect(
      view.getByRole("button", { name: "Ancient available" }),
    ).toBeDisabled();
    const credential = new URL(links["Team A"]).pathname.split("/").pop();
    const state = (
      await (
        await request.get("/api/state", {
          headers: { Authorization: "Bearer " + credential },
        })
      ).json()
    ).state;
    const body = {
      op: "action",
      action: "BAN",
      version: state.version,
      map: "Ancient",
    };
    const race = await Promise.all(
      [a, duplicate].map((p, i) =>
        p.evaluate(
          async ({ credential, body, i }) =>
            (
              await fetch("/api/command", {
                method: "POST",
                headers: {
                  Authorization: "Bearer " + credential,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  ...body,
                  map: i ? "Mirage" : "Ancient",
                }),
              })
            ).status,
          { credential, body, i },
        ),
      ),
    );
    expect(race.sort()).toEqual([200, 409]);
    await expect(view.locator(".history li")).toHaveCount(1);
    await b.evaluate(() => window.disconnectMatch());
    await expect(b.getByText("Reconnecting", { exact: true })).toBeVisible();
    await expect(b.getByText("Connected", { exact: true })).toBeVisible();
    for (const [i, p] of [b, a, b, a, b].entries()) {
      const button = p.locator("button.map-row:enabled").first();
      await button.click();
      await p
        .getByRole("dialog")
        .getByRole("button", { name: /Confirm (ban|pick)/i })
        .click();
      await expect(view.locator(".history li")).toHaveCount(
        i === 4 ? 7 : i + 2,
      );
    }
    await expect(
      view.getByRole("heading", { name: "Final map order" }),
    ).toBeVisible();
    await expect(overlay.locator(".order")).toHaveCount(3);
    await view.reload();
    await expect(view.locator(".order")).toHaveCount(3);
    const publicId = new URL(links.Spectator).pathname.split("/").pop();
    const result = await (
      await request.get("/api/matches/" + publicId + "/result")
    ).json();
    expect(result.order.at(-1).action).toBe("DECIDER");
    expect(result.status).toBe("COMPLETED");
    expect(
      (
        await request.post("/api/command", {
          data: { op: "reset", version: result.version },
        })
      ).ok(),
    ).toBe(false);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
