import React, { useState } from "react";
import {
  Catalog,
  Settings,
  Identity,
  Team,
  api,
  err,
  defaults,
  presentationDefaults,
} from "./model";

import { MapBanner } from "./maps";

export function Brand() {
  return (
    <a className="brand" href="/" aria-label="Kroužek banování – domů">
      <img className="brand-logo" src="/assets/krouzek-banovani.png" alt="" />
    </a>
  );
}
export function Header() {
  return (
    <header>
      <div className="wrap nav">
        <Brand />
        <nav>
          <a href="/maps">Map pool</a>
          <a href="/guide">How it works</a>
        </nav>
        <a className="btn primary sm" href="/create">
          Create lobby
        </a>
      </div>
    </header>
  );
}
export function Guide() {
  return (
    <section className="wrap section">
      <h1>
        How it works<span>.</span>
      </h1>
      <div className="manual">
        {[
          [
            "Configure the match",
            "Choose a series format, name the teams and select a map pool. Custom rules and side selection are available under advanced settings.",
          ],
          [
            "Invite both captains",
            "Share each team’s private link with its captain. Give viewers the spectator link and add the overlay URL to OBS as a browser source. Keep the administrator link private.",
          ],
          [
            "Run the veto",
            "Both captains mark ready. The administrator starts the veto. Follow the current turn to ban, pick and choose sides. All connected views update together.",
          ],
        ].map(([h, p], i) => (
          <article key={h}>
            <small>0{i + 1}</small>
            <h2>{h}</h2>
            <p>{p}</p>
          </article>
        ))}
      </div>
      <a className="btn primary" href="/create">
        Create lobby
      </a>
    </section>
  );
}
export function CatalogView({
  cat,
  preview = false,
}: {
  cat: Catalog;
  preview?: boolean;
}) {
  const [filter, setFilter] = useState("all");
  const maps = preview || filter === "preset" ? cat.preset : cat.maps;
  return (
    <section className={preview ? "pool-preview" : "wrap section"}>
      <div className="sectionhead">
        <h2>{preview ? "Tournament map pool" : "Map catalog"}</h2>
        {preview ? (
          <a href="/maps">All {cat.maps.length} maps</a>
        ) : (
          <select
            aria-label="Catalog filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">All maps</option>
            <option value="preset">Tournament preset</option>
          </select>
        )}
      </div>
      <div className="map-list">
        {maps.map((name) => (
          <MapBanner key={name} name={name} />
        ))}
      </div>
    </section>
  );
}
export function Home({ cat }: { cat: Catalog }) {
  const [format, setFormat] = useState(3);
  return (
    <div className="wrap section">
      <div className="home-heading">
        <h1>CS2 Map Veto</h1>
        <p>Create a lobby for your captains and run a live map veto.</p>
      </div>
      <div className="workspace">
        <CatalogView cat={cat} preview />
        <aside className="side-column">
          <section>
            <h2>Match setup</h2>
            <fieldset className="format-field">
              <legend>Series format</legend>
              <div className="segments">
                {[1, 3, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={n === format}
                    onClick={() => setFormat(n)}
                  >
                    BO{n}
                  </button>
                ))}
              </div>
            </fieldset>
            <dl className="stats">
              <div>
                <dt>Map pool</dt>
                <dd>{cat.preset.length} maps</dd>
              </div>
              <div>
                <dt>Bans</dt>
                <dd>{cat.preset.length - format}</dd>
              </div>
              <div>
                <dt>Picks</dt>
                <dd>{format - 1} + decider</dd>
              </div>
            </dl>
            <a className="btn primary wide" href={"/create?format=" + format}>
              Create lobby
            </a>
          </section>
          <section>
            <h3>Joining a match?</h3>
            <p>
              Open the team or spectator link shared by your tournament admin.
            </p>
            <a href="/guide">How it works</a>
          </section>
        </aside>
      </div>
    </div>
  );
}
export function TeamFields({
  id,
  value,
  onChange,
}: {
  id: Team;
  value: Identity;
  onChange: (v: Identity) => void;
}) {
  const [error, setError] = useState("");
  return (
    <fieldset>
      <legend>Team {id}</legend>
      <label>
        Team name
        <input
          required
          maxLength={48}
          value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
        />
      </label>
      <label>
        Team logo
        <input
          type="file"
          accept="image/png,image/webp,image/jpeg"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (file.size > 131072) {
              setError("Choose an image under 128 KiB.");
              return;
            }
            setError("");
            const r = new FileReader();
            r.onload = () => onChange({ ...value, logo: String(r.result) });
            r.readAsDataURL(file);
          }}
        />
        <small>Transparent PNG or WebP recommended.</small>
      </label>
      {value.logo && (
        <button type="button" onClick={() => onChange({ ...value, logo: "" })}>
          Remove logo
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
export function Config({
  cat,
  initial,
  onSave,
}: {
  cat: Catalog;
  initial?: Settings;
  onSave?: (s: Settings) => Promise<void>;
}) {
  const [s, set] = useState(() => {
    const config = defaults(cat.preset);
    const format = Number(new URLSearchParams(location.search).get("format"));
    return (
      initial || {
        ...config,
        format: [1, 3, 5].includes(format) ? format : config.format,
      }
    );
  });
  const [a, A] = useState<Identity>({ name: "Team Alpha", logo: "" }),
    [b, B] = useState<Identity>({ name: "Team Bravo", logo: "" });
  const [raw, R] = useState(
      initial?.custom ? JSON.stringify(initial.custom, null, 2) : "",
    ),
    [extra, X] = useState(""),
    [error, E] = useState(""),
    [busy, Busy] = useState(false);
  const put = <K extends keyof Settings>(k: K, v: Settings[K]) =>
    set({ ...s, [k]: v });
  return (
    <form
      className="config panel"
      onSubmit={async (e) => {
        e.preventDefault();
        Busy(true);
        E("");
        try {
          const settings = {
            ...s,
            custom: raw.trim() ? JSON.parse(raw) : null,
          };
          if (onSave) await onSave(settings);
          else
            location.assign(
              (await api("lobbies", { settings, A: a, B: b })).admin + "#links",
            );
        } catch (e) {
          E(err(e));
        } finally {
          Busy(false);
        }
      }}
    >
      <label>
        Lobby title
        <input
          required
          value={s.title}
          maxLength={80}
          onChange={(e) => put("title", e.target.value)}
        />
      </label>
      {!onSave && (
        <div className="two">
          <TeamFields id="A" value={a} onChange={A} />
          <TeamFields id="B" value={b} onChange={B} />
        </div>
      )}
      <div className="two">
        <label>
          Match format
          <select
            value={s.format}
            onChange={(e) => put("format", Number(e.target.value))}
          >
            {[1, 3, 5].map((n) => (
              <option key={n} value={n}>
                Best of {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          First veto actor
          <select
            value={s.first}
            onChange={(e) => put("first", e.target.value as Team)}
          >
            <option value="A">Team A</option>
            <option value="B">Team B</option>
          </select>
        </label>
      </div>
      <fieldset>
        <legend>Map pool · {s.maps.length} selected</legend>
        <div className="pills">
          {[...new Set([...cat.maps, ...s.maps])].map((m) => (
            <label className="chip" key={m}>
              <input
                type="checkbox"
                checked={s.maps.includes(m)}
                onChange={(e) =>
                  put(
                    "maps",
                    e.target.checked
                      ? [...s.maps, m]
                      : s.maps.filter((n) => n !== m),
                  )
                }
              />
              {m}
            </label>
          ))}
        </div>
        <div className="actions">
          <input
            placeholder="Custom map name"
            aria-label="Custom map name"
            maxLength={40}
            value={extra}
            onChange={(e) => X(e.target.value)}
          />
          <button
            type="button"
            onClick={() => {
              if (extra.trim() && !s.maps.includes(extra.trim()))
                put("maps", [...s.maps, extra.trim()]);
              X("");
            }}
          >
            Add map
          </button>
        </div>
      </fieldset>
      <details>
        <summary>Advanced settings</summary>
        <div className="config">
          <label>
            Starting sides
            <select
              value={s.sides}
              onChange={(e) => put("sides", e.target.value)}
            >
              {Object.entries({
                disabled: "Disabled",
                opponent: "Opponent chooses · knife round on decider",
                A: "Team A chooses",
                B: "Team B chooses",
                admin: "Administrator assigns",
                knife: "Knife round on every map",
              }).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <div className="two">
            <label>
              Side selection timing
              <select
                value={s.sideTiming ?? "after_veto"}
                onChange={(e) =>
                  put("sideTiming", e.target.value as Settings["sideTiming"])
                }
              >
                <option value="immediate">After each pick</option>
                <option value="after_veto">After map veto</option>
              </select>
            </label>
            <label>
              BO1 remaining map label
              <select
                value={s.bo1Label ?? "DECIDER"}
                onChange={(e) =>
                  put("bo1Label", e.target.value as Settings["bo1Label"])
                }
              >
                <option value="DECIDER">Decider</option>
                <option value="MATCH MAP">Match map</option>
              </select>
            </label>
          </div>
          <div className="two">
            {(
              Object.keys(
                presentationDefaults,
              ) as (keyof typeof presentationDefaults)[]
            ).map((key) => (
              <label key={key}>
                {
                  {
                    banDurationMs: "Ban",
                    pickDurationMs: "Pick",
                    deciderDurationMs: "Decider",
                    sideResultDurationMs: "Side result",
                    transitionDurationMs: "Transition",
                  }[key]
                }{" "}
                duration (ms)
                <input
                  type="number"
                  min="0"
                  max={key === "transitionDurationMs" ? 2000 : 30000}
                  value={(s.presentation ?? presentationDefaults)[key]}
                  onChange={(e) =>
                    put("presentation", {
                      ...(s.presentation ?? presentationDefaults),
                      [key]: Number(e.target.value),
                    })
                  }
                />
              </label>
            ))}
          </div>
          <div className="two">
            <label>
              Turn timer in seconds (0 disables)
              <input
                type="number"
                min="0"
                max="3600"
                value={s.seconds}
                onChange={(e) => put("seconds", +e.target.value)}
              />
            </label>
            <label>
              On timeout
              <select
                value={s.timeout}
                onChange={(e) => put("timeout", e.target.value)}
              >
                {Object.entries({
                  pause: "Pause match",
                  random: "Random legal action",
                  first: "First available map / T side",
                  intervention: "Request intervention",
                }).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="chip">
            <input
              type="checkbox"
              checked={s.confirm}
              onChange={(e) => put("confirm", e.target.checked)}
            />
            Confirm map actions
          </label>
          <label>
            Custom sequence (JSON)
            <textarea
              rows={5}
              placeholder={
                '[{"team":"A","action":"BAN"}, …, {"action":"DECIDER"}]'
              }
              value={raw}
              onChange={(e) => R(e.target.value)}
            />
          </label>
          <p>
            Leave blank for the seven-map preset. A SIDE_PICK step takes a team
            and a one-based mapPosition.
          </p>
        </div>
      </details>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>
        {onSave ? "Save settings" : "Create lobby"}
      </button>
    </form>
  );
}
