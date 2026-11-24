import { useEffect, useRef, useState, type CSSProperties } from "react";
import { GameEvent, Match, Team } from "./model";
import { MapImage, decision } from "./maps";

const params = new URLSearchParams(location.search);
function bounded(key: string, fallback: number, min: number, max: number) {
  const raw = params.get(key);
  if (!raw?.trim()) return fallback;
  const value = Number(raw);
  return Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}
function visible(key: string, initial = true) {
  return params.has(key) ? params.get(key) !== "false" : initial;
}
const requested = params.get("layout") || "compact";
const layout = ["compact", "full", "pillars", "results", "minimal"].includes(
  requested,
)
  ? requested
  : "compact";
const accent = params.get("accent") || "";
const scale = bounded("scale", 1, 0.5, 1.5);

export function Broadcast({
  match,
  turn,
  clock,
  online,
}: {
  match: Match;
  turn: string;
  clock: number | null;
  online: boolean;
}) {
  const observed = useRef({
    attempt: match.attempt,
    step: match.history.length,
  });
  const [events, setEvents] = useState<GameEvent[]>([]);
  useEffect(() => {
    if (layout !== "pillars") return;
    const previous = observed.current;
    if (
      previous.attempt !== match.attempt ||
      match.history.length < previous.step
    ) {
      observed.current = { attempt: match.attempt, step: match.history.length };
      setEvents([]);
      return;
    }
    const additions = match.history
      .slice(previous.step)
      .filter((event) => ["BAN", "PICK", "DECIDER"].includes(event.action));
    observed.current = { attempt: match.attempt, step: match.history.length };
    if (additions.length) setEvents((queue) => [...queue, ...additions]);
  }, [match.attempt, match.history]);
  useEffect(() => {
    if (layout !== "pillars" || events.length === 0) return;
    const duration = events[0].action === "DECIDER" ? 4200 : 1800;
    const timer = window.setTimeout(
      () => setEvents((queue) => queue.slice(1)),
      duration,
    );
    return () => window.clearTimeout(timer);
  }, [events]);
  const active = layout === "pillars" ? events[0] : undefined;
  const finalSeries =
    layout === "pillars" &&
    match.settings.format > 1 &&
    match.vetoComplete &&
    events.length === 0;
  const maps =
    layout === "results" || layout === "minimal" || finalSeries
      ? match.order.map((p) => p.map)
      : match.settings.maps.filter(
          (name) =>
            visible("banned") ||
            decision(match, name).kind !== "BAN" ||
            active?.map === name,
        );
  const decider =
    layout === "pillars" &&
    (active?.action === "DECIDER" ||
      (match.settings.format === 1 &&
        match.vetoComplete &&
        events.length === 0))
      ? match.order.find((item) => item.action === "DECIDER")
      : undefined;
  const style = {
    "--obs-accent": /^#?[\da-f]{6}$/i.test(accent)
      ? "#" + accent.replace("#", "")
      : "#55d4ee",
    "--panel-opacity": bounded("opacity", 0.87, 0, 1),
    "--obs-scale": scale,
    "--obs-map-count": maps.length,
  } as CSSProperties;
  return (
    <main
      className={
        "obs-stage " +
        (layout === "pillars" ? "obs-pillars-stage " : "") +
        (params.get("position") === "top" ? "top" : "bottom") +
        (visible("transparent") ? "" : " opaque")
      }
      style={style}
    >
      <div
        className={
          "obs-unit obs-" + layout + (finalSeries ? " obs-series" : "")
        }
      >
        <div className="obs-head">
          <div className="obs-teams">
            {(["A", "B"] as Team[]).map((t) => (
              <span key={t}>
                {t === "B" && <em>vs</em>}
                {visible("logos") && match.teams[t].logo && (
                  <img alt="" src={match.teams[t].logo} />
                )}
                <b>{match.teams[t].name}</b>
              </span>
            ))}
          </div>
          <span className="obs-format">BO{match.settings.format}</span>
          <span className="obs-turn">{online ? turn : "Reconnecting"}</span>
          {visible("timer") && clock !== null && <time>{clock}s</time>}
        </div>
        {maps.length > 0 && (
          <div className="obs-maps">
            {maps.map((name) => {
              const { kind, position, by } = decision(match, name);
              const pick = match.order.find((p) => p.map === name);
              return (
                <div
                  key={name}
                  className={
                    "obs-map " +
                    kind +
                    (position ? " order" : "") +
                    (active?.map === name && active.action !== "DECIDER"
                      ? " obs-animate-" + active.action.toLowerCase()
                      : "")
                  }
                >
                  {layout !== "minimal" && <MapImage name={name} />}
                  <strong>{name}</strong>
                  <small>
                    {position ? "Map " + position + " · " : ""}
                    {kind === "AVAILABLE"
                      ? "Available"
                      : kind === "PICK"
                        ? "Picked" + (by ? " by " + by : "")
                        : kind === "BAN"
                          ? "Banned" + (by ? " by " + by : "")
                          : kind.toLowerCase()}
                  </small>
                  {layout === "results" && pick?.chooser && (
                    <small>
                      {match.teams[pick.chooser].name} · {pick.side}
                    </small>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {visible("history", false) && match.history.length > 0 && (
          <div className="obs-history">
            {match.history.map((h) => (
              <span key={h.step}>
                {h.step}. {h.team && match.teams[h.team].name + " · "}
                {h.action} {h.map} {h.side}
              </span>
            ))}
          </div>
        )}
      </div>
      {decider && (
        <div className="obs-decider-reveal">
          <MapImage name={decider.map} />
          <div className="obs-decider-caption">
            <span>DECIDER MAP</span>
            <h1>{decider.map}</h1>
            <p>{match.settings.title}</p>
          </div>
        </div>
      )}
    </main>
  );
}
