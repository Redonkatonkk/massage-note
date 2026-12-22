import { normalizeWorkBotValue } from "../../api/src/work-bot/work-bot.parser.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  createWorkBotAliasSchema,
  deleteWorkBotBindingSchema,
  updateWorkBotAliasSchema,
  updateWorkBotInstructionsSchema,
  verifyWorkBotBindingSchema,
} from "../../../packages/contracts/src/work-bot.ts";
import { WORK_BOT_DELEGATED_SENDER_PREFIX } from "../../api/src/work-bot/work-bot-values.ts";
import { apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import { camelize, moneyProjection, prismaDate, restoreMoneyColumns } from "./d1-values.mts";
import { epochFrom, epochStatement } from "./identity-d1.mts";
import { assertOneChanged, writeAsStoreMember } from "./store-command.mts";
import { hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError } from "./api-http.mts";
import { verifiedIdentity } from "./identity-d1.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  currentStoreScope,
  type StoreScope,
} from "./store-scope.mts";
import { botError } from "./work-bot-d1.mts";

type Row = Record<string, unknown>;

function aliasNotFound(): never {
  throw botError(404, { code: "WORK_BOT_ALIAS_NOT_FOUND", messageZh: "没有找到这个记工黑话" });
}
function bindingNotFound(): never {
  throw botError(404, { code: "WORK_BOT_BINDING_NOT_FOUND", messageZh: "没有找到这个机器人绑定" });
}
function invalidAlias(): never {
  throw botError(400, { code: "WORK_BOT_ALIAS_INVALID", messageZh: "记工黑话不能为空" });
}
function versionConflict(): never {
  throw botError(409, {
    code: "WORK_BOT_VERSION_CONFLICT",
    messageZh: "机器人设置已被修改，请刷新后重试",
  });
}
function serviceOptionInvalid(): never {
  throw botError(400, {
    code: "WORK_BOT_SERVICE_OPTION_INVALID",
    messageZh: "别名必须指向启用中的项目和现有时长价格",
  });
}

const serviceOptionSql = `SELECT 1 FROM service_items i JOIN service_item_price_options p ON p.service_item_id = i.id
  WHERE i.id = ? AND i.store_id = ? AND i.is_enabled = 1 AND i.deleted_at IS NULL AND p.duration_minutes = ?`;

function serviceOptionGuard(
  database: D1Database,
  storeId: string,
  serviceItemId: string,
  durationMinutes: number,
) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (${serviceOptionSql}))`,
    )
    .bind(serviceItemId, storeId, durationMinutes);
}

function serviceItem(row: Row) {
  const item = restoreMoneyColumns(row);
  return camelize({ ...item, is_enabled: Boolean(item.is_enabled) });
}

function priceOption(row: Row) {
  return camelize(restoreMoneyColumns(row));
}

const optionColumns = `p.*, ${moneyProjection("p", ["price_cents", "automatic_discount_amount_cents"])}`;

function aliasBody(alias: Row) {
  return camelize({ ...alias, is_enabled: Boolean(alias.is_enabled) });
}

/** Prisma `workBotAlias.include({ serviceItem: { include: { priceOptions: true } } })`. */
function aliasWithService(database: D1Database, aliasId: string) {
  return [
    database.prepare("SELECT * FROM work_bot_aliases WHERE id = ?").bind(aliasId),
    database
      .prepare(
        `SELECT i.*, ${moneyProjection("i", ["price_cents"])} FROM service_items i
      JOIN work_bot_aliases a ON a.service_item_id = i.id WHERE a.id = ?`,
      )
      .bind(aliasId),
    database
      .prepare(
        `SELECT ${optionColumns} FROM service_item_price_options p JOIN work_bot_aliases a ON a.service_item_id = p.service_item_id
      WHERE a.id = ? ORDER BY p.rowid`,
      )
      .bind(aliasId),
  ];
}

function readAliasWithService(results: D1Result<Row>[]) {
  const [alias, item, options] = results;
  return {
    ...aliasBody(alias!.results[0]!),
    serviceItem: {
      ...serviceItem(item!.results[0]!),
      priceOptions: options!.results.map(priceOption),
    },
  };
}

/** NAS order: the session guard, then request validation, then the store capability. */
async function managerScope<T>(
  context: ApiContext,
  parse: () => Promise<T> | T,
): Promise<{ scope: StoreScope; input: T }> {
  const identity = await verifiedIdentity(context);
  validate(uuidSchema.safeParse(context.params.storeId));
  const input = await parse();
  const scope = await currentStoreScope(context, identity);
  if (!hasStoreCapability(scope.role, "STORE_SETTINGS_MANAGE")) {
    throw new ApiHttpError(403, "STORE_CAPABILITY_REQUIRED", "你没有执行此操作的权限");
  }
  return { scope, input };
}

export async function getWorkBot(context: ApiContext): Promise<Response> {
  const { scope } = await managerScope(context, () => null);
  const { database } = context;
  const [permission, groups, bindings, aliases, items, options, operations, store] =
    await database.batch<Row>([
      confirmStoreScope(database, scope),
      database
        .prepare(
          "SELECT * FROM work_bot_group_bindings WHERE store_id = ? ORDER BY updated_at DESC, id",
        )
        .bind(scope.storeId),
      database
        .prepare(
          `SELECT b.*, m.display_name AS memberDisplayName, m.status AS memberStatus,
      r.id AS recordId, r.start_at AS recordStartAt, r.end_at AS recordEndAt, r.status AS recordStatus
      FROM work_bot_member_bindings b JOIN work_bot_group_bindings g ON g.id = b.group_binding_id
      JOIN store_memberships m ON m.id = b.membership_id LEFT JOIN work_records r ON r.id = b.active_work_record_id
      WHERE g.store_id = ? ORDER BY b.updated_at DESC, b.id`,
        )
        .bind(scope.storeId),
      database
        .prepare("SELECT * FROM work_bot_aliases WHERE store_id = ? ORDER BY alias_normalized, id")
        .bind(scope.storeId),
      database
        .prepare(
          `SELECT i.id, i.full_name, i.short_name, i.is_enabled, i.deleted_at FROM service_items i
      WHERE i.id IN (SELECT service_item_id FROM work_bot_aliases WHERE store_id = ?)`,
        )
        .bind(scope.storeId),
      database
        .prepare(
          `SELECT ${optionColumns} FROM service_item_price_options p
      WHERE p.service_item_id IN (SELECT service_item_id FROM work_bot_aliases WHERE store_id = ?)
      ORDER BY p.position, p.duration_minutes, p.id`,
        )
        .bind(scope.storeId),
      database
        .prepare(
          `SELECT o.*, r.id AS recordId, r.business_date AS recordBusinessDate FROM work_bot_operations o
      LEFT JOIN work_records r ON r.id = o.work_record_id WHERE o.store_id = ? ORDER BY o.created_at DESC, o.id LIMIT 100`,
        )
        .bind(scope.storeId),
      database
        .prepare(
          "SELECT work_bot_instructions, work_bot_instructions_version FROM stores WHERE id = ?",
        )
        .bind(scope.storeId),
    ]);
  if (!permission?.results.length) activeMembershipRequired();
  const membersByGroup = new Map<unknown, Row[]>();
  for (const {
    memberDisplayName,
    memberStatus,
    recordId,
    recordStartAt,
    recordEndAt,
    recordStatus,
    ...binding
  } of bindings!.results) {
    const list = membersByGroup.get(binding.group_binding_id) ?? [];
    list.push({
      ...camelize(binding),
      membership: {
        id: binding.membership_id,
        displayName: memberDisplayName,
        status: memberStatus,
      },
      activeWorkRecord: recordId
        ? { id: recordId, startAt: recordStartAt, endAt: recordEndAt, status: recordStatus }
        : null,
    });
    membersByGroup.set(binding.group_binding_id, list);
  }
  const optionsByItem = new Map<unknown, Row[]>();
  for (const option of options!.results) {
    const list = optionsByItem.get(option.service_item_id) ?? [];
    list.push(priceOption(option));
    optionsByItem.set(option.service_item_id, list);
  }
  const itemById = new Map(
    items!.results.map((item) => [
      item.id,
      {
        id: item.id,
        fullName: item.full_name,
        shortName: item.short_name,
        isEnabled: Boolean(item.is_enabled),
        deletedAt: item.deleted_at,
        priceOptions: optionsByItem.get(item.id) ?? [],
      },
    ]),
  );
  const settings = store!.results[0]!;
  return apiResponse(
    {
      groups: groups!.results.map((group) => ({
        ...camelize(group),
        memberBindings: membersByGroup.get(group.id) ?? [],
      })),
      aliases: aliases!.results.map((alias) => ({
        ...aliasBody(alias),
        serviceItem: itemById.get(alias.service_item_id),
      })),
      operations: operations!.results.map(({ recordId, recordBusinessDate, ...operation }) => ({
        ...camelize(operation),
        parsedJson:
          typeof operation.parsed_json === "string" ? JSON.parse(operation.parsed_json) : null,
        workRecord: recordId
          ? { id: recordId, businessDate: prismaDate(recordBusinessDate as string) }
          : null,
      })),
      instructions: settings.work_bot_instructions,
      instructionsVersion: settings.work_bot_instructions_version,
    },
    200,
  );
}

/**
 * Runs a route's pre-write reads together with the write epoch in one batch (one round trip). `epoch()` raises 503
 * UPDATE_FENCED only when called: the route calls it right before its write, after its own domain errors, where `write`
 * used to read it.
 */
async function readForWrite(database: D1Database, reads: D1PreparedStatement[]) {
  const results = await database.batch<Row>([...reads, epochStatement(database)]);
  const epochRows = results.pop()!;
  return { results, epoch: () => epochFrom(epochRows) };
}

function write<T>(
  context: ApiContext,
  scope: StoreScope,
  epoch: number,
  statements: D1PreparedStatement[],
) {
  return writeAsStoreMember<T>(context.database, scope, epoch, statements);
}

export async function updateWorkBotInstructions(context: ApiContext): Promise<Response> {
  const { scope, input } = await managerScope(context, async () =>
    validate(updateWorkBotInstructionsSchema.safeParse(await readForm(context.request))),
  );
  const { database } = context;
  const {
    results: [store],
    epoch,
  } = await readForWrite(database, [
    database.prepare("SELECT work_bot_instructions FROM stores WHERE id = ?").bind(scope.storeId),
  ]);
  const current = (store!.results[0]?.work_bot_instructions ?? null) as string | null;
  const now = new Date().toISOString();
  const result = await write(context, scope, epoch(), [
    database
      .prepare(
        `UPDATE stores SET work_bot_instructions = ?, work_bot_instructions_version = work_bot_instructions_version + 1, updated_at = ?
      WHERE id = ? AND work_bot_instructions_version = ?`,
      )
      .bind(input.instructions, now, scope.storeId, input.version),
    assertOneChanged(database),
    ...auditMutation(context, scope, {
      action: "work_bot.instructions_updated",
      entityType: "store",
      entityId: scope.storeId,
      businessDate: null,
      now,
      before: { instructions: current },
      after: { instructions: input.instructions },
    }).statements,
  ]);
  if (!result)
    throw botError(409, {
      code: "VERSION_CONFLICT",
      messageZh: "说明已被其他人修改，请刷新后重试",
    });
  return apiResponse(
    { instructions: input.instructions, instructionsVersion: input.version + 1 },
    200,
  );
}

function serviceOption(
  database: D1Database,
  storeId: string,
  serviceItemId: string,
  durationMinutes: number,
) {
  return database.prepare(serviceOptionSql).bind(serviceItemId, storeId, durationMinutes);
}

async function requireServiceOption(
  database: D1Database,
  storeId: string,
  serviceItemId: string,
  durationMinutes: number,
) {
  if (!(await serviceOption(database, storeId, serviceItemId, durationMinutes).first()))
    serviceOptionInvalid();
}

export async function createWorkBotAlias(context: ApiContext): Promise<Response> {
  const { scope, input } = await managerScope(context, async () =>
    validate(createWorkBotAliasSchema.safeParse(await readForm(context.request))),
  );
  const { database } = context;
  const {
    results: [option],
    epoch,
  } = await readForWrite(database, [
    serviceOption(database, scope.storeId, input.serviceItemId, input.durationMinutes),
  ]);
  if (!option!.results.length) serviceOptionInvalid();
  const aliasNormalized = normalizeWorkBotValue(input.alias);
  if (!aliasNormalized) invalidAlias();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const alias = input.alias.trim();
  const result = await write<Row>(context, scope, epoch(), [
    serviceOptionGuard(database, scope.storeId, input.serviceItemId, input.durationMinutes),
    database
      .prepare(
        `INSERT INTO work_bot_aliases (id, store_id, alias, alias_normalized, service_item_id, duration_minutes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        scope.storeId,
        alias,
        aliasNormalized,
        input.serviceItemId,
        input.durationMinutes,
        now,
        now,
      ),
    ...auditMutation(context, scope, {
      action: "work_bot.alias_created",
      entityType: "work_bot_alias",
      entityId: id,
      businessDate: null,
      now,
      before: null,
      after: { alias, serviceItemId: input.serviceItemId, durationMinutes: input.durationMinutes },
    }).statements,
    ...aliasWithService(database, id),
  ]);
  if (!result) serviceOptionInvalid();
  return apiResponse(readAliasWithService(result.slice(-3)), 201);
}

function currentAlias(database: D1Database, scope: StoreScope, aliasId: string) {
  return database
    .prepare("SELECT * FROM work_bot_aliases WHERE id = ? AND store_id = ?")
    .bind(aliasId, scope.storeId);
}

export async function updateWorkBotAlias(context: ApiContext): Promise<Response> {
  const {
    scope,
    input: [id, input],
  } = await managerScope(
    context,
    async () =>
      [
        validate(uuidSchema.safeParse(context.params.aliasId)),
        validate(updateWorkBotAliasSchema.safeParse(await readForm(context.request))),
      ] as const,
  );
  const { database } = context;
  // The alias, the service option and the write epoch in one batch; judged in the old order: 404, 400, 400, then 503.
  const {
    results: [aliases, option],
    epoch,
  } = await readForWrite(database, [
    currentAlias(database, scope, id),
    serviceOption(database, scope.storeId, input.serviceItemId, input.durationMinutes),
  ]);
  const current = aliases!.results[0];
  if (!current) aliasNotFound();
  if (!option!.results.length) serviceOptionInvalid();
  const aliasNormalized = normalizeWorkBotValue(input.alias);
  if (!aliasNormalized) invalidAlias();
  const now = new Date().toISOString();
  const alias = input.alias.trim();
  const result = await write<Row>(context, scope, epoch(), [
    serviceOptionGuard(database, scope.storeId, input.serviceItemId, input.durationMinutes),
    database
      .prepare(
        `UPDATE work_bot_aliases SET alias = ?, alias_normalized = ?, service_item_id = ?, duration_minutes = ?, is_enabled = ?,
      version = version + 1, updated_at = ? WHERE id = ? AND store_id = ? AND version = ?`,
      )
      .bind(
        alias,
        aliasNormalized,
        input.serviceItemId,
        input.durationMinutes,
        Number(input.isEnabled),
        now,
        id,
        scope.storeId,
        input.version,
      ),
    assertOneChanged(database),
    ...auditMutation(context, scope, {
      action: "work_bot.alias_updated",
      entityType: "work_bot_alias",
      entityId: id,
      businessDate: null,
      now,
      before: {
        alias: current.alias,
        serviceItemId: current.service_item_id,
        durationMinutes: current.duration_minutes,
        isEnabled: Boolean(current.is_enabled),
        version: current.version,
      },
      after: {
        alias,
        serviceItemId: input.serviceItemId,
        durationMinutes: input.durationMinutes,
        isEnabled: input.isEnabled,
        version: input.version + 1,
      },
    }).statements,
    ...aliasWithService(database, id),
  ]);
  if (!result) {
    await requireServiceOption(database, scope.storeId, input.serviceItemId, input.durationMinutes);
    versionConflict();
  }
  return apiResponse(readAliasWithService(result.slice(-3)), 200);
}

function deleteVersion(body: Record<string, unknown>) {
  return validate(deleteWorkBotBindingSchema.safeParse(body)).version;
}

export async function deleteWorkBotAlias(context: ApiContext): Promise<Response> {
  const {
    scope,
    input: [id, version],
  } = await managerScope(
    context,
    async () =>
      [
        validate(uuidSchema.safeParse(context.params.aliasId)),
        deleteVersion(await readForm(context.request)),
      ] as const,
  );
  const { database } = context;
  const {
    results: [aliases],
    epoch,
  } = await readForWrite(database, [currentAlias(database, scope, id)]);
  const current = aliases!.results[0];
  if (!current) aliasNotFound();
  const now = new Date().toISOString();
  const result = await write(context, scope, epoch(), [
    database
      .prepare("DELETE FROM work_bot_aliases WHERE id = ? AND store_id = ? AND version = ?")
      .bind(id, scope.storeId, version),
    assertOneChanged(database),
    ...auditMutation(context, scope, {
      action: "work_bot.alias_deleted",
      entityType: "work_bot_alias",
      entityId: id,
      businessDate: null,
      now,
      before: {
        alias: current.alias,
        serviceItemId: current.service_item_id,
        durationMinutes: current.duration_minutes,
        version: current.version,
      },
      after: null,
    }).statements,
  ]);
  if (!result) versionConflict();
  return apiResponse({ deleted: true }, 200);
}

export async function deleteWorkBotGroup(context: ApiContext): Promise<Response> {
  const {
    scope,
    input: [id, version],
  } = await managerScope(
    context,
    async () =>
      [
        validate(uuidSchema.safeParse(context.params.bindingId)),
        deleteVersion(await readForm(context.request)),
      ] as const,
  );
  const { database } = context;
  const {
    results: [group, active],
    epoch,
  } = await readForWrite(database, [
    database
      .prepare(
        "SELECT platform, bot_id, group_id, version FROM work_bot_group_bindings WHERE id = ? AND store_id = ?",
      )
      .bind(id, scope.storeId),
    database
      .prepare(
        "SELECT 1 FROM work_bot_member_bindings WHERE group_binding_id = ? AND active_work_record_id IS NOT NULL LIMIT 1",
      )
      .bind(id),
  ]);
  const current = group!.results[0];
  if (!current) bindingNotFound();
  const activeRecord = () => {
    throw botError(409, {
      code: "WORK_BOT_ACTIVE_RECORD",
      messageZh: "群内还有进行中的机器人记工，暂时不能解除店铺绑定",
    });
  };
  if (active!.results.length) activeRecord();
  const now = new Date().toISOString();
  const result = await write(context, scope, epoch(), [
    database
      .prepare(
        `INSERT INTO command_preconditions (kind, ok) VALUES ('version', NOT EXISTS (
      SELECT 1 FROM work_bot_member_bindings WHERE group_binding_id = ? AND active_work_record_id IS NOT NULL))`,
      )
      .bind(id),
    database
      .prepare("DELETE FROM work_bot_group_bindings WHERE id = ? AND store_id = ? AND version = ?")
      .bind(id, scope.storeId, version),
    assertOneChanged(database),
    ...auditMutation(context, scope, {
      action: "work_bot.group_unbound",
      entityType: "work_bot_group_binding",
      entityId: id,
      businessDate: null,
      now,
      before: {
        platform: current.platform,
        botId: current.bot_id,
        groupId: current.group_id,
        version: current.version,
      },
      after: null,
    }).statements,
  ]);
  if (!result) {
    if (
      await database
        .prepare(
          "SELECT 1 FROM work_bot_member_bindings WHERE group_binding_id = ? AND active_work_record_id IS NOT NULL LIMIT 1",
        )
        .bind(id)
        .first()
    )
      activeRecord();
    versionConflict();
  }
  return apiResponse({ deleted: true }, 200);
}

function memberBindingStatement(database: D1Database, storeId: string, id: string) {
  return database
    .prepare(
      `SELECT b.id, b.sender_id, b.membership_id, b.active_work_record_id, b.verified_at, b.version, m.display_name
    FROM work_bot_member_bindings b JOIN work_bot_group_bindings g ON g.id = b.group_binding_id
    JOIN store_memberships m ON m.id = b.membership_id WHERE b.id = ? AND g.store_id = ?`,
    )
    .bind(id, storeId);
}

function memberBinding(database: D1Database, storeId: string, id: string) {
  return memberBindingStatement(database, storeId, id).first<Row>();
}

export async function deleteWorkBotMember(context: ApiContext): Promise<Response> {
  const {
    scope,
    input: [id, version],
  } = await managerScope(
    context,
    async () =>
      [
        validate(uuidSchema.safeParse(context.params.bindingId)),
        deleteVersion(await readForm(context.request)),
      ] as const,
  );
  const { database } = context;
  const {
    results: [bindings],
    epoch,
  } = await readForWrite(database, [memberBindingStatement(database, scope.storeId, id)]);
  const current = bindings!.results[0];
  if (!current) bindingNotFound();
  const activeRecord = () => {
    throw botError(409, {
      code: "WORK_BOT_ACTIVE_RECORD",
      messageZh: "该员工还有进行中的机器人记工，暂时不能解除绑定",
    });
  };
  if (current.active_work_record_id) activeRecord();
  const now = new Date().toISOString();
  const result = await write(context, scope, epoch(), [
    database
      .prepare(
        "DELETE FROM work_bot_member_bindings WHERE id = ? AND version = ? AND active_work_record_id IS NULL",
      )
      .bind(id, version),
    assertOneChanged(database),
    ...auditMutation(context, scope, {
      action: "work_bot.member_unbound",
      entityType: "work_bot_member_binding",
      entityId: id,
      businessDate: null,
      now,
      before: {
        senderId: current.sender_id,
        membershipId: current.membership_id,
        displayName: current.display_name,
        version: current.version,
      },
      after: null,
    }).statements,
  ]);
  if (!result) {
    if ((await memberBinding(database, scope.storeId, id))?.active_work_record_id) activeRecord();
    versionConflict();
  }
  return apiResponse({ deleted: true }, 200);
}

export async function verifyWorkBotMember(context: ApiContext): Promise<Response> {
  const {
    scope,
    input: [id, input],
  } = await managerScope(
    context,
    async () =>
      [
        validate(uuidSchema.safeParse(context.params.bindingId)),
        validate(verifyWorkBotBindingSchema.safeParse(await readForm(context.request))),
      ] as const,
  );
  const { database } = context;
  const {
    results: [bindings],
    epoch,
  } = await readForWrite(database, [memberBindingStatement(database, scope.storeId, id)]);
  const current = bindings!.results[0];
  if (!current || (current.sender_id as string).startsWith(WORK_BOT_DELEGATED_SENDER_PREFIX))
    bindingNotFound();
  const now = new Date().toISOString();
  const result = await write(context, scope, epoch(), [
    database
      .prepare(
        "UPDATE work_bot_member_bindings SET verified_at = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
      )
      .bind(input.verified ? now : null, now, id, input.version),
    assertOneChanged(database),
    ...auditMutation(context, scope, {
      action: "work_bot.member_verified",
      entityType: "work_bot_member_binding",
      entityId: id,
      businessDate: null,
      now,
      before: { verified: Boolean(current.verified_at) },
      after: { verified: input.verified },
    }).statements,
  ]);
  if (!result) versionConflict();
  return apiResponse({ verified: input.verified }, 200);
}
