import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { getDb, withTransaction } from "@/lib/db/client";

const migrationsDir = path.join(process.cwd(), "src", "lib", "db", "migrations");

export function runMigrations(): string[] {
  const db = getDb();
  db.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (
       name TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL DEFAULT (datetime('now'))
     )`,
  );

  const applied = new Set(
    (db.prepare("SELECT name FROM _migrations").all() as { name: string }[]).map(
      (row) => row.name,
    ),
  );

  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  const newlyApplied: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(path.join(migrationsDir, file), "utf8");
    // One transaction per migration, taken with the write lock up front. The
    // app runs this on every start, and `next build` starts many workers at
    // once: without this two of them can both decide a migration is pending
    // and the second fails halfway ("duplicate column name"). Inside the lock
    // it asks again, so the loser skips it. SQLite DDL is transactional, so a
    // migration that fails also leaves nothing behind.
    const ran = withTransaction(() => {
      const done = db.prepare("SELECT 1 FROM _migrations WHERE name = ?").get(file);
      if (done) return false;
      db.exec(sql);
      db.prepare("INSERT INTO _migrations (name) VALUES (?)").run(file);
      return true;
    });
    if (ran) newlyApplied.push(file);
  }
  return newlyApplied;
}
