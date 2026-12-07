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
    await p.goto(
      links[label] + (label === "OBS overlay" ? "?mode=compact" : ""),
    );
    if (label === "OBS overlay")
      await expect(p.locator(".obs-compact .obs-map")).toHaveCount(7);
    else await expect(p.getByText("Connected", { exact: true })).toBeVisible();
    return p;
  }
  try {
    const [a, b, view, duplicate, compact] = await Promise.all(
      ["Team A", "Team B", "Spectator", "Team A", "OBS overlay"].map(join),
    );
    const overlay = await compact.context().newPage();
    await overlay.goto(links["OBS overlay"] + "?mode=cinematic&layout=compact");
    await expect(overlay.locator(".obs-map")).toHaveCount(7);
    await a.getByRole("button", { name: "team", exact: true }).click();
    await a.getByLabel("Team name").fill("Aurora");
    await a.locator('input[type="file"]').setInputFiles({
      name: "test-logo.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAADwAAAAeCAYAAABwmH1PAAAAY0lEQVR4nO3YsQ2AMAwAwThKRZ016FmIHTICO7AQW4UVIiFA+vzVLvxy51jqmmaS/17gawbTGUxnMJ3BdGV0sF1nf3ORp45tj5G56S5sMJ3BdAbTGUwX/rTgDKYzmM5gOoPpboHuBNOQ+wGZAAAAAElFTkSuQmCC",
        "base64",
      ),
    });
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
      [a, duplicate].map((p) =>
        p.evaluate(
          async ({ credential, body }) =>
            (
              await fetch("/api/command", {
                method: "POST",
                headers: {
                  Authorization: "Bearer " + credential,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  ...body,
                }),
              })
            ).status,
          { credential, body },
        ),
      ),
    );
    expect(race.sort()).toEqual([200, 409]);
    await expect(view.locator(".cinematic-BAN h1")).toHaveText("Ancient");
    await expect(overlay.locator(".cinematic-BAN h1")).toHaveText("Ancient");
    await expect(compact.locator(".cinematic")).toHaveCount(0);
    const during = await (
      await request.get("/api/state", {
        headers: { Authorization: "Bearer " + credential },
      })
    ).json();
    expect(during.state.current).toBeNull();
    expect(
      (
        await request.post("/api/command", {
          headers: {
            Authorization:
              "Bearer " + new URL(links["Team B"]).pathname.split("/").pop(),
          },
          data: { ...body, map: "Dust2", version: during.state.version },
        })
      ).status(),
    ).toBe(409);
    await overlay.reload();
    await expect(overlay.locator(".cinematic-BAN h1")).toHaveText("Ancient");
    await expect(view.locator(".history li")).toHaveCount(1);
    await expect(overlay.locator(".cinematic")).toHaveCount(0);
    await b.evaluate(() => window.disconnectMatch());
    await expect(b.getByText("Reconnecting", { exact: true })).toBeVisible();
    await expect(b.getByText("Connected", { exact: true })).toBeVisible();
    async function mapAction(captain, name, action) {
      await captain
        .getByRole("button", { name: name + " available" })
        .click({ timeout: 8000 });
      await captain
        .getByRole("dialog")
        .getByRole("button", { name: "Confirm " + action })
        .click();
      await expect(
        overlay.locator(".cinematic-" + action.toUpperCase() + " h1"),
      ).toHaveText(name);
    }
    const startingSides = async (captain, other, name, side, expected) => {
      const waiting = overlay.locator(".cinematic-SIDE_SELECTION");
      await expect(waiting.locator("h1")).toHaveText(name, { timeout: 7000 });
      await expect(waiting.getByRole("button")).toHaveCount(0);
      const panel = (page) =>
        page.getByRole("region", { name: "Choose starting side · " + name });
      const sides = panel(captain);
      await expect(sides.getByText("Your turn to choose")).toBeVisible();
      const names = await sides.locator(".cinematic-acting h2").textContent();
      await expect(panel(other).locator(".cinematic-acting h2")).toHaveText(
        names,
      );
      await expect(panel(other).getByRole("button")).toHaveCount(0);
      await expect(panel(view).getByRole("button")).toHaveCount(0);
      const publicId = new URL(links.Spectator).pathname.split("/").pop();
      const { state: pending } = await (
        await request.get("/api/state?public=" + publicId)
      ).json();
      const data = {
        op: "action",
        version: pending.version,
        action: "SIDE_PICK",
        side,
        map: name,
      };
      const wrongToken = new URL(other.url()).pathname.split("/").pop();
      expect(
        (
          await request.post("/api/command", {
            headers: { Authorization: "Bearer " + wrongToken },
            data,
          })
        ).status(),
      ).toBe(403);
      expect((await request.post("/api/command", { data })).ok()).toBe(false);
      await captain.evaluate(() => window.disconnectMatch());
      await captain.reload();
      await expect(sides).toBeVisible();
      const logo = sides.locator("img.team-mark");
      await expect(logo).toHaveCSS("object-fit", "contain");
      await expect(logo).toHaveJSProperty("naturalWidth", 60);
      await expect(logo).toHaveJSProperty("naturalHeight", 30);
      for (const [width, height] of [
        [1920, 1080],
        [1280, 720],
        [390, 844],
      ]) {
        await captain.setViewportSize({ width, height });
        await expect(sides.locator(".map-image")).toHaveJSProperty(
          "naturalWidth",
          1920,
        );
        const bounds = await sides.boundingBox();
        expect(bounds).toEqual({ x: 0, y: 0, width, height });
      }
      await sides
        .getByRole("button", {
          name: side === "CT" ? /Counter-Terrorists/ : /^T Terrorists$/,
        })
        .click();
      await captain.getByRole("button", { name: "Confirm side pick" }).click();
      const result = overlay.locator(".cinematic-SIDE_RESULT");
      await expect(
        result.locator(".cinematic-team .faction strong"),
      ).toHaveText(expected);
      const teamResult = captain.getByRole("region", {
        name: "Starting sides confirmed · " + name,
      });
      await expect(teamResult.locator(".cinematic-acting h2")).toHaveText(
        names,
      );
      await expect(teamResult.locator(".faction strong")).toHaveText(expected);
      const confirmed = view.getByRole("status", {
        name: "Starting sides confirmed · " + name,
      });
      await expect(confirmed.getByRole("listitem").first()).toContainText(
        names,
      );
      await expect(confirmed.getByRole("listitem").first()).toContainText(
        "Chose",
      );
      await expect(confirmed.locator(".faction strong")).toHaveText(
        side === "CT" ? ["CT", "T"] : ["T", "CT"],
      );
      const saved = view
        .locator(".order")
        .filter({ has: view.getByText(name, { exact: true }) });
      await expect(saved.locator(".faction strong")).toHaveText(
        side === "CT" ? ["CT", "T"] : ["T", "CT"],
      );
      expect(
        (
          await request.post("/api/command", {
            headers: {
              Authorization:
                "Bearer " + new URL(captain.url()).pathname.split("/").pop(),
            },
            data,
          })
        ).status(),
      ).toBe(409);
    };
    await mapAction(b, "Dust2", "ban");
    await mapAction(a, "Anubis", "pick");
    await startingSides(b, a, "Anubis", "CT", ["T", "CT"]);
    await mapAction(b, "Inferno", "pick");
    await startingSides(a, b, "Inferno", "T", ["T", "CT"]);
    await mapAction(a, "Mirage", "ban");
    await mapAction(b, "Cache", "ban");
    await expect(overlay.locator(".cinematic-DECIDER h1")).toHaveText("Nuke", {
      timeout: 7000,
    });
    await expect(
      overlay.locator(".cinematic-DECIDER .cinematic-team"),
    ).toHaveCount(0);
    await expect(overlay.locator(".obs-map.order strong")).toHaveText(
      ["Anubis", "Inferno", "Nuke"],
      { timeout: 9000 },
    );
    await expect(overlay.locator(".cinematic-DECIDER")).toHaveCount(0, {
      timeout: 9000,
    });
    await expect(
      overlay.getByText("Record knife-round winner", { exact: true }),
    ).toBeVisible();
    await overlay.reload();
    await expect(overlay.locator(".cinematic")).toHaveCount(0);
    await expect(
      overlay.getByText("Knife round", { exact: true }),
    ).toBeVisible();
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
    expect(result.current.action).toBe("KNIFE_RESULT");
    expect(
      result.order.map(({ map, chooser, side }) => [map, chooser, side]),
    ).toEqual([
      ["Anubis", "B", "CT"],
      ["Inferno", "A", "T"],
      ["Nuke", null, null],
    ]);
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
