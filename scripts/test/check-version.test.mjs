import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, glob, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";

test("rejects mixed image defaults, version prefixes and a changelog with only a historical match", async (t) => {
  const root = resolve(import.meta.dirname, "../..");
  const dir = await mkdtemp(resolve(tmpdir(), "massage-note-version-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = "scripts/check-version.mjs";
  const patterns = [
    script,
    "VERSION",
    "package.json",
    "apps/*/package.json",
    "packages/*/package.json",
    "README*.md",
    "CHANGELOG*.md",
    "docs/engineering/*.md",
    "docs/product/*.md",
    "docs/operations/NAS_DEPLOYMENT*.md",
  ];
  for await (const file of glob(patterns, { cwd: root })) {
    await mkdir(resolve(dir, file, ".."), { recursive: true });
    await copyFile(resolve(root, file), resolve(dir, file));
  }
  const version = (await readFile(resolve(dir, "VERSION"), "utf8")).trim();
  const stale = version + "0";
  await writeFile(
    resolve(dir, "Dockerfile"),
    `ARG APP_VERSION=${version}\nARG APP_VERSION=${stale}\n`,
  );
  await writeFile(
    resolve(dir, "docker-compose.nas.yml"),
    [stale, version]
      .map((tag) => `  image: repo/app:\${MASSAGE_NOTE_IMAGE_TAG:-${tag}}`)
      .join("\n"),
  );
  await writeFile(resolve(dir, ".env.nas.example"), `MASSAGE_NOTE_IMAGE_TAG=${stale}\n`);
  await writeFile(resolve(dir, "CHANGELOG.md"), `## ${stale}\n## ${version}\n`);
  const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 1);
  for (const file of ["Dockerfile", "docker-compose.nas.yml", ".env.nas.example", "CHANGELOG.md"]) {
    assert.ok(
      result.stderr.includes(file + ": " + stale) ||
        result.stderr.includes(file + ": " + version + ", " + stale),
      result.stderr,
    );
  }
});
