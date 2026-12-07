# Kroužek banování

A CS2 map veto room for two captains, one tournament administrator and live spectators. The same match also drives a transparent OBS browser source.

## Run locally

Use Python 3.10+ and Node.js 22. Install dependencies and build from the project root. On Windows PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
npm ci
npm run build
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --no-access-log --ws-max-size 420000
```

On macOS or Linux activate the environment with `source .venv/bin/activate`. Open **http://127.0.0.1:8000**. The server initializes schema revision 1 on first startup. Local data lives in `data/vetoline.db`. For frontend development keep the API running and use `npm run dev` in a second terminal. Vite proxies HTTP and WebSocket requests to port 8000.

## Run a match

1. Create a lobby and configure the series. The editable tournament preset contains seven maps. The catalog lists ten local CS2 map banners. Editing `backend/catalog.json` changes future defaults.
2. Open **Links** in the administrator view. Give each captain their own team URL. Save the administrator URL privately. Use a reachable HTTPS hostname when sharing with other devices.
3. Each captain can change their name and logo under **Team**, then select **Mark ready** on the board. The administrator starts the veto once both teams are ready.
4. Follow the active turn. The default BO3 order is ban, ban, pick, pick, ban, ban, automatic decider. The first-actor setting swaps the starting team in presets. Custom sequences specify absolute team positions.
5. Use **Pause**, **Resume**, **Cancel match** or **Reset veto** as needed. Reset starts a new attempt and clears readiness. Audit retains previous moves. Regenerating one team's link invalidates its existing credential, including for open tabs.
6. Share the spectator link for live viewing. Use **Copy results**, **Export JSON** or **Public result** after completion. Results show the current attempt. Export before resetting if you need a permanent public copy.

### Custom rules

The standard seven-map BO1, BO3 and BO5 sequences follow the supplied tournament brief. For a different pool size enter the complete custom sequence in Advanced settings. A three-map BO1 example:

```json
[
  {"step":1,"team":"B","action":"BAN"},
  {"step":2,"team":"A","action":"BAN"},
  {"step":3,"action":"DECIDER"}
]
```

A custom SIDE_PICK step may follow a previously selected map and references its one-based `mapPosition`. The server validates map counts, turn actors, automatic decider placement and side eligibility. A custom side step overrides the general policy for that map. By default, the opponent chooses immediately after each pick presentation, and the decider waits for an actual knife winner. Under **Advanced settings**, choose **After map veto** to defer side selections, or choose another starting-side policy. The same settings control the presentation durations and the BO1 remaining-map label. Each timed presentation locks veto actions until the server advances to the next phase. The turn timer starts after the reveal. An administrator records that winner and the winner then chooses T or CT. Manual assignment records both the team receiving the side and the side.

Timer values are 0–3600 seconds. Pause preserves remaining time. The first-available timeout policy uses pool order and T for side selection. Random timeouts use the server's cryptographic random generator. Both policies pause for a knife result. Administrative manual side assignment on timeout assigns the selected side to A. Every automatic action is recorded.

### OBS

Add `/overlay/{publicId}` as an OBS Browser Source at 1920×1080 or 1280×720. **Cinematic Broadcast** (`?mode=cinematic`) shows timed full-screen map actions, the pending side selection and both starting sides after confirmation. **Compact Broadcast** (`?mode=compact`) displays veto status and map order on a transparent canvas. Add `&cinematic=true` to enable full-screen events for a compact-mode link. Customize the link in the administrator’s OBS configurator.

The `layout` parameter controls the persistent overlay. Use `compact` for the bottom bar, `pillars` for full-height columns, `full` for the entire pool, `results` for the ordered series, or `minimal` for a text summary. The default overlay uses pillars. On a ban or pick, the other columns slide away and the selected map expands from its original column before the overview returns. OBS and spectator links are read-only and reconnect to the current event without replaying expired presentations.

Example: `?layout=compact&position=top&scale=0.9&opacity=0.8&accent=55d4ee&logos=false&banned=true&timer=true&history=false`. Position is top or bottom. Scale ranges from 0.5 to 1.5, panel opacity from 0 to 1, and accent accepts a six-digit hex color. Canvas transparency defaults to true; explicitly requesting `transparent=false` adds an opaque backdrop. Invalid layout or color values use the defaults.

## Architecture and API

React and TypeScript render server snapshots. FastAPI and Pydantic validate commands. SQLAlchemy stores each match as a versioned JSON aggregate, with relational indexes for public IDs, credential hashes and timer deadlines. Team identities, map pool, sequence, per-map sides and current history are part of that aggregate. A separate append-only ledger has a unique match/version constraint and preserves earlier attempts. The three tables covering match data, capabilities and ledger share a single transaction. SQLite takes a write reservation. PostgreSQL locks the match row, rechecks the credential, then performs a version-checked update.

The administrator has a random 256-bit capability. Team capabilities are HMAC-derived from that administrator capability and separately rotatable random nonces. Only digests and nonces are stored. The administrator's presented credential allows recovery of team links. Public snapshots and role-scoped broadcasts exclude credentials. Team links and admin URLs are bearer credentials. Frontend assets are served locally, referrers are disabled, and application/proxy access logs stay off.

| Endpoint | Contract |
| --- | --- |
| GET /api/catalog | Configurable catalog and default pool |
| POST /api/lobbies | NewLobby configuration, returns administrator URL and match ID |
| GET /api/state | Bearer-authenticated snapshot or public snapshot via public query parameter |
| POST /api/command | Versioned start, pause, resume, reset, cancel, settings, setup, ready, rotate, knife or action command |
| GET /api/audit | Administrator-only event ledger |
| GET /api/matches/{publicId}/history | Current veto history |
| GET /api/matches/{publicId}/result | Current public state and ordered results |
| GET /openapi.json | Machine-readable HTTP schemas |
| WS /live | Authenticated live state, commands and acknowledgements |

Send private HTTP credentials in the Authorization header using Bearer authentication. Every command requires the current integer `version`. An action also specifies its type and map. The server returns HTTP 409 for stale state or invalid transitions, 403 for unauthorized actions, 422 for invalid configuration and 429 for rate limits. Error bodies contain an `error` message.

The first WebSocket frame contains either `{"token":"…"}` or `{"public":"…"}`. Subsequent submissions contain `event: "command"`, a request ID and the command object. Success returns an ack carrying the committed version. Errors return an error message. Notifications carry event, matchId, version, timestamp and payload. State-bearing notifications contain a complete role-scoped snapshot. Reconnecting reauthenticates and loads the current snapshot. A sync frame requests one explicitly. Turn timers and timed presentations store absolute database deadlines and resume after a process restart. The presentation snapshot carries the event ID, map, acting team, start time and optional expiry. Live changes use map action and side selection event names, and the snapshot version remains the source of truth for ordering. Each mutation checks expiry inside the transaction.

## Production deployment

Use the supplied Docker Compose stack on a host with Docker, DNS pointing to the host and inbound TCP ports 80 and 443 available.

1. Copy `.env.example` to `.env`. Set DOMAIN to the public hostname and POSTGRES_PASSWORD to a generated URL-safe secret.
2. Run `docker compose up -d --build`. PostgreSQL starts first. The API applies the initial schema. Caddy obtains TLS certificates and proxies HTTPS and WebSocket upgrades.
3. Open the configured HTTPS origin, create a lobby and verify participation from two devices. The database and Caddy certificate state use named volumes.

The supported deployment uses **one API process**. Immediate socket fan-out, presence and rate limits are process-local. Use a shared broadcaster, distributed presence and rate limiter before scaling horizontally. The API container trusts forwarded headers only behind the Compose proxy. Keep its port internal.

| Variable | Use |
| --- | --- |
| DOMAIN | Production DNS hostname, required by Compose |
| POSTGRES_PASSWORD | URL-safe PostgreSQL password, required by Compose |
| DATABASE_URL | SQLAlchemy database URL, defaults to local SQLite |
| APP_ORIGIN | Exact external origin for HTTP and WebSocket origin checks. Defaults to the request origin derived from scheme and Host |
| MAP_CATALOG | Optional path to replacement catalog JSON |
| BROWSER_PATH | Optional Chromium-compatible executable for Playwright |

**Migrations and backups.** Run `python -m backend.store` against DATABASE_URL, or `docker compose run --rm api python -m backend.store`, to explicitly apply revision 1. Startup also runs the idempotent initializer. Future schema changes require a numbered migration before updating the supported revision. Back up PostgreSQL using pg_dump and restore on a separate database before upgrading. For local SQLite, stop the server before copying the database file.

## Verification

```sh
python -m unittest discover -s tests -v
npm run build
npx playwright install chromium
npm run test:e2e
```

Playwright automatically uses installed Microsoft Edge on its standard Windows path. Browser tests start an isolated server and temporary SQLite database on port 8129. Unit and persistence tests cover standard and custom rules, wrong actors, duplicate moves, race handling, deadlines, revocation and audit retention. The browser suite exercises separate admin, captain, duplicate-tab, spectator and overlay clients.

## Reference and artwork

The [Mapban.gg creation page](https://www.mapban.gg/en/ban/cs2) displayed preset and custom map-pool choices. The supplied lobby, team, spectator and settings pages were unavailable to the reference reader. Live behavior here follows the project brief and is verified against this implementation. The catalog is configurable and makes no claim about Valve's current pool. See ARTWORK.md for screenshot credits, source frames and usage terms.

