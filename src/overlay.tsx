import { type CSSProperties } from "react";
import { Match, Presentation, Team, oppositeSide } from "./model";
import { Cinematic, TeamLogo } from "./presentation";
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
  event,
  now,
  turn,
  clock,
  online,
}: {
  match: Match;
  event: Presentation | null;
  now: number;
  turn: string;
  clock: number | null;
  online: boolean;
}) {
  const finalSeries = match.vetoComplete;
  const maps =
    layout === "results" || layout === "minimal" || finalSeries
      ? match.order.map((p) => p.map)
      : match.settings.maps.filter(
          (name) => visible("banned") || decision(match, name).kind !== "BAN",
        );
  const cinematic = visible(
    "cinematic",
    params.get("mode") !== "compact" &&
      (params.get("mode") === "cinematic" || layout === "pillars"),
  );
  const style = {
    "--obs-accent": /^#?[\da-f]{6}$/i.test(accent)
      ? "#" + accent.replace("#", "")
      : "#55d4ee",
    "--panel-opacity": bounded("opacity", 0.87, 0, 1),
    "--obs-scale": scale,
    "--obs-map-count": maps.length,
  } as CSSProperties;
  const overview = (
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
          "obs-unit obs-" +
          layout +
          (finalSeries && layout === "pillars" ? " obs-series" : "")
        }
      >
        <div className="obs-head">
          <div className="obs-teams">
            {(["A", "B"] as Team[]).map((t) => (
              <span key={t}>
                {t === "B" && <em>vs</em>}
                {visible("logos") && <TeamLogo team={match.teams[t]} />}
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
                  className={"obs-map " + kind + (position ? " order" : "")}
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
                  {pick &&
                    !pick.side &&
                    !pick.knifeWinner &&
                    (match.settings.sides === "knife" ||
                      (pick.action === "DECIDER" &&
                        match.settings.sides === "opponent")) && (
                      <small>Knife round</small>
                    )}
                  {pick?.chooser && pick.side && (
                    <small>
                      {match.teams[pick.chooser].name} · {pick.side} /{" "}
                      {match.teams[pick.chooser === "A" ? "B" : "A"].name} ·{" "}
                      {oppositeSide(pick.side)}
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
    </main>
  );
  return (
    <>
      {overview}
      {cinematic && event && (
        <Cinematic
          key={event.eventId}
          match={match}
          event={event}
          now={now}
          logos={visible("logos")}
          status={
            visible("timer") &&
            event.type === "SIDE_SELECTION" &&
            clock !== null ? (
              <time aria-label="Turn time remaining">{clock}s</time>
            ) : undefined
          }
        />
      )}
    </>
  );
}
