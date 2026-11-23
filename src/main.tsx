import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Catalog, api, route, err } from "./model";
import { Brand, Header, Home, Guide, CatalogView, Config } from "./ui";
import { Board } from "./match";
import "./style.css";
if (route === "overlay")
  document.documentElement.classList.add("overlay-document");
function App() {
  const [cat, C] = useState<Catalog | null>(null),
    [error, E] = useState("");
  useEffect(() => {
    api("catalog")
      .then(C)
      .catch((e) => E(err(e)));
  }, []);
  if (!cat)
    return (
      <main className="wrap section">{error || "Loading map catalog…"}</main>
    );
  if (["team", "lobby", "watch", "overlay", "results"].includes(route))
    return <Board cat={cat} />;
  return (
    <>
      <Header />
      <main>
        {route === "create" ? (
          <div className="wrap section narrow">
            <h1>Create lobby</h1>
            <Config cat={cat} />
          </div>
        ) : route === "guide" ? (
          <Guide />
        ) : route === "maps" ? (
          <CatalogView cat={cat} />
        ) : (
          <Home cat={cat} />
        )}
      </main>
      <footer className="wrap">
        <Brand />
        <span>Counter-Strike 2 map veto platform</span>
      </footer>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
