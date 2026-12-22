#!/usr/bin/env node
// Generates the English tables of MNStrings from the web's translation table (tech spec 11.2).
//
//   node apps/ios/scripts/export-web-i18n.mjs
//
// Reads apps/web/lib/i18n.ts with the TypeScript compiler API (the file is never modified), collects every
// tr("…") key in apps/ios/Packages/*/Sources and every Chinese string in the two servers' sources, and writes into
// Sources/MNStrings/Resources:
//   ui.en.json             the web's English for the keys the app uses and for the messages the servers send
//   api-errors.en.json     API_ERROR_ENGLISH
//   catalog-names.en.json  CATALOG_NAME_TRANSLATIONS
//   catalog-parts.en.json  CATALOG_NAME_PARTS as [chinese, english] pairs, in the web's replacement order
// Keys the web table lacks are added to the hand-written ios-only.en.json with "" and listed, so someone fills
// them in. Output is sorted and only rewritten when it changes, so running it twice changes nothing.
// check-strings.mjs imports the helpers below.
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const iosRoot = resolve(import.meta.dirname, "..");
const repoRoot = resolve(iosRoot, "../..");

export const paths = {
  webI18n: resolve(repoRoot, "apps/web/lib/i18n.ts"),
  servers: [resolve(repoRoot, "apps/cloudflare/src"), resolve(repoRoot, "apps/api/src")],
  packages: resolve(iosRoot, "Packages"),
  resources: resolve(iosRoot, "Packages/MassageNoteKit/Sources/MNStrings/Resources"),
};

/** The constants in apps/web/lib/i18n.ts. Change a name here if the web renames its table. */
const webTableNames = {
  ui: "ENGLISH_TRANSLATIONS",
  apiErrors: "API_ERROR_ENGLISH",
  catalogNames: "CATALOG_NAME_TRANSLATIONS",
  catalogParts: "CATALOG_NAME_PARTS",
};

export const generatedFiles = ["ui.en.json", "api-errors.en.json", "catalog-names.en.json", "catalog-parts.en.json"];
export const iosOnlyFile = "ios-only.en.json";

// ---------------------------------------------------------------------------------------------------------------
// The web tables

function sourceError(node, message) {
  const file = node.getSourceFile();
  const { line } = file.getLineAndCharacterOfPosition(node.getStart());
  return new Error(`${relative(repoRoot, file.fileName)}:${line + 1}: ${message}`);
}

function unwrap(node) {
  let current = node;
  while (
    current &&
    (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

function stringValue(node) {
  const value = unwrap(node);
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text;
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return stringValue(value.left) + stringValue(value.right);
  }
  throw sourceError(node, `expected a string literal, found ${node.getText().slice(0, 60)}`);
}

function propertyKey(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  if (ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) return stringValue(name.expression);
  throw sourceError(name, "unsupported property name");
}

function mergeObject(table, node) {
  const object = unwrap(node);
  if (!ts.isObjectLiteralExpression(object)) throw sourceError(node, "expected an object literal");
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) throw sourceError(property, "expected `\"key\": \"value\"`");
    table.set(propertyKey(property.name), stringValue(property.initializer));
  }
}

function pairs(node) {
  const array = unwrap(node);
  if (!ts.isArrayLiteralExpression(array)) throw sourceError(node, "expected an array literal");
  return array.elements.map((element) => {
    const pair = unwrap(element);
    if (!ts.isArrayLiteralExpression(pair) || pair.elements.length !== 2) {
      throw sourceError(element, "expected a [chinese, english] pair");
    }
    return [stringValue(pair.elements[0]), stringValue(pair.elements[1])];
  });
}

/**
 * The four tables of apps/web/lib/i18n.ts, in source order. Later entries win, as in JavaScript, including the
 * `Object.assign(ENGLISH_TRANSLATIONS, {…})` blocks that extend the main table.
 */
export function readWebTables(file = paths.webI18n) {
  const tree = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const objects = new Map();
  let catalogParts;
  const objectNames = new Set([webTableNames.ui, webTableNames.apiErrors, webTableNames.catalogNames]);
  for (const statement of tree.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const name = declaration.name.getText();
        if (objectNames.has(name)) {
          const table = new Map();
          mergeObject(table, declaration.initializer);
          objects.set(name, table);
        } else if (name === webTableNames.catalogParts) {
          catalogParts = pairs(declaration.initializer);
        }
      }
    } else if (ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression)) {
      const call = statement.expression;
      const [target, ...sources] = call.arguments;
      if (call.expression.getText() !== "Object.assign" || !target) continue;
      const table = objects.get(target.getText());
      if (table) for (const source of sources) mergeObject(table, source);
    }
  }
  for (const name of objectNames) {
    if (!objects.has(name)) throw new Error(`${name} not found in ${relative(repoRoot, file)}; update webTableNames`);
  }
  if (!catalogParts) {
    throw new Error(`${webTableNames.catalogParts} not found in ${relative(repoRoot, file)}; update webTableNames`);
  }
  return {
    ui: objects.get(webTableNames.ui),
    apiErrors: objects.get(webTableNames.apiErrors),
    catalogNames: objects.get(webTableNames.catalogNames),
    catalogParts,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Swift sources

const identifierPart = /[\p{L}\p{N}_]/u;
const escapes = { n: "\n", t: "\t", r: "\r", 0: "\0", '"': '"', "'": "'", "\\": "\\" };

/** Applies multi-line indentation stripping and escapes to the text between a literal's delimiters. */
function decodeLiteral(raw, multiline) {
  let text = raw;
  if (multiline) {
    const lines = text.split("\n");
    lines.shift();
    const indent = /^[ \t]*/.exec(lines.pop() ?? "")[0];
    text = lines.map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart())).join("\n");
    text = text.replace(/(?<!\\)((?:\\\\)*)\\[ \t]*\n/g, "$1");
  }
  return text.replace(/\\(u\{([0-9A-Fa-f]+)\}|[\s\S])/gu, (_match, escape, hex) =>
    hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : (escapes[escape] ?? escape),
  );
}

/**
 * Lexes one Swift file. Returns every `tr(` call (with its key when the first argument is a single string literal)
 * and every string literal (with whether it sits inside a `tr(` call or a `#Preview` block). Comments are skipped.
 * Interpolations are lexed as code; an interpolated literal is marked so callers can reject it as a key.
 */
export function scanSwift(source) {
  const calls = [];
  const literals = [];
  const stack = [];
  let index = 0;
  let line = 1;
  let previous = "";
  let previewPending = false;
  let trArgument = null;

  const inside = (flag) => stack.some((entry) => entry[flag]);

  function settleTrArgument(text, closed) {
    if (!trArgument) return;
    const { call, entry, state } = trArgument;
    if (state === "first") {
      call.dynamic = true;
    } else if (closed === entry || (text === "," && stack.at(-1) === entry)) {
      call.hasArguments = text === ",";
    } else {
      call.problem = "the key must be one string literal";
    }
    trArgument = null;
  }

  function token(text, closed) {
    settleTrArgument(text, closed);
    previous = text;
  }

  function open(character, flags = {}) {
    const entry = { character, ...flags };
    if (previewPending) entry.preview = true;
    if (character === "{") previewPending = false;
    stack.push(entry);
    return entry;
  }

  function skipLineComment() {
    while (index < source.length && source[index] !== "\n") index++;
  }

  function skipBlockComment() {
    let depth = 0;
    while (index < source.length) {
      if (source.startsWith("/*", index)) {
        depth++;
        index += 2;
      } else if (source.startsWith("*/", index)) {
        depth--;
        index += 2;
        if (depth === 0) return;
      } else {
        if (source[index] === "\n") line++;
        index++;
      }
    }
  }

  function lexString() {
    const startLine = line;
    let hashes = 0;
    while (source[index] === "#") {
      hashes++;
      index++;
    }
    const delimiterHashes = "#".repeat(hashes);
    const multiline = source.startsWith('"""', index);
    const quote = multiline ? '"""' : '"';
    index += quote.length;
    let raw = "";
    let interpolated = false;
    while (index < source.length) {
      if (source.startsWith(quote + delimiterHashes, index)) {
        index += quote.length + hashes;
        break;
      }
      const character = source[index];
      if (character === "\\") {
        if (!source.startsWith(delimiterHashes, index + 1)) {
          raw += "\\\\";
          index++;
          continue;
        }
        const escaped = index + 1 + hashes;
        if (source[escaped] === "(") {
          interpolated = true;
          raw += "￼";
          index = escaped + 1;
          stack.push({ character: "(", interpolation: true });
          lexCode(true);
          continue;
        }
        raw += `\\${source[escaped] ?? ""}`;
        if (source[escaped] === "\n") line++;
        index = escaped + 1;
        continue;
      }
      if (character === "\n") {
        if (!multiline) break;
        line++;
      }
      raw += character;
      index++;
    }
    return { line: startLine, text: decodeLiteral(raw, multiline), interpolated };
  }

  function literal() {
    const pending = trArgument;
    trArgument = null;
    const value = lexString();
    literals.push({ ...value, inTr: inside("tr"), inPreview: inside("preview") });
    if (pending?.state === "first" && stack.at(-1) === pending.entry) {
      pending.call.key = value.text;
      if (value.interpolated) pending.call.problem = "the key uses string interpolation; use %@ or %d placeholders";
      trArgument = { ...pending, state: "after" };
    } else if (pending) {
      trArgument = pending;
      settleTrArgument("literal");
    }
    previous = "literal";
  }

  function identifier() {
    const start = index;
    if (source[index] === "`") {
      index = source.indexOf("`", index + 1) + 1 || source.length;
    } else {
      while (index < source.length && identifierPart.test(source[index])) index++;
    }
    return source.slice(start, index);
  }

  function lexCode(untilInterpolationEnds) {
    while (index < source.length) {
      const character = source[index];
      if (character === "\n") {
        line++;
        index++;
      } else if (character === " " || character === "\t" || character === "\r") {
        index++;
      } else if (source.startsWith("//", index)) {
        skipLineComment();
      } else if (source.startsWith("/*", index)) {
        skipBlockComment();
      } else if (character === '"' || (character === "#" && /^#+"/.test(source.slice(index, index + 8)))) {
        literal();
      } else if (character === "#" && /^#+\//.test(source.slice(index, index + 8))) {
        const hashes = /^#+/.exec(source.slice(index))[0];
        const end = source.indexOf(`/${hashes}`, index + hashes.length + 1);
        const stop = end < 0 ? source.length : end + hashes.length + 1;
        line += source.slice(index, stop).split("\n").length - 1;
        index = stop;
        token("regex");
      } else if (character === "#") {
        index++;
        const directive = `#${identifier()}`;
        if (directive === "#Preview") previewPending = true;
        token(directive);
      } else if (character === "`" || identifierPart.test(character)) {
        const word = identifier();
        const call = word === "tr" && previous !== "." && previous !== "func" && /^[ \t]*\(/.exec(source.slice(index));
        if (call) {
          settleTrArgument(word);
          index += call[0].length;
          const record = { line };
          calls.push(record);
          trArgument = { call: record, entry: open("(", { tr: true }), state: "first" };
          previous = "(";
        } else {
          token(word);
        }
      } else if (character === "(" || character === "[" || character === "{") {
        index++;
        token(character);
        open(character);
      } else if (character === ")" || character === "]" || character === "}") {
        index++;
        const closed = stack.pop();
        token(character, closed);
        if (closed?.interpolation && untilInterpolationEnds) return;
      } else {
        index++;
        token(character);
      }
    }
  }

  lexCode(false);
  if (trArgument) settleTrArgument("");
  return { calls, literals };
}

/** Every Swift file under apps/ios/Packages/*\/Sources, sorted, with its scan. Tests are not scanned. */
export function scanSources(packagesDir = paths.packages) {
  return globSync("*/Sources/**/*.swift", { cwd: packagesDir })
    .sort()
    .map((path) => {
      const absolute = resolve(packagesDir, path);
      const source = readFileSync(absolute, "utf8");
      return { path: absolute, module: path.split("/")[2], source, ...scanSwift(source) };
    });
}

/** tr keys in first-use order, each with where it is first used. */
export function usedKeys(files) {
  const keys = new Map();
  for (const file of files) {
    for (const call of file.calls) {
      if (call.key !== undefined && !call.problem && !keys.has(call.key)) keys.set(call.key, `${file.path}:${call.line}`);
    }
  }
  return keys;
}

/**
 * Every plain Chinese string literal in the servers' sources. An error's `messageZh` is one of them, and
 * `MNStrings.apiErrorMessage` looks it up when `API_ERROR_ENGLISH` has no entry for the code. Templates with values in
 * them cannot be looked up and are left out.
 */
export function serverMessages(directories = paths.servers) {
  const messages = new Set();
  for (const directory of directories) {
    for (const file of globSync("**/*.{ts,mts}", { cwd: directory })) {
      for (const match of readFileSync(resolve(directory, file), "utf8").matchAll(/"([^"\\\n]*\p{Script=Han}[^"\\\n]*)"/gu)) {
        messages.add(match[1]);
      }
    }
  }
  return messages;
}

// ---------------------------------------------------------------------------------------------------------------
// Tables

/** Reads a `{ "key": "value" }` resource as a Map; a missing file is empty. */
export function readStringTable(file) {
  if (!existsSync(file)) return new Map();
  const table = JSON.parse(readFileSync(file, "utf8"));
  for (const [key, value] of Object.entries(table)) {
    if (typeof value !== "string") throw new Error(`${relative(repoRoot, file)}: the value of "${key}" is not a string`);
  }
  return new Map(Object.entries(table));
}

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Pretty JSON with keys sorted by UTF-16 code units, one entry per line. */
export function jsonObject(table) {
  const entries = [...table].sort(([left], [right]) => compare(left, right));
  if (!entries.length) return "{}\n";
  return `{\n${entries.map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n")}\n}\n`;
}

function jsonPairs(list) {
  if (!list.length) return "[]\n";
  return `[\n${list.map(([zh, en]) => `  [${JSON.stringify(zh)}, ${JSON.stringify(en)}]`).join(",\n")}\n]\n`;
}

/**
 * The content of every resource file for the given keys. `messages` are the server's texts; only those the web
 * translates are exported. `iosOnly` is the current hand-written table: missing keys
 * are added with "", and "" placeholders for keys that are gone or now in the web table are dropped. Filled-in
 * entries are never removed (a dynamic `tr(value)` may need them); `unused` lists them for a person to review.
 */
export function buildResources({ web, keys, messages, iosOnly }) {
  const ui = new Map();
  const nextIosOnly = new Map(iosOnly);
  const added = [];
  for (const [key, where] of keys) {
    if (web.ui.has(key)) {
      ui.set(key, web.ui.get(key));
    } else if (!nextIosOnly.has(key)) {
      nextIosOnly.set(key, "");
      added.push([key, where]);
    }
  }
  for (const message of messages) {
    if (web.ui.has(message)) ui.set(message, web.ui.get(message));
  }
  const dropped = [];
  for (const [key, value] of nextIosOnly) {
    if (value === "" && (!keys.has(key) || web.ui.has(key))) {
      nextIosOnly.delete(key);
      dropped.push(key);
    }
  }
  const untranslated = [...keys].filter(([key]) => !web.ui.has(key) && nextIosOnly.get(key) === "");
  const shadowed = [...iosOnly.keys()].filter((key) => iosOnly.get(key) !== "" && ui.has(key));
  // tr("%d 笔", 1) looks up "1 笔" first (Translate.swift), so the singular of a used count text is in use.
  const singulars = new Set([...keys.keys()].filter((key) => key.includes("%d")).map((key) => key.replaceAll("%d", "1")));
  const unused = [...nextIosOnly.keys()].filter((key) => !keys.has(key) && !singulars.has(key) && !messages.has(key));
  return {
    files: {
      "ui.en.json": jsonObject(ui),
      [iosOnlyFile]: jsonObject(nextIosOnly),
      "api-errors.en.json": jsonObject(web.apiErrors),
      "catalog-names.en.json": jsonObject(web.catalogNames),
      "catalog-parts.en.json": jsonPairs(web.catalogParts),
    },
    added,
    dropped,
    untranslated,
    shadowed,
    unused,
  };
}

// ---------------------------------------------------------------------------------------------------------------

function main() {
  const web = readWebTables();
  const files = scanSources();
  const keys = usedKeys(files);
  const iosOnly = readStringTable(resolve(paths.resources, iosOnlyFile));
  const result = buildResources({ web, keys, messages: serverMessages(), iosOnly });

  for (const [name, content] of Object.entries(result.files)) {
    const file = resolve(paths.resources, name);
    const changed = !existsSync(file) || readFileSync(file, "utf8") !== content;
    if (changed) writeFileSync(file, content);
    console.log(`${changed ? "updated  " : "unchanged"} ${relative(repoRoot, file)}`);
  }
  const fromWeb = keys.size - [...keys.keys()].filter((key) => !web.ui.has(key)).length;
  console.log(`${keys.size} tr keys: ${fromWeb} from the web table, ${keys.size - fromWeb} in ${iosOnlyFile}.`);
  for (const key of result.dropped) console.log(`removed empty placeholder: ${JSON.stringify(key)}`);
  for (const key of result.shadowed) {
    console.log(`note: ${iosOnlyFile} also has ${JSON.stringify(key)}; ui.en.json wins, so remove it there.`);
  }
  for (const key of result.unused) {
    console.log(`note: no tr("…") literal uses ${JSON.stringify(key)} in ${iosOnlyFile}; remove it unless a dynamic tr() needs it.`);
  }
  if (result.untranslated.length) {
    console.log(`\nNeeds English in ${relative(repoRoot, resolve(paths.resources, iosOnlyFile))}:`);
    for (const [key, where] of result.untranslated) console.log(`  ${JSON.stringify(key)}  (${relative(process.cwd(), where)})`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
