import { useState, type CSSProperties, type ReactNode } from "react";
import { MapImage } from "./maps";
import {
  oppositeSide,
  type Identity,
  type Match,
  type Presentation,
  type Side,
  type Team,
} from "./model";

export function TeamLogo({
  team,
  className = "",
}: {
  team: Identity;
  className?: string;
}) {
  const [failedLogo, setFailedLogo] = useState("");
  const initials = team.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  return team.logo && failedLogo !== team.logo ? (
    <img
      alt=""
      className={"team-mark " + className}
      src={team.logo}
      onError={() => setFailedLogo(team.logo)}
    />
  ) : (
    <span aria-hidden="true" className={"team-mark team-initials " + className}>
      {initials}
    </span>
  );
}

function Faction({ side }: { side: Side }) {
  return (
    <span className={"faction faction-" + side}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        {side === "CT" ? (
          <path d="M12 2 21 6v5c0 5-4 9-9 11-5-2-9-6-9-11V6l9-4Zm-4 9 3 3 5-5" />
        ) : (
          <path d="m3 8 4 2h13v3h-8l-3 5H6l2-5H3V8Zm17 2 2-1v4h-2" />
        )}
      </svg>
      <strong>{side}</strong>
    </span>
  );
}

export function Cinematic({
  match,
  event,
  now,
  choose,
  controls,
  status,
  logos = true,
}: {
  match: Match;
  event: Presentation;
  now: number;
  choose?: (side: Side) => void;
  controls?: ReactNode;
  status?: ReactNode;
  logos?: boolean;
}) {
  const { type, map, team } = event;
  const pending = type === "SIDE_SELECTION";
  const result = type === "SIDE_RESULT";
  const pick = match.order.find((item) => item.map === map);
  const acting = team === "A" || team === "B" ? match.teams[team] : null;
  const label = pending
    ? "SIDE SELECTION"
    : result
      ? "SIDE SELECTED"
      : type === "DECIDER" && match.settings.format === 1
        ? (match.settings.bo1Label ?? type)
        : type;
  const animation = match.settings.presentation?.transitionDurationMs ?? 450;
  const [elapsed] = useState(() => Math.max(0, (now - event.startedAt) * 1000));
  const duration =
    event.expiresAt === null
      ? null
      : (event.expiresAt - event.startedAt) * 1000;
  const fade =
    duration === null ? animation : Math.min(animation, duration / 2);
  const style = {
    "--cinematic-fade": fade + "ms",
    "--cinematic-elapsed": -elapsed + "ms",
    "--cinematic-hold": (duration === null ? 0 : duration - fade * 2) + "ms",
  } as CSSProperties;
  return (
    <section
      className={`cinematic cinematic-${type}${duration === null ? "" : " cinematic-timed"}`}
      style={style}
      aria-label={label + " · " + map}
    >
      <MapImage name={map} fullscreen />
      <div className="cinematic-content">
        <p className="cinematic-label">{label}</p>
        <h1>{map}</h1>
        {pending || result ? (
          <>
            {pending && (
              <p className="cinematic-instruction" aria-live="polite">
                {choose
                  ? acting
                    ? acting.name + " — choose starting side"
                    : "Assign starting side"
                  : "Waiting for " +
                    (acting?.name ?? "the administrator") +
                    " to choose a side"}
              </p>
            )}
            <div className="cinematic-teams">
              {(["A", "B"] as Team[]).map((id) => {
                const identity = match.teams[id];
                const side =
                  pick?.side &&
                  (id === pick.chooser ? pick.side : oppositeSide(pick.side));
                return (
                  <div
                    key={id}
                    className={`cinematic-team${id === team ? " cinematic-acting" : ""}`}
                  >
                    {logos && <TeamLogo team={identity} />}
                    <h2>{identity.name}</h2>
                    {result && side && (
                      <div className="cinematic-side">
                        <span>Starts</span>
                        <Faction side={side} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {pending && controls}
            {pending && choose && (
              <div className="cinematic-options">
                {(["CT", "T"] as Side[]).map((side) => (
                  <button key={side} type="button" onClick={() => choose(side)}>
                    <Faction side={side} />
                    <span>
                      {side === "CT" ? "Counter-Terrorists" : "Terrorists"}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          acting && (
            <div className="cinematic-team cinematic-single">
              <h2>{acting.name}</h2>
              {logos && <TeamLogo team={acting} />}
            </div>
          )
        )}
        {status}
      </div>
    </section>
  );
}
