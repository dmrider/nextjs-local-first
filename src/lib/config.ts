import path from "node:path";

// Runtime settings, read from the environment in one place. New code that touches a disk path reads it
// from here, not from process.env.

function resolvePath(value: string): string {
  // These are runtime data paths, never source files: opt out of Turbopack's file tracing so it does not
  // try to bundle the whole project on their account.
  return path.isAbsolute(value) ? value : path.join(/* turbopackIgnore: true */ process.cwd(), value);
}

export const config = {
  databasePath: resolvePath(process.env.DATABASE_PATH ?? "./data/app.db"),
  // The configuration pack this install reads (src/lib/config-pack/pack.ts). One install serves one
  // customer and points at its pack.
  configPackDir: resolvePath(process.env.CONFIG_PACK_DIR ?? "./config/packs/example-shop"),
};
