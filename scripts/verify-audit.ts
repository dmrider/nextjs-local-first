/**
 * Checks the audit log's hash chain and reports the first entry that was
 * changed or removed. Read-only.
 *
 * Usage: pnpm audit:verify      (exit code 1 when the chain is broken)
 */
import "dotenv/config";
import { runMigrations } from "../src/lib/db/migrate";
import { verifyAuditChain } from "../src/lib/audit/chain";

runMigrations();
const report = verifyAuditChain();

console.log(`${report.total} entries: ${report.chained} verified, ${report.unchained} from before the chain began (not verifiable).`);
if (report.ok) {
  console.log("Audit log chain is intact.");
} else {
  console.error(`Audit log chain is BROKEN at entry ${report.firstBad?.id}: ${report.firstBad?.reason}.`);
  process.exit(1);
}
