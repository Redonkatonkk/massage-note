import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, resolve } from "node:path";
import { APP_LOCALES } from "../apps/web/lib/locale.ts";

const root = resolve(import.meta.dirname, "..");
const target = resolve(root, "apps/cloudflare/dist");
const scratch = mkdtempSync(resolve(tmpdir(), "massage-note-cloudflare-"));
const assets = mkdtempSync(resolve(root, "apps/cloudflare/dist-build-"));
const web = resolve(scratch, "apps/web");
try {
  mkdirSync(web, { recursive: true });
  cpSync(resolve(root, "apps/web"), web, {
    recursive: true,
    filter: (source) =>
      !["node_modules", ".next", ".next-demo", ".next-cloudflare", "out"].includes(
        basename(source),
      ) &&
      !basename(source).startsWith(".env") &&
      !source.endsWith(".tsbuildinfo"),
  });
  for (const file of ["package.json", "tsconfig.base.json"])
    cpSync(resolve(root, file), resolve(scratch, file));
  for (const directory of ["node_modules", "packages", "apps/web/node_modules"])
    symlinkSync(resolve(root, directory), resolve(scratch, directory), "dir");

  const publicDirectory = resolve(web, "public");
  cpSync(publicDirectory, assets, { recursive: true });
  writeFileSync(
    resolve(assets, "_headers"),
    "/_mn-assets/:locale/_next/static/*\n  Cache-Control: public, max-age=31536000, immutable\n  X-Content-Type-Options: nosniff\n",
  );
  const publicEntries = new Set(readdirSync(publicDirectory));
  const output = resolve(web, ".next-cloudflare");
  for (const locale of APP_LOCALES) {
    rmSync(output, { recursive: true, force: true });
    execFileSync(
      process.execPath,
      [resolve(root, "apps/web/node_modules/next/dist/bin/next"), "build", "--webpack"],
      {
        cwd: web,
        stdio: "inherit",
        env: {
          ...process.env,
          NEXT_PUBLIC_API_BASE_URL: "/api/v1",
          NEXT_PUBLIC_APP_BASE_PATH: "",
          NEXT_PUBLIC_DEV_AUTH_ENABLED: "false",
          NEXT_PUBLIC_PORTFOLIO_DEMO: "false",
          NEXT_PUBLIC_REALTIME_WEBSOCKET: "true",
          MASSAGE_NOTE_STATIC_LOCALE: locale,
        },
      },
    );
    const staticFiles = resolve(output, "_next/static");
    const index = readFileSync(resolve(output, "index.html"), "utf8");
    if (
      !index.includes(`<html lang="${locale}">`) ||
      !index.includes(`/_mn-assets/${locale}/_next/static/`) ||
      !existsSync(staticFiles)
    ) {
      throw new Error(`Invalid ${locale} business export`);
    }
    const documents = resolve(assets, "_mn-pages", locale);
    mkdirSync(documents, { recursive: true });
    cpSync(staticFiles, resolve(assets, "_mn-assets", locale, "_next/static"), { recursive: true });
    for (const entry of readdirSync(output)) {
      if (entry !== "_next" && !publicEntries.has(entry)) {
        cpSync(resolve(output, entry), resolve(documents, entry), { recursive: true });
      }
    }
  }
  // The Google OAuth information page of the recovery tool keeps its approved URL on the production host.
  const pages = JSON.parse(
    execFileSync(
      "python3",
      [
        "-c",
        [
          "import json, sys; sys.path.insert(0, 'scripts/recovery')",
          "from pathlib import Path; from prepare_public_info import render_pages",
          "source = Path('docs/operations/BACKUP_PUBLIC_PAGE.md')",
          "print(json.dumps(render_pages(source.read_text(), source.with_name('BACKUP_PUBLIC_PAGE.zh-CN.md').read_text())))",
        ].join("\n"),
      ],
      { cwd: root, encoding: "utf8" },
    ),
  );
  mkdirSync(resolve(assets, "backup-info"), { recursive: true });
  for (const [name, html] of Object.entries(pages))
    writeFileSync(resolve(assets, "backup-info", name), html);

  rmSync(target, { recursive: true, force: true });
  renameSync(assets, target);
} finally {
  rmSync(scratch, { recursive: true, force: true });
  rmSync(assets, { recursive: true, force: true });
}
console.log("Cloudflare business assets: apps/cloudflare/dist");
