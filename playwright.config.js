import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const directory = mkdtempSync(path.join(tmpdir(), "krouzek-banovani-e2e-"));
export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  timeout: 90000,
  use: {
    baseURL: "http://127.0.0.1:8129",
    launchOptions: {
      executablePath:
        process.env.BROWSER_PATH || (existsSync(edge) ? edge : undefined),
    },
  },
  webServer: {
    command:
      "python -m uvicorn backend.main:app --host 127.0.0.1 --port 8129 --no-access-log --ws-max-size 420000",
    env: {
      DATABASE_URL:
        "sqlite:///" + path.join(directory, "match.db").replaceAll("\\", "/"),
    },
    url: "http://127.0.0.1:8129/api/catalog",
    reuseExistingServer: false,
  },
});
