import { useState } from "react";

export function OverlaySettings({
  link,
  copy,
}: {
  link: string;
  copy: (url: string) => void;
}) {
  const [params, setParams] = useState(
    () => new URLSearchParams("mode=cinematic&layout=pillars"),
  );
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next);
  }
  const url =
    location.origin + link + (params.size ? "?" + params.toString() : "");
  return (
    <details className="obs-settings">
      <summary>Customize OBS browser source</summary>
      <div className="two">
        <label>
          Broadcast mode
          <select
            value={params.get("mode") || "cinematic"}
            onChange={(e) => change("mode", e.target.value)}
          >
            <option value="cinematic">Cinematic Broadcast</option>
            <option value="compact">Compact Broadcast</option>
          </select>
        </label>
        <label>
          Layout
          <select
            value={params.get("layout") || "pillars"}
            onChange={(e) => change("layout", e.target.value)}
          >
            <option value="compact">Compact</option>
            <option value="full">Full</option>
            <option value="pillars">Full-screen pillars</option>
            <option value="results">Results</option>
            <option value="minimal">Minimal</option>
          </select>
        </label>
        <label>
          Position
          <select
            value={params.get("position") || "bottom"}
            onChange={(e) => change("position", e.target.value)}
          >
            <option>bottom</option>
            <option>top</option>
          </select>
        </label>
        <label>
          Scale
          <input
            type="range"
            min=".5"
            max="1.5"
            step=".05"
            value={params.get("scale") || 1}
            onChange={(e) => change("scale", e.target.value)}
          />
          <output>{params.get("scale") || 1}×</output>
        </label>
        <label>
          Panel opacity
          <input
            type="range"
            min="0"
            max="1"
            step=".01"
            value={params.get("opacity") ?? 0.87}
            onChange={(e) => change("opacity", e.target.value)}
          />
          <output>
            {Math.round(Number(params.get("opacity") ?? 0.87) * 100)}%
          </output>
        </label>
        <label>
          Accent color
          <input
            type="color"
            value={"#" + (params.get("accent") || "55d4ee")}
            onChange={(e) => change("accent", e.target.value.slice(1))}
          />
        </label>
      </div>
      <div className="pills">
        {Object.entries({
          logos: "Team logos",
          banned: "Banned maps",
          timer: "Timer",
          history: "Veto history",
        }).map(([key, label]) => (
          <label key={key} className="chip">
            <input
              type="checkbox"
              checked={
                params.has(key) ? params.get(key) === "true" : key !== "history"
              }
              onChange={(e) => change(key, String(e.target.checked))}
            />
            {label}
          </label>
        ))}
      </div>
      <div className="linkrow">
        <label>
          Configured overlay URL
          <input readOnly value={url} onFocus={(e) => e.target.select()} />
        </label>
        <button onClick={() => copy(url)}>Copy URL</button>
        <a className="btn" target="_blank" rel="noreferrer" href={url}>
          Preview
        </a>
      </div>
    </details>
  );
}
