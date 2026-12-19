// Migrations run on every app start, and `next build` starts many workers at
// once, so two processes can reach the same pending migration together.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

describe("runMigrations", () => {
  it("lets several processes migrate the same new database at once", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "local-first-migrate-"));
    try {
      const run = () =>
        new Promise<{ code: number | null; stderr: string }>((resolve) => {
          const child = spawn(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], {
            cwd: process.cwd(),
            env: { ...process.env, DATABASE_PATH: path.join(dir, "race.db") },
          });
          let stderr = "";
          child.stderr.on("data", (chunk) => (stderr += chunk));
          child.on("close", (code) => resolve({ code, stderr }));
        });
      const results = await Promise.all(Array.from({ length: 6 }, run));
      for (const result of results) assert.equal(result.code, 0, result.stderr);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
