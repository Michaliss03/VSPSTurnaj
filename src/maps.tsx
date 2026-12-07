import { useState } from "react";
import { Match } from "./model";

// Only include images cleared for local distribution in ARTWORK.md.
const crops: Record<string, number> = {
  ancient: 44,
  anubis: 48,
  cache: 48,
  dust2: 54,
  inferno: 56,
  mirage: 53,
  nuke: 42,
  overpass: 48,
  train: 52,
  vertigo: 50,
};

export function MapImage({ name, fullscreen = false }: { name: string; fullscreen?: boolean }) {
  const slug = name.toLowerCase().replace(/^de_/, "").replace(/\s/g, "");
  const [failed, setFailed] = useState(false);
  if (!Object.hasOwn(crops, slug) || failed)
    return <span className="missing-art">Image unavailable</span>;
  return (
    <img
      className="map-image"
      alt=""
      loading={fullscreen ? "eager" : "lazy"}
      src={"/assets/maps/" + (fullscreen ? "full/" : "") + slug + ".webp"}
      style={{ objectPosition: fullscreen ? "center" : "50% " + crops[slug] + "%" }}
      onError={() => setFailed(true)}
    />
  );
}

export function decision(match: Match, name: string) {
  const event = match.history.find(
    (e) => e.map === name && e.action !== "SIDE_PICK",
  );
  const position = match.order.findIndex((p) => p.map === name) + 1;
  return {
    kind: event?.action || "AVAILABLE",
    position,
    by: event?.team ? match.teams[event.team].name : "",
  };
}

export function MapBanner({
  name,
  state,
  action,
  onSelect,
}: {
  name: string;
  state?: ReturnType<typeof decision>;
  action?: string;
  onSelect?: () => void;
}) {
  const kind = state?.kind || "AVAILABLE";
  const content = (
    <>
      <MapImage name={name} />
      <strong className="map-name">
        {onSelect && action && <span className="hover-action">{action} </span>}
        {name}
      </strong>
      {state && (
        <span className="map-meta">
          <b>
            {kind === "PICK"
              ? "Picked"
              : kind === "BAN"
                ? "Banned"
                : kind.toLowerCase()}
            {state.position ? " · " + state.position : ""}
          </b>
          {state.by && <span>{state.by}</span>}
        </span>
      )}
    </>
  );
  return state ? (
    <button
      type="button"
      className={"map-row " + kind}
      aria-label={name + " " + (kind === "AVAILABLE" ? "available" : kind)}
      disabled={!onSelect}
      onClick={onSelect}
    >
      {content}
    </button>
  ) : (
    <div className="map-row catalog-row">{content}</div>
  );
}
