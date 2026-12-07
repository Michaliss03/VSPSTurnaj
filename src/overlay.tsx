import { useLayoutEffect, useRef, type CSSProperties } from "react";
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
const defaultLayout = params.get("mode") === "compact" ? "compact" : "pillars";
const requested = params.get("layout") || defaultLayout;
const layout = ["compact", "full", "pillars", "results", "minimal"].includes(
  requested,
)
  ? requested
  : defaultLayout;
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
  const cinematic = visible(
    "cinematic",
    params.get("mode") !== "compact" &&
      (params.get("mode") === "cinematic" || layout === "pillars"),
  );
  const action =
    cinematic &&
    layout === "pillars" &&
    (event?.type === "BAN" || event?.type === "PICK")
      ? event
      : null;
  const finalSeries = match.vetoComplete && !action;
  const maps =
    layout === "results" || layout === "minimal" || finalSeries
      ? match.order.map((p) => p.map)
      : match.settings.maps.filter(
          (name) =>
            action?.map === name ||
            visible("banned") ||
            decision(match, name).kind !== "BAN",
        );
  const actionIndex = action ? maps.indexOf(action.map) : -1;
  const stage = useRef<HTMLElement>(null);
  const selectedPillar = useRef<HTMLDivElement>(null);
  const serverNow = useRef(now);
  serverNow.current = now;

  useLayoutEffect(() => {
    const source = selectedPillar.current;
    const style = stage.current?.style;
    if (!action || !source || !style) return;

    const measure = () => {
      const { left, top, width, height } = source.getBoundingClientRect();
      style.setProperty("--ban-left", left + "px");
      style.setProperty("--ban-top", top + "px");
      style.setProperty("--ban-width", width + "px");
      style.setProperty("--ban-height", height + "px");
    };
    measure();
    style.setProperty(
      "--obs-action-duration",
      (action.expiresAt ?? action.startedAt) - action.startedAt + "s",
    );
    style.setProperty(
      "--obs-action-delay",
      -Math.max(0, serverNow.current - action.startedAt) + "s",
    );
    const observer = new ResizeObserver(measure);
    observer.observe(source);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [action?.eventId]);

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
      ref={stage}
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
            {maps.map((name, index) => {
              const { kind, position, by } = decision(match, name);
              const pick = match.order.find((p) => p.map === name);
              return (
                <div
                  key={name}
                  ref={index === actionIndex ? selectedPillar : undefined}
                  className={
                    "obs-map " +
                    kind +
                    (position ? " order" : "") +
                    (actionIndex < 0
                      ? ""
                      : index === actionIndex
                        ? " obs-action-selected"
                        : index < actionIndex
                          ? " obs-action-away-left"
                          : " obs-action-away-right")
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
      {action && (
        <div
          key={action.eventId}
          className={
            "obs-action-reveal obs-action-reveal-" + action.type.toLowerCase()
          }
        >
          <MapImage name={action.map} fullscreen />
          <div className="obs-action-caption">
            <span>{action.type}</span>
            <h1>{action.map}</h1>
            {(action.team === "A" || action.team === "B") && (
              <p>{match.teams[action.team].name}</p>
            )}
          </div>
        </div>
      )}
    </main>
  );
  return (
    <>
      {overview}
      {cinematic && event && !action && (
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
