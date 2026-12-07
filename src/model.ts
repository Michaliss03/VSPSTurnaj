export type Team = "A" | "B";
export type Side = "CT" | "T";
export const oppositeSide = (side: Side): Side => (side === "CT" ? "T" : "CT");
export type Presentation = {
  eventId: string;
  type: "BAN" | "PICK" | "DECIDER" | "SIDE_SELECTION" | "SIDE_RESULT";
  map: string;
  team: Team | "admin" | null;
  startedAt: number;
  expiresAt: number | null;
};
export type PresentationConfig = {
  banDurationMs: number;
  pickDurationMs: number;
  deciderDurationMs: number;
  sideResultDurationMs: number;
  transitionDurationMs: number;
};
export const presentationDefaults: PresentationConfig = {
  banDurationMs: 3500,
  pickDurationMs: 4500,
  deciderDurationMs: 5500,
  sideResultDurationMs: 3500,
  transitionDurationMs: 450,
};
export type Identity = { name: string; logo: string };
export type Step = { action: string; team?: string; mapPosition?: number };
export type Settings = {
  title: string;
  format: number;
  first: Team;
  maps: string[];
  custom: Step[] | null;
  sides: string;
  sideTiming?: "immediate" | "after_veto";
  presentation?: PresentationConfig;
  bo1Label?: "DECIDER" | "MATCH MAP";
  seconds: number;
  timeout: string;
  confirm: boolean;
};
export type GameEvent = {
  team: Team | null;
  action: string;
  map: string;
  step: number;
  timestamp: number;
  side: string | null;
  automatic: boolean;
  version: number;
};
export type Pick = {
  map: string;
  action: string;
  team: Team | null;
  chooser: Team | null;
  side: Side | null;
  method: string | null;
  knifeWinner: Team | null;
};
export type Match = {
  id: string;
  publicId: string;
  version: number;
  attempt: number;
  status: string;
  cursor: number;
  sequence: Step[];
  current: Step | null;
  presentation?: Presentation | null;
  teams: Record<Team, Identity & { ready: boolean }>;
  order: Pick[];
  history: GameEvent[];
  settings: Settings;
  deadline: number | null;
  pauseReason: string | null;
  vetoComplete: boolean;
  sidesComplete: boolean;
};
export type Snapshot = {
  state: Match;
  role: string;
  links?: Record<string, string>;
  online?: Record<string, number>;
  serverTime: number;
};
export type Catalog = { maps: string[]; preset: string[] };
export type Command = {
  op: string;
  team?: Team;
  map?: string;
  side?: string;
  action?: string;
  settings?: Settings;
  identity?: Identity;
};
export const defaults = (pool: string[]): Settings => ({
  title: "Tournament match",
  format: 3,
  first: "A",
  maps: pool,
  custom: null,
  sides: "opponent",
  sideTiming: "immediate",
  presentation: presentationDefaults,
  seconds: 0,
  timeout: "pause",
  confirm: true,
});
export const words = (s: string) => s.replaceAll("_", " ").toLowerCase();
export async function api(path: string, body?: unknown, token = "") {
  const r = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Request failed.");
  return data;
}
export const route = location.pathname.split("/")[1] || "home";
export const routeId = location.pathname.split("/")[2] || "";
export const token =
  route === "team"
    ? routeId
    : route === "lobby"
      ? new URLSearchParams(location.search).get("token") || ""
      : "";
export const err = (e: unknown) =>
  e instanceof Error ? e.message : "Connection failed.";
