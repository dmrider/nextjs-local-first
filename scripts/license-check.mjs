// Fails when a production dependency (direct or not) has a licence outside the allow-list: permissive
// licences only, so the starter can be copied into any app, open or closed.
//
//   pnpm licenses:check
import { execSync } from "node:child_process";

const ALLOWED = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "CC0-1.0", "BlueOak-1.0.0", "Unlicense"]);

// Each SPDX expression must be satisfiable from the allow-list: an OR needs one allowed side, an AND both.
function allowed(expression) {
  const text = expression.replace(/[()]/g, " ").trim();
  if (/ OR /.test(text)) return text.split(/ OR /).some((part) => allowed(part));
  if (/ AND /.test(text)) return text.split(/ AND /).every((part) => allowed(part));
  return ALLOWED.has(text);
}

const report = JSON.parse(execSync("pnpm licenses list --prod --json", { encoding: "utf8" }));
let bad = 0;
for (const [licence, packages] of Object.entries(report).sort()) {
  const names = packages.map((p) => `${p.name}@${p.versions.join(",")}`);
  const ok = allowed(licence);
  if (!ok) bad += names.length;
  console.log(`${ok ? "ok  " : "FAIL"} ${licence}: ${names.join(" ")}`);
}
if (bad) {
  console.error(`${bad} package(s) with a licence outside the allow-list.`);
  process.exit(1);
}
