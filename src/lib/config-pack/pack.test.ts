// The configuration pack: the bundled pack passes its checks, the pack hash is a stable version, and a
// broken pack is refused with every problem listed.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ConfigPackError, inspectPack, loadPack } from "@/lib/config-pack/pack";
import { EXAMPLE_PACK_FILES } from "@/lib/config-pack/settings";

const example = path.join(process.cwd(), "config", "packs", "example-shop");

const scratch = mkdtempSync(path.join(tmpdir(), "config-pack-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A copy of the example pack under a folder named `slug`, to change without touching the real one. */
function copyPack(slug = "example-shop"): string {
  const dir = path.join(mkdtempSync(path.join(scratch, "case-")), slug);
  cpSync(example, dir, { recursive: true });
  return dir;
}

function editJson(file: string, change: (data: Record<string, unknown>) => void): void {
  const data = JSON.parse(readFileSync(file, "utf8"));
  change(data);
  writeFileSync(file, JSON.stringify(data, null, 2));
}

describe("the example pack", () => {
  it("has no problems", () => {
    const { pack, problems } = inspectPack(example, EXAMPLE_PACK_FILES);
    assert.deepEqual(problems, []);
    assert.equal(pack?.info.slug, "example-shop");
    assert.equal(pack?.data.settings.review_threshold, 0.7);
    assert.match(pack!.sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(Object.keys(pack!.files), ["pack.json", "settings.json"]);
  });
});

describe("the pack hash", () => {
  it("is the same with CRLF line endings, and leaves the change log out", () => {
    const dir = copyPack();
    const before = loadPack(dir).sha256;
    const settings = path.join(dir, "settings.json");
    writeFileSync(settings, readFileSync(settings, "utf8").replace(/\r?\n/g, "\r\n"));
    writeFileSync(path.join(dir, "CHANGES.md"), "a new line in the log\n");
    assert.equal(loadPack(dir).sha256, before);
  });

  it("changes when a setting changes, and only that file's hash changes", () => {
    const dir = copyPack();
    const before = loadPack(dir);
    editJson(path.join(dir, "settings.json"), (settings) => {
      settings.review_threshold = 0.8;
    });
    const after = loadPack(dir);
    assert.notEqual(after.sha256, before.sha256);
    assert.notEqual(after.files["settings.json"], before.files["settings.json"]);
    assert.equal(after.files["pack.json"], before.files["pack.json"]);
  });

  it("changes when a file is added", () => {
    const dir = copyPack();
    const before = loadPack(dir).sha256;
    writeFileSync(path.join(dir, "notes.txt"), "an extra file\n");
    assert.notEqual(loadPack(dir).sha256, before);
  });
});

describe("a broken pack", () => {
  it("is refused with every problem listed", () => {
    const dir = copyPack("other-shop");
    editJson(path.join(dir, "settings.json"), (settings) => {
      settings.review_threshold = 0.3;
      settings.draft_retention_days = 2.5;
      settings.categories = ["Order", "Order"];
    });
    const text = inspectPack(dir, EXAMPLE_PACK_FILES).problems.join("\n");
    assert.match(text, /slug 'example-shop' does not match the folder name 'other-shop'/);
    assert.match(text, /settings.json: review_threshold must be between 0.5 and 0.95/);
    assert.match(text, /settings.json: draft_retention_days must be a whole number from 1 to 365/);
    assert.match(text, /settings.json: categories must not repeat a name/);
    assert.throws(() => loadPack(dir), ConfigPackError);
  });

  it("is refused when its folder or a file is missing, or a file is not JSON", () => {
    assert.match(inspectPack(path.join(scratch, "nowhere"), EXAMPLE_PACK_FILES).problems[0], /no configuration pack folder/);
    const missing = copyPack();
    rmSync(path.join(missing, "settings.json"));
    const result = inspectPack(missing, EXAMPLE_PACK_FILES);
    assert.equal(result.pack, undefined);
    assert.match(result.problems.join("\n"), /settings\.json/);

    const broken = copyPack();
    writeFileSync(path.join(broken, "pack.json"), "{ not json");
    assert.match(inspectPack(broken, EXAMPLE_PACK_FILES).problems.join("\n"), /^pack\.json: /m);
  });
});
