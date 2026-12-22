#!/usr/bin/env node
// Translation check run by scripts/lint.sh (tech spec 11.2). Exits 1 and prints file:line for each failure.
//
//   node apps/ios/scripts/check-strings.mjs
//
// 1. The generated tables match what export-web-i18n.mjs would write now (the web table, the tr keys or the servers'
//    messages changed).
// 2. Every tr("…") key has a non-empty English value in ui.en.json or ios-only.en.json, with the same format
//    placeholders; the key is one string literal without interpolation.
// 3. In UI modules (Feature*, AppFeature, MNSharedUI, MNDesignSystem), string literals with Chinese characters
//    must sit inside tr(…). Exempt: test files, #Preview blocks, and lines carrying `// i18n-ignore`.
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import {
  buildResources,
  generatedFiles,
  iosOnlyFile,
  paths,
  readStringTable,
  readWebTables,
  scanSources,
  serverMessages,
  usedKeys,
} from "./export-web-i18n.mjs";

const han = /\p{Script=Han}/u;
const uiModule = /^(Feature[A-Za-z]+|AppFeature|MNSharedUI|MNDesignSystem)$/;
const placeholder = /%(?:(\d+)\$)?[-+ #0']*(?:\d+|\*)?(?:\.(?:\d+|\*))?(hh|h|ll|l|q|L|z|t|j)?([@dDiuUxXoOfFeEgGaAcCsSp%])/g;

/** Format placeholders by argument position, e.g. `{1: "d", 2: "@"}`. `%d` and `%i` count as the same. */
function placeholders(text) {
  const found = new Map();
  let next = 1;
  for (const match of text.matchAll(placeholder)) {
    if (match[3] === "%") continue;
    const position = match[1] ? Number(match[1]) : next++;
    found.set(position, `${match[2] ?? ""}${match[3] === "i" ? "d" : match[3]}`);
  }
  return [...found].sort(([left], [right]) => left - right).map(([position, type]) => `${position}:${type}`).join(" ");
}

const where = (path, line) => `${relative(process.cwd(), path)}:${line}`;
const show = (text) => JSON.stringify(text.length > 60 ? `${text.slice(0, 60)}…` : text);

const failures = [];
const resourcePath = (name) => resolve(paths.resources, name);
const files = scanSources();
const keys = usedKeys(files);

const expected = buildResources({
  web: readWebTables(),
  keys,
  messages: serverMessages(),
  iosOnly: readStringTable(resourcePath(iosOnlyFile)),
}).files;
for (const name of generatedFiles) {
  let current = "";
  try {
    current = readFileSync(resourcePath(name), "utf8");
  } catch {}
  if (current !== expected[name]) {
    failures.push(`${relative(process.cwd(), resourcePath(name))}: out of date; run node apps/ios/scripts/export-web-i18n.mjs`);
  }
}

const ui = readStringTable(resourcePath("ui.en.json"));
const iosOnly = readStringTable(resourcePath(iosOnlyFile));
let checkedUIFiles = 0;
for (const file of files) {
  for (const call of file.calls) {
    if (call.problem) {
      failures.push(`${where(file.path, call.line)}: tr(${show(call.key ?? "")}): ${call.problem}`);
      continue;
    }
    if (call.key === undefined) continue;
    const english = ui.get(call.key) || iosOnly.get(call.key);
    if (!english) {
      failures.push(`${where(file.path, call.line)}: no English for tr(${show(call.key)}); run export-web-i18n.mjs, then fill ${iosOnlyFile}`);
    } else if ((call.hasArguments || placeholders(call.key)) && placeholders(call.key) !== placeholders(english)) {
      failures.push(`${where(file.path, call.line)}: tr(${show(call.key)}) and its English ${show(english)} use different placeholders`);
    }
  }

  if (!uiModule.test(file.module) || /Tests\.swift$/.test(file.path)) continue;
  checkedUIFiles++;
  const lines = file.source.split("\n");
  for (const literal of file.literals) {
    if (literal.inTr || literal.inPreview || !han.test(literal.text)) continue;
    if (lines[literal.line - 1]?.includes("// i18n-ignore")) continue;
    failures.push(`${where(file.path, literal.line)}: Chinese text outside tr(): ${show(literal.text)}`);
  }
}

if (failures.length) {
  console.error(failures.join("\n"));
  console.error(`\ncheck-strings: ${failures.length} problem${failures.length === 1 ? "" : "s"}.`);
  process.exit(1);
}
console.log(`check-strings: ${keys.size} tr keys have English; ${checkedUIFiles} UI files have no Chinese outside tr().`);
