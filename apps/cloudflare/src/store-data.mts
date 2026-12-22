import apiPackage from "../../api/package.json" with { type: "json" };
import {
  anonymizeSteps,
  canonicalJson,
  remapBackupData,
  runHashingAsync,
  sealSteps,
  validateSteps,
  type BackupRuntime,
} from "../../api/src/store-data/store-backup-values.ts";
import { idempotencyKeySchema, uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  storeBackupModeSchema,
  storeBackupTables,
  storeImportConfirmSchema,
  storeImportPreviewSchema,
  type BackupRow,
  type StoreBackup,
  type StoreBackupMode,
  type StoreImportPreview,
} from "../../../packages/contracts/src/store-data.ts";
import { ApiHttpError, apiResponse, readQuery, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import { writeEpoch } from "./identity-d1.mts";
import { writeAsStoreMember } from "./store-command.mts";
import {
  parseImportBody,
  parseStoreBackup,
  readImportBody,
  storeTooLarge,
  workerStoreRowLimit,
} from "./store-data-body.mts";
import {
  backupModel,
  backupSchema,
  captureStatements,
  captureStore,
  deleteStoreRows,
  insertRows,
  readCapture,
  storeDataMarkerSql,
  updateRow,
} from "./store-data-d1.mts";
import { loadStoreActor, type StoreActor, type StoreScope } from "./store-scope.mts";

const appVersion = apiPackage.version;
const previewTtl = 10 * 60 * 1000;
const encoder = new TextEncoder();

function invalidBackup(detail: string): never {
  throw new ApiHttpError(400, "STORE_BACKUP_INVALID", `数据文件校验失败：${detail}`);
}

function conflict(code: string, messageZh: string): never {
  throw new ApiHttpError(409, code, messageZh);
}

const importFailed: () => never = () =>
  conflict("STORE_IMPORT_FAILED", "导入未完成，原有数据已保留。请检查文件或稍后重新预览");
const previewExpired: () => never = () =>
  conflict("STORE_IMPORT_PREVIEW_EXPIRED", "导入预览已过期，请重新校验文件");
const dataChanged: () => never = () =>
  conflict("STORE_IMPORT_DATA_CHANGED", "店铺数据已变化，请重新校验并下载覆盖前备份");

async function digest(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

const runtime: BackupRuntime = {
  schema: backupSchema,
  invalid: invalidBackup,
  parse: parseStoreBackup,
};
const checksum = (value: unknown) => digest(canonicalJson(value));
const validateBackup = (input: unknown, sealed = false) =>
  runHashingAsync(validateSteps(runtime, input, sealed), digest);

async function makeBackup(data: StoreBackup["data"], mode: StoreBackupMode) {
  const dates = storeBackupTables
    .flatMap((table) =>
      data.tables[table].flatMap((row) =>
        typeof row.businessDate === "string" ? [row.businessDate.slice(0, 10)] : [],
      ),
    )
    .sort();
  const full = await runHashingAsync(
    sealSteps({
      format: "massage-note-store",
      formatVersion: 1,
      appVersion,
      mode: "full",
      exportedAt: new Date().toISOString(),
      source: {
        storeName: String(data.store.name),
        storeCode: String(data.store.storeCode),
        dateFrom: dates[0] ?? null,
        dateTo: dates.at(-1) ?? null,
      },
      data,
    }),
    digest,
  );
  const backup =
    mode === "anonymized" ? await runHashingAsync(anonymizeSteps(runtime, full), digest) : full;
  // The NAS validates its own export too; the checksum it would recompute is the one just sealed.
  return validateBackup(backup, true);
}

/**
 * The NAS checks the session before the route parameters and the body, and store access after them. The account and
 * its membership are read together here; `ownerScope` judges the membership after the route's validations.
 */
function authenticate(context: ApiContext) {
  return loadStoreActor(context);
}

function ownerScope(actor: StoreActor) {
  const scope = actor.scope();
  if (scope.role !== "OWNER")
    throw new ApiHttpError(403, "STORE_DATA_OWNER_REQUIRED", "只有店长可以导入或导出店铺数据");
  return scope;
}

interface PreviewRow {
  id: string;
  checksum: string;
  target_fingerprint: string;
  expires_at: string;
  recovery_downloaded_at: string | null;
  idempotency_key: string | null;
  result_json: string | null;
}

function readPreview(database: D1Database, scope: StoreScope, previewId: string) {
  return database
    .prepare(
      `SELECT id, checksum, target_fingerprint, expires_at, recovery_downloaded_at, idempotency_key, result_json
    FROM store_data_import_previews WHERE id = ? AND store_id = ? AND user_id = ?`,
    )
    .bind(previewId, scope.storeId, scope.actorId);
}

const expired = (preview: PreviewRow) => Date.parse(preview.expires_at) <= Date.now();

export async function exportStoreData(context: ApiContext): Promise<Response> {
  const actor = await authenticate(context);
  validate(uuidSchema.safeParse(context.params.storeId));
  const query = readQuery(context.request);
  const mode = validate(storeBackupModeSchema.safeParse(query.mode));
  const previewId =
    query.previewId === undefined ? undefined : validate(uuidSchema.safeParse(query.previewId));
  const scope = ownerScope(actor);
  const { database } = context;
  const rows = await database
    .prepare(
      `SELECT (SELECT count(*) FROM work_records WHERE store_id = ?1) + (SELECT count(*) FROM audit_logs WHERE store_id = ?1)
    + (SELECT count(*) FROM gift_card_sales WHERE store_id = ?1) + (SELECT count(*) FROM lost_customers WHERE store_id = ?1)
    + (SELECT count(*) FROM cash_adjustments WHERE store_id = ?1)
    + (SELECT count(*) FROM domain_outbox WHERE store_id = ?1) + (SELECT count(*) FROM idempotency_requests WHERE store_id = ?1) AS total`,
    )
    .bind(scope.storeId)
    .first<number>("total");
  if ((rows ?? 0) > workerStoreRowLimit) storeTooLarge();
  const statements = captureStatements(database, scope.storeId);
  const results = await database.batch([
    ...statements,
    ...(previewId ? [readPreview(database, scope, previewId)] : []),
  ]);
  const preview = previewId ? (results.pop()!.results[0] as PreviewRow | undefined) : undefined;
  const { data } = readCapture(results);
  if (previewId) {
    if (mode !== "full") invalidBackup("覆盖前备份必须使用完整模式");
    if (!preview || expired(preview) || preview.result_json) previewExpired();
    if ((await checksum(data)) !== preview.target_fingerprint) dataChanged();
  }
  const backup = await makeBackup(data, mode);
  if (previewId) {
    const epoch = await writeEpoch(database);
    const written = await writeAsStoreMember(database, scope, epoch, [
      database
        .prepare(
          "UPDATE store_data_import_previews SET recovery_downloaded_at = ? WHERE id = ? AND result_json IS NULL",
        )
        .bind(new Date().toISOString(), previewId),
      database.prepare(
        "INSERT INTO command_preconditions (kind, ok) VALUES ('version', changes() = 1)",
      ),
    ]);
    if (!written) previewExpired();
  }
  const code = backup.mode === "anonymized" ? "demo" : backup.source.storeCode;
  return new Response(JSON.stringify(backup), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="massage-note-${code}-${backup.mode}-${backup.exportedAt.replace(/[:.]/g, "-")}.json"`,
    },
  });
}

export async function previewStoreImport(context: ApiContext): Promise<Response> {
  const body = await readImportBody(context.request);
  const actor = await authenticate(context);
  validate(uuidSchema.safeParse(context.params.storeId));
  const input = validate(parseImportBody(storeImportPreviewSchema, body));
  const scope = ownerScope(actor);
  const backup = await validateBackup(input.backup);
  const { database } = context;
  const current = await captureStore(database, scope.storeId);
  const targetFingerprint = await checksum(current.data);
  const epoch = await writeEpoch(database);
  const now = Date.now();
  const previewId = crypto.randomUUID();
  const expiresAt = new Date(now + previewTtl).toISOString();
  await writeAsStoreMember(database, scope, epoch, [
    database
      .prepare("DELETE FROM store_data_import_previews WHERE expires_at < ?")
      .bind(new Date(now - 24 * 60 * 60 * 1000).toISOString()),
    database
      .prepare(
        `INSERT INTO store_data_import_previews (id, store_id, user_id, checksum, target_fingerprint, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(previewId, scope.storeId, scope.actorId, backup.checksum, targetFingerprint, expiresAt),
  ]);
  const preview: StoreImportPreview = {
    previewId,
    expiresAt,
    targetName: String(current.data.store.name),
    targetFingerprint,
    source: backup.source,
    mode: backup.mode,
    counts: Object.fromEntries(
      storeBackupTables.map((table) => [table, backup.data.tables[table].length]),
    ) as StoreImportPreview["counts"],
  };
  return apiResponse(preview, 201);
}

/** PostgreSQL returns stored JSONB objects with keys ordered by length, then bytes. */
function jsonbOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(jsonbOrder);
  if (!value || typeof value !== "object") return value;
  const size = (key: string) => encoder.encode(key).byteLength;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => size(a) - size(b) || (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => [key, jsonbOrder(entry)]),
  );
}

function replay(preview: PreviewRow, key: string, requestHash: string) {
  const stored = JSON.parse(preview.result_json!) as unknown;
  if (
    preview.idempotency_key !== key ||
    !stored ||
    typeof stored !== "object" ||
    Array.isArray(stored) ||
    (stored as { requestHash?: unknown }).requestHash !== requestHash
  ) {
    conflict("STORE_IMPORT_ALREADY_COMPLETED", "这次导入已经完成，请刷新页面");
  }
  return apiResponse(jsonbOrder((stored as { result: object }).result) as object, 201);
}

const storeImportExcluded = [
  "id",
  "storeCode",
  "ownerMembershipId",
  "createdAt",
  "status",
  "deletedAt",
  "deletedBy",
  "deleteReason",
];

function replaceStatements(
  context: ApiContext,
  scope: StoreScope,
  now: string,
  current: StoreBackup["data"],
  data: StoreBackup["data"],
  source: StoreBackup,
  ownerVersion: number,
) {
  const { database } = context;
  const storeId = scope.storeId;
  const ownerId = scope.id;
  const statements: D1PreparedStatement[] = [
    database.prepare("DELETE FROM dispatch_sms_settings WHERE store_id = ?").bind(storeId),
    database
      .prepare(
        `UPDATE dispatch_sms_deliveries SET status = 'CANCELLED', last_error_code = 'SETTINGS_CHANGED', lease_token = NULL,
      lease_expires_at = NULL, updated_at = ? WHERE store_id = ? AND status IN ('QUEUED', 'CLAIMED') AND dispatch_started_at IS NULL`,
      )
      .bind(now, storeId),
    database.prepare("DELETE FROM employee_closing_deliveries WHERE store_id = ?").bind(storeId),
    database.prepare("DELETE FROM employee_settlement_deliveries WHERE store_id = ?").bind(storeId),
    database.prepare("DELETE FROM employee_settlement_shares WHERE store_id = ?").bind(storeId),
    database
      .prepare(
        "UPDATE closing_delivery_agents SET revoked_at = ?, updated_at = ? WHERE store_id = ?",
      )
      .bind(now, now, storeId),
    database.prepare("DELETE FROM work_bot_group_bindings WHERE store_id = ?").bind(storeId),
    database
      .prepare(
        "UPDATE ai_change_previews SET status = 'CANCELLED' WHERE store_id = ? AND status = 'PENDING'",
      )
      .bind(storeId),
    database.prepare("DELETE FROM store_join_requests WHERE store_id = ?").bind(storeId),
    database.prepare("DELETE FROM idempotency_requests WHERE store_id = ?").bind(storeId),
    // The Worker's own receipt index mirrors idempotency_requests, so earlier keys may run again.
    // Identities are JSON arrays that start with the store; the range below is that prefix, served by the key index.
    database
      .prepare("DELETE FROM command_receipts WHERE identity >= ? AND identity < ?")
      .bind(`["${storeId}",`, `["${storeId}"-`),
  ];
  for (const table of [...storeBackupTables].reverse()) {
    if (table === "auditLog") continue;
    statements.push(
      table === "storeMembership"
        ? deleteStoreRows(database, table, storeId, " AND id <> ?2", ownerId)
        : deleteStoreRows(database, table, storeId),
    );
  }
  statements.push(
    updateRow(
      database,
      backupModel("store"),
      {
        ...data.store,
        version: Number(current.store.version) + 1,
        workBotInstructionsVersion: Number(current.store.workBotInstructionsVersion) + 1,
      },
      storeImportExcluded,
      "id = ?",
      storeId,
    ),
  );
  for (const table of storeBackupTables) {
    if (table === "auditLog") continue;
    const rows = data.tables[table];
    if (table === "storeMembership") {
      for (const row of rows) {
        row.userId = row.id === ownerId ? scope.actorId : null;
        row.closingDeliveryEnabled = false;
      }
      const importedOwner = rows.find((row) => row.id === ownerId)!;
      statements.push(
        updateRow(
          database,
          backupModel(table),
          { ...importedOwner, version: ownerVersion + 1 },
          ["id"],
          "id = ?",
          ownerId,
        ),
      );
    }
    statements.push(
      ...insertRows(
        database,
        backupModel(table),
        rows.filter((row) => table !== "storeMembership" || row.id !== ownerId),
      ),
    );
  }
  const existingAudits = new Set(
    current.tables.auditLog.flatMap((row) => [
      String(row.id),
      ...(row.originAuditId ? [String(row.originAuditId)] : []),
    ]),
  );
  const history: BackupRow[] = [];
  for (const [index, row] of data.tables.auditLog.entries()) {
    const original = source.data.tables.auditLog[index]!;
    const originAuditId = String(original.originAuditId ?? original.id);
    if (existingAudits.has(originAuditId)) continue;
    existingAudits.add(originAuditId);
    history.push({
      ...row,
      id: crypto.randomUUID(),
      originAuditId,
      source: "data_import_history",
      actorUserId: null,
    });
  }
  // PostgreSQL's audit_actor_snapshot trigger; imported history creates no outbox events.
  statements.push(
    ...insertRows(database, backupModel("auditLog"), history, {
      overrides: {
        actorSnapshotJson: (
          value,
          column,
        ) => `COALESCE(${value}, (SELECT json_object('id', m.id, 'displayName', m.display_name, 'role', m.role)
      FROM store_memberships m WHERE m.id = ${column("actor_membership_id")} AND m.store_id = ${column("store_id")}))`,
      },
    }),
  );
  return statements;
}

export async function confirmStoreImport(context: ApiContext): Promise<Response> {
  const body = await readImportBody(context.request);
  const actor = await authenticate(context);
  validate(uuidSchema.safeParse(context.params.storeId));
  const input = validate(parseImportBody(storeImportConfirmSchema, body));
  const key = validate(
    idempotencyKeySchema.safeParse(context.request.headers.get("Idempotency-Key") ?? undefined),
  );
  const scope = ownerScope(actor);
  const backup = await validateBackup(input.backup);
  const { database } = context;
  const requestHash = await checksum({ checksum: backup.checksum, confirmName: input.confirmName });

  const [previewResult, ownerResult] = await database.batch([
    readPreview(database, scope, input.previewId),
    database.prepare("SELECT version FROM store_memberships WHERE id = ?").bind(scope.id),
  ]);
  const preview = previewResult!.results[0] as PreviewRow | undefined;
  if (!preview || preview.checksum !== backup.checksum)
    conflict("STORE_IMPORT_PREVIEW_INVALID", "文件与导入预览不一致，请重新校验");
  if (preview.result_json) return replay(preview, key, requestHash);
  if (expired(preview)) previewExpired();
  if (!preview.recovery_downloaded_at)
    conflict("STORE_IMPORT_RECOVERY_REQUIRED", "请先下载当前店铺的完整备份");
  const ownerVersion = (ownerResult!.results[0] as { version: number } | undefined)?.version;
  const current = await captureStore(database, scope.storeId, true);
  if (input.confirmName !== current.data.store.name) invalidBackup("确认店铺名称不匹配");
  if ((await checksum(current.data)) !== preview.target_fingerprint || ownerVersion === undefined)
    dataChanged();

  const now = new Date().toISOString();
  const data = remapBackupData(backup, scope.storeId, scope.id);
  const result = { imported: true, storeId: scope.storeId, mode: backup.mode };
  const audit = auditMutation(context, scope, {
    action: "store.data_imported",
    entityType: "store",
    entityId: scope.storeId,
    businessDate: null,
    now,
    before: null,
    after: {
      mode: backup.mode,
      sourceChecksum: backup.checksum,
      counts: Object.fromEntries(
        storeBackupTables.map((table) => [table, data.tables[table].length]),
      ),
    },
  });
  const statements = [
    // The fingerprint was verified against this exact summary; any later write changes it.
    database
      .prepare(
        `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
      EXISTS (SELECT 1 FROM store_data_import_previews WHERE id = ?2 AND result_json IS NULL)
      AND (SELECT version FROM store_memberships WHERE id = ?3) = ?4 AND (${storeDataMarkerSql}) = ?5)`,
      )
      .bind(scope.storeId, preview.id, scope.id, ownerVersion, current.marker),
    ...replaceStatements(context, scope, now, current.data, data, backup, ownerVersion),
    ...audit.statements,
    database
      .prepare(
        "UPDATE store_data_import_previews SET idempotency_key = ?, result_json = ? WHERE id = ?",
      )
      .bind(key, JSON.stringify({ requestHash, result }), preview.id),
  ];

  const settled = async () => {
    const latest = await readPreview(database, scope, preview.id).first<PreviewRow>();
    return latest?.result_json ? replay(latest, key, requestHash) : null;
  };
  let written: unknown[] | null;
  try {
    written = await writeAsStoreMember(database, scope, await writeEpoch(database), statements);
  } catch (error) {
    if (error instanceof ApiHttpError) throw error;
    // A lost response can conceal a committed import; otherwise the batch rolled back entirely.
    const completed = await settled().catch(() => null);
    if (completed) return completed;
    return importFailed();
  }
  if (!written) {
    const completed = await settled();
    if (completed) return completed;
    return dataChanged();
  }
  return apiResponse(result, 201);
}
