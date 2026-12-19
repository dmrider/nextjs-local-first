// Next.js loads .env automatically; standalone scripts don't, so this must
// come before any import that reads process.env (e.g. src/lib/config.ts).
import "dotenv/config";
import { runMigrations } from "../src/lib/db/migrate";

const applied = runMigrations();
if (applied.length === 0) {
  console.log("migrations up to date");
} else {
  for (const name of applied) console.log(`applied migration ${name}`);
}
