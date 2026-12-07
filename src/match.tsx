import React, { useEffect, useState } from "react";
import { Config, Header, TeamFields } from "./ui";
import {
  api,
  Catalog,
  Command,
  Identity,
  Match,
  Pick,
  Side,
  oppositeSide,
  Team,
  route,
  token,
  words,
  err,
} from "./model";
import { OverlaySettings } from "./overlay-settings";
import { Broadcast } from "./overlay";
import { MapBanner, MapImage, decision } from "./maps";
import { useMatch } from "./live";
import { Cinematic, Faction, TeamLogo } from "./presentation";

const sideNames: Record<Side, string> = {
  CT: "Counter-Terrorists",
  T: "Terrorists",
};

function SideAssignments({ match, pick }: { match: Match; pick: Pick }) {
  const { chooser, side } = pick;
  if (!chooser || !side) return null;
  const opponent = chooser === "A" ? "B" : "A";
  return (
    <ul className="side-assignments" aria-label="Starting sides">
      {([chooser, opponent] as const).map((id) => {
        const faction = id === chooser ? side : oppositeSide(side);
        return (
          <li key={id}>
            <span>
              <strong>{match.teams[id].name}</strong>
              <small>
                {id === chooser && pick.method !== "admin"
                  ? "Chose"
                  : "Starts as"}
              </small>
            </span>
            <Faction side={faction} />
          </li>
        );
      })}
    </ul>
  );
}

function Result({ s }: { s: Match }) {
  return (
    <div className="orders">
      {s.order.map((p, i) => (
        <div className="order" key={p.map}>
          <small>MAP {i + 1}</small>
          <strong>{p.map}</strong>
          <span>
            {p.team ? "Picked by " + s.teams[p.team].name : "Decider"}
          </span>
          {p.side && p.chooser ? (
            <SideAssignments match={s} pick={p} />
          ) : (
            s.settings.sides !== "disabled" && (
              <b>
                {!p.knifeWinner &&
                (s.settings.sides === "knife" ||
                  (p.action === "DECIDER" && s.settings.sides === "opponent"))
                  ? "Knife round determines starting sides"
                  : "Side pending"}
              </b>
            )
          )}
        </div>
      ))}
    </div>
  );
}
function TeamEdit({
  who,
  s,
  submit,
}: {
  who: Team;
  s: Match;
  submit: (c: Command) => void;
}) {
  const [val, V] = useState<Identity>({
    name: s.teams[who].name,
    logo: s.teams[who].logo,
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit({ op: "setup", team: who, identity: val });
      }}
    >
      <TeamFields id={who} value={val} onChange={V} />
      <button>Save team {who}</button>
    </form>
  );
}
export function Board({ cat }: { cat: Catalog }) {
  const { snap, online, error, setError, pending, submit, offset } = useMatch();
  const [now, N] = useState(Date.now()),
    [confirm, C] = useState<{ c: Command; v: number } | null>(null),
    [tab, T] = useState(
      route === "lobby" && location.hash === "#links" ? "links" : "board",
    ),
    [audit, A] = useState<unknown[]>([]),
    [msg, M] = useState(""),
    [assigned, D] = useState<Team>("A");
  useEffect(() => {
    const t = setInterval(() => N(Date.now()), 300);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (tab === "history" && snap?.role === "admin")
      api("audit", undefined, token)
        .then(A)
        .catch((e) => setError(err(e)));
  }, [tab, snap?.state.version]);
  useEffect(() => {
    if (confirm && snap?.state.version !== confirm.v) C(null);
  }, [snap?.state.version, confirm]);
  const overlay = route === "overlay";
  if (!snap)
    return (
      <>
        {!overlay && <Header />}
        <main className="wrap section">
          <h2>{error || "Connecting to match…"}</h2>
        </main>
      </>
    );
  const s = snap.state,
    role = snap.role,
    admin = role === "admin",
    team = role === "A" || role === "B",
    open = ["READY", "WAITING_FOR_TEAMS"].includes(s.status),
    cur = s.current;
  const teamName = (r?: string | null) =>
    r === "A" || r === "B" ? s.teams[r].name : "Administrator";
  const action = cur ? words(cur.action) : "",
    canAct =
      online &&
      !pending &&
      s.status === "IN_PROGRESS" &&
      !!cur &&
      (role === cur.team || (admin && cur.action !== "SIDE_PICK")),
    sideMap = cur?.mapPosition ? s.order[cur.mapPosition - 1]?.map : "";
  const clock = s.deadline
    ? Math.max(0, Math.ceil(s.deadline - (now + offset.current) / 1000))
    : null;
  async function copy(v: string) {
    try {
      await navigator.clipboard.writeText(v);
      M("Copied to clipboard.");
    } catch {
      M("Clipboard unavailable. Select the link and copy it manually.");
    }
  }
  const send = (c: Command, ask = false) =>
    ask ? C({ c, v: s.version }) : submit(c);
  const banner =
    s.status === "IN_PROGRESS" && cur
      ? action === "knife result"
        ? "Record knife-round winner"
        : teamName(cur.team) +
          " · " +
          (action === "side pick"
            ? "choose starting side"
            : "choose a map to " + action)
      : words(s.status);
  const task =
    cur?.action === "SIDE_PICK"
      ? "choose a starting side"
      : cur?.action === "KNIFE_RESULT"
        ? "record the knife-round winner"
        : action + " a map";
  const instruction =
    team && s.status === "IN_PROGRESS" && cur
      ? role === cur.team
        ? "Your turn — " + task
        : "Waiting for " + teamName(cur.team) + " to " + task
      : banner;
  const serverNow = (now + offset.current) / 1000;
  const event =
    s.status === "IN_PROGRESS" &&
    s.presentation &&
    (s.presentation.expiresAt === null || s.presentation.expiresAt > serverNow)
      ? s.presentation
      : null;
  if (overlay)
    return (
      <Broadcast
        match={s}
        event={event}
        now={serverNow}
        turn={banner}
        clock={clock}
        online={online}
      />
    );
  const choosing = canAct && cur?.action === "SIDE_PICK";
  const sidePending = cur?.action === "SIDE_PICK" && s.status === "IN_PROGRESS";
  const sideResult =
    event?.type === "SIDE_RESULT"
      ? s.order.find((pick) => pick.map === event.map)
      : undefined;
  const fullscreen =
    event?.type === "SIDE_SELECTION" || event?.type === "SIDE_RESULT"
      ? null
      : event;
  const sidePick = s.order.find((pick) => pick.map === sideMap);
  const choose = (side: Side) =>
    send(
      {
        op: "action",
        action: "SIDE_PICK",
        map: sideMap,
        side,
        ...(cur?.team === "admin" ? { team: assigned } : {}),
      },
      s.settings.confirm,
    );
  const teamSideFullscreen = team && (sidePending || !!sideResult);
  const sideButtons = (className: string) => (
    <div className={className}>
      {(["CT", "T"] as Side[]).map((side) => (
        <button
          key={side}
          type="button"
          disabled={!choosing}
          onClick={() => choose(side)}
        >
          <Faction side={side} />
          <span>{sideNames[side]}</span>
        </button>
      ))}
    </div>
  );
  const teamHeader = (
    <div className="versus">
      {(["A", "B"] as Team[]).map((t, i) => (
        <React.Fragment key={t}>
          {i === 1 && <small>VS</small>}
          <div className={"squad " + (cur?.team === t ? "acting" : "")}>
            <TeamLogo team={s.teams[t]} className="logo" />
            <div>
              <small>TEAM {t}</small>
              <strong>{s.teams[t].name}</strong>
              {!overlay && (
                <span className={s.teams[t].ready ? "ready" : ""}>
                  {s.teams[t].ready ? "Ready" : "Awaiting ready"} ·{" "}
                  {snap.online?.[t] ? "Online" : "Offline"}
                </span>
              )}
            </div>
          </div>
        </React.Fragment>
      ))}
    </div>
  );
  return (
    <>
      <div inert={!!fullscreen || teamSideFullscreen || !!confirm}>
        <Header />
      </div>
      <main
        className="wrap match-page"
        inert={!!fullscreen || teamSideFullscreen || !!confirm}
      >
        <div className="match-title">
          <div className="match-identity">
            <h1>{s.settings.title}</h1>
            <span className="format-tag">BO{s.settings.format}</span>
            <span className="role-tag">
              {admin ? "Administrator" : team ? "Team " + role : "Spectator"}
            </span>
          </div>
          <span className={"connection " + (online ? "on" : "")}>
            {online ? "Connected" : "Reconnecting"}
          </span>
        </div>
        {teamHeader}
        {sidePending && !teamSideFullscreen ? (
          <section className="side-turn" aria-labelledby="side-turn-title">
            <div className="side-turn-heading">
              <div>
                <h2 id="side-turn-title">Choose starting side · {sideMap}</h2>
                {sidePick?.team && (
                  <small>Map picked by {teamName(sidePick.team)}</small>
                )}
              </div>
              {clock !== null && (
                <time aria-label="Turn time remaining">{clock}s</time>
              )}
            </div>
            <div className="side-turn-body">
              <div className="side-chooser">
                {(cur.team === "A" || cur.team === "B") && (
                  <TeamLogo team={s.teams[cur.team]} className="logo" />
                )}
                <div>
                  <strong>{teamName(cur.team)}</strong>
                  <small>
                    {role === cur.team
                      ? "Your turn to choose"
                      : "Choosing the starting side"}
                  </small>
                </div>
              </div>
              {role === cur.team && (
                <div className="side-controls">
                  {cur.team === "admin" && (
                    <label>
                      Assign side to
                      <select
                        value={assigned}
                        onChange={(e) => D(e.target.value as Team)}
                      >
                        <option value="A">{teamName("A")}</option>
                        <option value="B">{teamName("B")}</option>
                      </select>
                    </label>
                  )}
                  {sideButtons("side-options")}
                </div>
              )}
            </div>
          </section>
        ) : (
          <div className="turn" aria-live="polite" key={banner}>
            <strong>{instruction}</strong>
            {sideMap && <span>{sideMap}</span>}
            {clock !== null && (
              <b className={clock <= 10 ? "urgent" : ""}>{clock}s</b>
            )}
            {s.pauseReason && <span>{s.pauseReason}</span>}
          </div>
        )}
        {sideResult && !teamSideFullscreen && (
          <section
            className="side-turn side-confirmed"
            role="status"
            aria-label={"Starting sides confirmed · " + sideResult.map}
          >
            <div className="side-turn-heading">
              <h2>Starting sides confirmed · {sideResult.map}</h2>
            </div>
            <SideAssignments match={s} pick={sideResult} />
          </section>
        )}
        {error && <p role="alert">{error}</p>}
        {msg && <p role="status">{msg}</p>}
        {(admin || (team && open) || tab === "team") && (
          <div className="tabbar">
            {[
              "board",
              ...(admin
                ? ["links", "settings", "history"]
                : team && open
                  ? ["team"]
                  : []),
            ].map((t) => (
              <button
                key={t}
                className={tab === t ? "active" : ""}
                onClick={() => {
                  T(t);
                  M("");
                }}
              >
                {t}
              </button>
            ))}
          </div>
        )}
        {tab === "board" && (
          <>
            <div className="workspace">
              <section className="pool-board">
                <div className="sectionhead">
                  <h2>Map pool</h2>
                  <span>
                    {
                      s.settings.maps.filter(
                        (m) => decision(s, m).kind === "AVAILABLE",
                      ).length
                    }{" "}
                    of {s.settings.maps.length} available
                  </span>
                </div>
                <div className="map-list">
                  {s.settings.maps.map((name) => {
                    const state = decision(s, name);
                    const selectable =
                      canAct &&
                      state.kind === "AVAILABLE" &&
                      ["BAN", "PICK"].includes(cur?.action || "");
                    return (
                      <MapBanner
                        key={name}
                        name={name}
                        state={state}
                        action={cur?.action}
                        onSelect={
                          selectable
                            ? () =>
                                send(
                                  {
                                    op: "action",
                                    action: cur!.action,
                                    map: name,
                                  },
                                  s.settings.confirm,
                                )
                            : undefined
                        }
                      />
                    );
                  })}
                </div>
              </section>
              <aside className="side-column">
                {" "}
                {!overlay && canAct && cur?.action === "KNIFE_RESULT" && (
                  <div className="actions panel">
                    {(["A", "B"] as Team[]).map((t) => (
                      <button
                        key={t}
                        onClick={() => send({ op: "knife", team: t }, true)}
                      >
                        {teamName(t)} won knife round
                      </button>
                    ))}
                  </div>
                )}
                {!overlay && (
                  <div className="actions controls">
                    {team && open && (
                      <button
                        className="primary"
                        disabled={
                          !online || pending || s.teams[role as Team].ready
                        }
                        onClick={() => submit({ op: "ready" })}
                      >
                        {s.teams[role as Team].ready
                          ? "Team ready"
                          : "Mark ready"}
                      </button>
                    )}
                    {admin && (
                      <>
                        {open && (
                          <button
                            className="primary"
                            disabled={
                              s.status !== "READY" || !online || pending
                            }
                            onClick={() => submit({ op: "start" })}
                          >
                            Start veto
                          </button>
                        )}
                        {s.status === "IN_PROGRESS" && (
                          <button onClick={() => submit({ op: "pause" })}>
                            Pause
                          </button>
                        )}
                        {s.status === "PAUSED" && (
                          <button onClick={() => submit({ op: "resume" })}>
                            Resume
                          </button>
                        )}
                        {!open && (
                          <button onClick={() => send({ op: "reset" }, true)}>
                            Reset veto
                          </button>
                        )}
                        {!["CANCELLED", "COMPLETED"].includes(s.status) && (
                          <button onClick={() => send({ op: "cancel" }, true)}>
                            Cancel match
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
                {!overlay &&
                  s.status === "IN_PROGRESS" &&
                  s.sequence[s.cursor + 1] && (
                    <p className="nextturn">
                      Up next ·{" "}
                      {s.sequence[s.cursor + 1].team
                        ? teamName(s.sequence[s.cursor + 1].team) +
                          " · " +
                          words(s.sequence[s.cursor + 1].action)
                        : "Automatic decider"}
                    </p>
                  )}
                {s.order.length > 0 && (
                  <section>
                    <h2>{s.vetoComplete ? "Final map order" : "Map order"}</h2>
                    <Result s={s} />
                  </section>
                )}
                {!overlay && (
                  <>
                    <section>
                      <h2>Veto history</h2>
                      {s.history.length === 0 ? (
                        <p>Waiting for the first map action.</p>
                      ) : (
                        <ol className="history">
                          {s.history.map((h) => (
                            <li key={h.step}>
                              <small>
                                {h.step.toString().padStart(2, "0")}
                              </small>
                              <b>{h.map}</b>
                              <span>
                                {h.action} {h.side} ·{" "}
                                {h.team ? teamName(h.team) : "Decider"}
                                {h.automatic ? " · automatic" : ""}
                              </span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </section>
                    <details>
                      <summary>Veto sequence</summary>
                      <ol>
                        {s.sequence.map((x, i) => (
                          <li key={i}>
                            {x.team ? teamName(x.team) + " · " : ""}
                            {x.action}
                            {x.mapPosition ? " · Map " + x.mapPosition : ""}
                          </li>
                        ))}
                      </ol>
                    </details>
                    {s.status === "COMPLETED" && (
                      <div className="actions">
                        <button
                          onClick={() =>
                            copy(
                              [
                                s.teams.A.name +
                                  " vs " +
                                  s.teams.B.name +
                                  " · BO" +
                                  s.settings.format,
                                ...s.history.map((h) =>
                                  [
                                    h.step,
                                    h.action,
                                    h.map,
                                    h.team && teamName(h.team),
                                    h.side,
                                  ]
                                    .filter(Boolean)
                                    .join(" · "),
                                ),
                              ].join("\n"),
                            )
                          }
                        >
                          Copy results
                        </button>
                        <a
                          className="btn"
                          href={"/api/matches/" + s.publicId + "/result"}
                          download="veto-result.json"
                        >
                          Export JSON
                        </a>
                        <a className="btn" href={"/results/" + s.publicId}>
                          Public result
                        </a>
                      </div>
                    )}
                  </>
                )}
              </aside>
            </div>
          </>
        )}
        {tab === "links" && snap.links && (
          <section className="panel">
            <h2>Share match links</h2>
            <p>
              Give each captain their team link. Keep the administrator link
              private.
            </p>
            {Object.entries(snap.links).map(([k, v]) => (
              <div className="linkrow" key={k}>
                <label>
                  {
                    {
                      admin: "Administrator",
                      watch: "Spectator",
                      overlay: "OBS overlay",
                      A: "Team A",
                      B: "Team B",
                    }[k]
                  }
                  <input
                    readOnly
                    value={location.origin + v}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
                <button onClick={() => copy(location.origin + v)}>Copy</button>
                {(k === "A" || k === "B") && (
                  <button onClick={() => send({ op: "rotate", team: k }, true)}>
                    Regenerate
                  </button>
                )}
              </div>
            ))}
            <button
              onClick={() =>
                copy(
                  Object.entries(snap.links!)
                    .map(([k, v]) => k + " " + location.origin + v)
                    .join("\n"),
                )
              }
            >
              Copy all links
            </button>
            <OverlaySettings link={snap.links.overlay} copy={copy} />
          </section>
        )}
        {(tab === "settings" || tab === "team") &&
          (open ? (
            <>
              {tab === "settings" && (
                <Config
                  cat={cat}
                  initial={s.settings}
                  onSave={async (settings) => {
                    await api(
                      "command",
                      { op: "settings", version: s.version, settings },
                      token,
                    );
                    M("Settings saved.");
                  }}
                />
              )}
              <section className="panel two">
                {(["A", "B"] as Team[])
                  .filter((t) => admin || t === role)
                  .map((t) => (
                    <TeamEdit
                      key={t + s.teams[t].name + s.teams[t].logo}
                      who={t}
                      s={s}
                      submit={submit}
                    />
                  ))}
              </section>
            </>
          ) : (
            <p>Settings are locked. Reset the veto to edit them.</p>
          ))}
        {tab === "history" && (
          <section className="panel">
            <h2>Match history</h2>
            <ol className="audit-list">
              {audit.map((record, i) => {
                const e = record as {
                  op: string;
                  role: string;
                  timestamp: number;
                  version: number;
                  attempt: number;
                  detail: unknown;
                };
                return (
                  <li key={i}>
                    <details>
                      <summary>
                        <time>
                          {new Date(e.timestamp * 1000).toLocaleTimeString()}
                        </time>{" "}
                        {e.role} · {e.op} <small>Attempt {e.attempt}</small>
                      </summary>
                      <pre>{JSON.stringify(e.detail, null, 2)}</pre>
                    </details>
                  </li>
                );
              })}
            </ol>
          </section>
        )}
      </main>
      {teamSideFullscreen && (
        <section
          className="cinematic team-side-fullscreen"
          aria-label={
            sideResult
              ? "Starting sides confirmed · " + sideResult.map
              : "Choose starting side · " + sideMap
          }
          inert={!!confirm}
        >
          <MapImage
            key={sideResult?.map ?? sideMap}
            name={sideResult?.map ?? sideMap}
            fullscreen
          />
          <div className="cinematic-content">
            <p className="cinematic-label">
              {sideResult ? "Starting sides confirmed" : "Choose starting side"}
            </p>
            <h1>{sideResult?.map ?? sideMap}</h1>
            {sidePending ? (
              <>
                <p className="cinematic-instruction" aria-live="polite">
                  {role === cur.team
                    ? "Your turn to choose"
                    : teamName(cur.team) + " is choosing the starting side"}
                </p>
                {sidePick?.team && (
                  <small>Map picked by {teamName(sidePick.team)}</small>
                )}
              </>
            ) : null}
            <div className="cinematic-teams">
              {(["A", "B"] as Team[]).map((id) => {
                const acting = id === (sideResult?.chooser ?? cur?.team);
                const side =
                  sideResult?.side &&
                  (acting ? sideResult.side : oppositeSide(sideResult.side));
                return (
                  <div
                    key={id}
                    className={
                      "cinematic-team" + (acting ? " cinematic-acting" : "")
                    }
                  >
                    <TeamLogo team={s.teams[id]} />
                    <h2>{s.teams[id].name}</h2>
                    {side ? (
                      <div className="cinematic-side">
                        <span>
                          {acting && sideResult?.method !== "admin"
                            ? "Chose"
                            : "Starts as"}
                        </span>
                        <Faction side={side} />
                      </div>
                    ) : (
                      acting && <small>Choosing the starting side</small>
                    )}
                  </div>
                );
              })}
            </div>
            {sidePending &&
              role === cur.team &&
              sideButtons("cinematic-options")}
            {sidePending && clock !== null && (
              <time aria-label="Turn time remaining">{clock}s</time>
            )}
            {error && <p role="alert">{error}</p>}
            {!online && <p role="status">Reconnecting…</p>}
          </div>
        </section>
      )}
      {fullscreen && (
        <div inert={!!confirm}>
          <Cinematic
            key={fullscreen.eventId}
            match={s}
            event={fullscreen}
            now={serverNow}
          />
        </div>
      )}
      {confirm && (
        <div className="scrim">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirmtitle"
            className="panel modal"
            onKeyDown={(e) => {
              if (e.key === "Escape") C(null);
            }}
          >
            <small>CONFIRM ACTION</small>
            <h2 id="confirmtitle">
              {confirm.c.action === "SIDE_PICK" && confirm.c.side
                ? `${teamName(confirm.c.team ?? cur?.team)} starts ${confirm.c.side} on ${confirm.c.map}?`
                : `${words(confirm.c.action || confirm.c.op)} ${confirm.c.map || confirm.c.team || "match"}?`}
            </h2>
            <div className="actions">
              <button autoFocus onClick={() => C(null)}>
                Cancel
              </button>
              <button
                className="primary"
                onClick={() => {
                  submit(confirm.c, confirm.v);
                  C(null);
                }}
              >
                Confirm {words(confirm.c.action || confirm.c.op)}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
