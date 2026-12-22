import {
  storeBackupSchema,
  storeBackupTables,
} from "../../../packages/contracts/src/store-data.ts";
import { ApiHttpError, readForm } from "./api-http.mts";

// Express parses the two import routes with `json({ limit: "51mb" })`; the file
// itself is limited to 50 MiB after parsing by `validateBackup`.
export const importBodyLimit = 51 * 1024 * 1024;

// The Workers Free plan allows 10 ms of CPU per request. Parsing, validating and fingerprinting a store file takes
// about 11 ms per 400 KB, so the Worker handles small stores only; larger stores rely on the nightly NAS backup and
// the transfer tool (docs/operations/CLOUDFLARE.md).
export const workerStoreFileLimit = 256 * 1024;
export const workerStoreRowLimit = 1_500;

export function storeTooLarge(): never {
  throw new ApiHttpError(
    413,
    "STORE_DATA_TOO_LARGE",
    "店铺数据超出 Cloudflare 免费版单次请求的处理能力。完整备份由 NAS 每晚自动生成；如需导入或导出，请联系维护者使用迁移工具。",
  );
}

function oversized() {
  return new ApiHttpError(413, "REQUEST_BODY_TOO_LARGE", "请求文件过大，导入文件不能超过 50 MiB");
}

function invalidJson() {
  return new ApiHttpError(400, "INVALID_JSON_BODY", "请求内容格式不正确，请检查 JSON 文件");
}

/** Reads an import request like the NAS body parser, without buffering more than the limit. */
export async function readImportBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  // Only JSON receives the large limit; form bodies keep the ordinary 100 KiB parser.
  if (contentType !== "application/json") return readForm(request);
  if (Number(request.headers.get("Content-Length")) > importBodyLimit) throw oversized();
  if (!request.body) return {};
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > importBodyLimit) {
        await reader.cancel();
        throw oversized();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (length === 0) return {};
  if (length > workerStoreFileLimit) storeTooLarge();
  const decoder = new TextDecoder();
  let text = "";
  for (const chunk of chunks) text += decoder.decode(chunk, { stream: true });
  text += decoder.decode();
  // body-parser's strict mode accepts only an object or an array.
  const first = /\S/.exec(text)?.[0];
  if (first !== "{" && first !== "[") throw invalidJson();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw invalidJson();
  }
}

type ParseResult = ReturnType<typeof storeBackupSchema.safeParse>;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const hasOwn = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

/**
 * True when Zod would accept every backup row unchanged: parsed JSON with finite numbers, plain
 * objects (no own `__proto__` or `constructor` keys, which Zod treats specially), rows that are
 * objects, and no value deeper than the 50 levels the backup schema allows.
 */
function rowsNeedNoParsing(backup: Record<string, unknown>) {
  const stack: Array<[unknown, number]> = [[backup, 0]];
  while (stack.length) {
    const [value, depth] = stack.pop()!;
    if (depth > 50) return false;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) return false;
      continue;
    }
    if (!value || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (const entry of value) stack.push([entry, depth + 1]);
      continue;
    }
    if (hasOwn(value, "__proto__") || hasOwn(value, "constructor")) return false;
    for (const key in value) stack.push([(value as Record<string, unknown>)[key], depth + 1]);
  }
  const data = backup.data;
  if (!isRecord(data) || !isRecord(data.tables)) return false;
  for (const rows of Object.values(data.tables))
    if (Array.isArray(rows) && !rows.every(isRecord)) return false;
  return true;
}

/** The backup with each table replaced by an empty list, so Zod checks only the envelope. */
function envelope(backup: Record<string, unknown>) {
  const data = backup.data as Record<string, unknown>;
  const tables = Object.fromEntries(
    Object.entries(data.tables as Record<string, unknown>).map(([key, rows]) => [
      key,
      Array.isArray(rows) ? [] : rows,
    ]),
  );
  return { ...backup, data: { ...data, tables } };
}

function withRows<T extends { data: { tables: Record<string, unknown> } }>(
  parsed: T,
  backup: Record<string, unknown>,
) {
  const tables = (backup.data as { tables: Record<string, unknown> }).tables;
  // Zod emits an enum-keyed record in enum order.
  parsed.data.tables = Object.fromEntries(storeBackupTables.map((table) => [table, tables[table]]));
  return parsed;
}

/**
 * Exactly `storeBackupSchema.safeParse`, but rows that are already valid JSON objects are kept
 * instead of being copied value by value. Invalid input falls back to Zod for identical errors.
 */
export function parseStoreBackup(input: unknown): ParseResult {
  if (isRecord(input) && rowsNeedNoParsing(input)) {
    const parsed = storeBackupSchema.safeParse(envelope(input));
    if (parsed.success) return { ...parsed, data: withRows(parsed.data, input) };
  }
  return storeBackupSchema.safeParse(input);
}

interface BodySchema<T> {
  safeParse(value: unknown):
    | { success: true; data: T }
    | {
        success: false;
        error: { issues: ReadonlyArray<{ path: PropertyKey[]; message: string }> };
      };
}

/** Parses an import request body like its Zod schema, with the fast backup path above. */
export function parseImportBody<
  T extends { backup: { data: { tables: Record<string, unknown> } } },
>(schema: BodySchema<T>, body: unknown) {
  if (
    isRecord(body) &&
    !hasOwn(body, "__proto__") &&
    isRecord(body.backup) &&
    rowsNeedNoParsing(body.backup)
  ) {
    const parsed = schema.safeParse({ ...body, backup: envelope(body.backup) });
    if (parsed.success) {
      withRows(parsed.data.backup, body.backup);
      return parsed;
    }
  }
  return schema.safeParse(body);
}
