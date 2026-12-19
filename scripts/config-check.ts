// Checks configuration packs: the active one (CONFIG_PACK_DIR), or with --all every pack under
// config/packs. Prints each pack's hash and its problems; exits 1 when any pack has a problem. Run it
// after every pack edit, before adding a line to the pack's CHANGES.md.
//
//   pnpm config:check
//   pnpm config:check --all
import "dotenv/config";
import { readdirSync } from "node:fs";
import path from "node:path";
import { config } from "../src/lib/config";
import { inspectPack } from "../src/lib/config-pack/pack";
import { EXAMPLE_PACK_FILES } from "../src/lib/config-pack/settings";

const packsRoot = path.join(process.cwd(), "config", "packs");
const dirs = process.argv.includes("--all")
  ? readdirSync(packsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(packsRoot, entry.name))
  : [config.configPackDir];

let failed = 0;
for (const dir of dirs) {
  const { pack, problems } = inspectPack(dir, EXAMPLE_PACK_FILES);
  const name = pack ? `${pack.info.slug} (${pack.info.name})` : dir;
  if (problems.length) {
    failed++;
    console.log(`FAIL ${name}`);
    for (const problem of problems) console.log(`  - ${problem}`);
  } else {
    console.log(`ok   ${name}: ${Object.keys(pack!.files).length} files, pack ${pack!.sha256.slice(0, 12)}`);
  }
}
process.exit(failed ? 1 : 0);
