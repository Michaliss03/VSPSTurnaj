import { useEffect, useRef, useState } from "react";
import { api, Command, err, route, routeId, Snapshot, token } from "./model";
export function useMatch() {
  const [snap, S] = useState<Snapshot | null>(null),
    [online, O] = useState(false),
    [error, E] = useState(""),
    [pending, P] = useState(false);
  const socket = useRef<WebSocket | null>(null),
    waiting = useRef(false),
    offset = useRef(0);
  useEffect(() => {
    let stop = false,
      timer = 0,
      retry = 400;
    const accept = (data: Snapshot) => {
      if (
        route === "lobby" &&
        (data.state.id !== routeId || data.role !== "admin")
      )
        throw Error("Invalid administrator link.");
      offset.current = data.serverTime * 1000 - Date.now();
      S((old) => (old && old.state.version > data.state.version ? old : data));
    };
    async function connect() {
      try {
        if ((route === "team" || route === "lobby") && !token)
          throw Error("This link needs a capability token.");
        const hello = token ? { token } : { public: routeId };
        const data = await api(
          "state?public=" + encodeURIComponent(token ? "" : routeId),
          undefined,
          token,
        );
        if (stop) return;
        accept(data);
        const ws = new WebSocket(
          (location.protocol === "https:" ? "wss://" : "ws://") +
            location.host +
            "/live",
        );
        socket.current = ws;
        ws.onopen = () => {
          ws.send(JSON.stringify(hello));
        };
        ws.onmessage = (e) => {
          if (stop) return;
          const msg = JSON.parse(e.data);
          if (msg.payload.state) {
            accept(msg.payload);
            O(true);
            retry = 400;
          } else if (msg.event === "error") {
            E(msg.payload.message);
            waiting.current = false;
            P(false);
          } else if (msg.event === "ack") {
            waiting.current = false;
            P(false);
          }
        };
        ws.onclose = () => {
          if (stop) return;
          O(false);
          P(false);
          waiting.current = false;
          timer = window.setTimeout(connect, retry);
          retry = Math.min(8000, retry * 2);
        };
      } catch (e) {
        if (!stop) {
          E(err(e));
          O(false);
          if (/revoked|invalid administrator|capability token/i.test(err(e))) {
            S(null);
            return;
          }
          timer = window.setTimeout(connect, 4000);
        }
      }
    }
    connect();
    return () => {
      stop = true;
      clearTimeout(timer);
      socket.current?.close();
    };
  }, []);
  function submit(c: Command, version = snap?.state.version) {
    if (
      !online ||
      socket.current?.readyState !== WebSocket.OPEN ||
      waiting.current ||
      !version
    )
      return;
    E("");
    waiting.current = true;
    P(true);
    socket.current.send(
      JSON.stringify({
        event: "command",
        requestId: crypto.randomUUID?.() || String(Date.now()),
        command: { ...c, version },
      }),
    );
  }
  return { snap, online, error, setError: E, pending, submit, offset };
}
