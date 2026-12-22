import { idempotencyKeySchema } from "../../../packages/contracts/src/common.ts";
import {
  workBotContextRequestSchema,
  workBotEventSchema,
  workBotParsedIntentSchema,
  type WorkBotEventInput,
  type WorkBotParsedIntent,
} from "../../../packages/contracts/src/work-bot.ts";
import { normalizeDisplayName } from "../../api/src/stores/display-name.ts";
import {
  normalizeWorkBotValue,
  parsedIntentAppearsInRawText,
  parseWorkBotMessage,
} from "../../api/src/work-bot/work-bot.parser.ts";
import {
  previewOutcome,
  workBotConfirmation,
  workBotFingerprint,
  workBotManagementSchema,
  workBotPreviewSchema,
  workBotReviewMs,
} from "../../api/src/work-bot/work-bot-review.ts";
import {
  WORK_BOT_DELEGATED_SENDER_PREFIX,
  WORK_BOT_HELP_REPLY,
} from "../../api/src/work-bot/work-bot-values.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import { epochPrecondition, writeEpoch } from "./identity-d1.mts";
import {
  BotQueryBudget,
  BotSession,
  botError,
  checkedOperationReply,
  countedContext,
  findOperation,
  freePlanD1Queries,
  readStore,
  selectStore,
  uniqueViolation,
  type BotInput,
  type BotReply,
} from "./work-bot-d1.mts";
import type { BotStep } from "./work-bot-members.mts";
import { board, queryWork } from "./work-bot-reports.mts";
import { planFinish, planManage, planStart } from "./work-bot-work.mts";

type Row = Record<string, unknown>;
type WorkAction = Extract<WorkBotParsedIntent, { kind: "START" | "FINISH" | "ADJUST" | "MANAGE" }>;
type WorkChange = WorkAction | Extract<WorkBotParsedIntent, { kind: "BATCH" }>;
type ExecutableStep = Extract<BotStep, { review: unknown }>;

/** NAS `requireIntegrationSecret`: a constant-time comparison of the whole Authorization header. */
function requireSecret(context: ApiContext): string {
  const secret = context.env?.LANGBOT_WORK_TOKEN;
  if (typeof secret !== "string" || secret.length < 32) {
    throw botError(503, { code: "WORK_BOT_NOT_CONFIGURED", messageZh: "记工机器人接口尚未配置" });
  }
  const encoder = new TextEncoder();
  const expected = encoder.encode(`Bearer ${secret}`);
  const actual = encoder.encode(context.request.headers.get("Authorization") ?? "");
  let difference = expected.length ^ actual.length;
  for (let index = 0; index < expected.length; index++)
    difference |= expected[index]! ^ (actual[index] ?? 0);
  if (difference !== 0)
    throw botError(401, { code: "WORK_BOT_TOKEN_INVALID", messageZh: "记工机器人凭证无效" });
  return secret;
}

export async function langbotWorkContext(context: ApiContext): Promise<Response> {
  const input = validate(workBotContextRequestSchema.safeParse(await readForm(context.request)));
  requireSecret(context);
  const { database } = context;
  const group =
    "JOIN work_bot_group_bindings g ON g.store_id = x.store_id WHERE g.platform = ? AND g.bot_id = ? AND g.group_id = ?";
  const key = [input.platform, input.botId, input.groupId];
  const [groups, actors, members, discounts, addons, services, options] = await database.batch<Row>(
    [
      selectStore(
        database,
        "s.id = (SELECT store_id FROM work_bot_group_bindings WHERE platform = ? AND bot_id = ? AND group_id = ?)",
        ...key,
      ),
      database
        .prepare(
          `SELECT m.display_name FROM work_bot_member_bindings b JOIN work_bot_group_bindings g ON g.id = b.group_binding_id
      JOIN store_memberships m ON m.id = b.membership_id WHERE g.platform = ? AND g.bot_id = ? AND g.group_id = ? AND b.sender_id = ?
      AND m.status = 'ACTIVE' AND m.deleted_at IS NULL LIMIT 1`,
        )
        .bind(...key, input.senderId),
      database
        .prepare(
          `SELECT x.id, x.display_name AS displayName FROM store_memberships x ${group}
      AND x.status = 'ACTIVE' AND x.deleted_at IS NULL ORDER BY x.display_name_normalized, x.id`,
        )
        .bind(...key),
      database
        .prepare(
          `SELECT x.name, x.short_name AS shortName FROM discount_items x ${group}
      AND x.is_enabled = 1 AND x.deleted_at IS NULL ORDER BY x.rowid`,
        )
        .bind(...key),
      database
        .prepare(
          `SELECT x.name, x.short_name AS shortName FROM addon_items x ${group}
      AND x.is_enabled = 1 AND x.deleted_at IS NULL ORDER BY x.rowid`,
        )
        .bind(...key),
      database
        .prepare(
          `SELECT x.id, x.full_name, x.short_name, x.duration_minutes FROM service_items x ${group}
      AND x.is_enabled = 1 AND x.deleted_at IS NULL ORDER BY x.position, x.id`,
        )
        .bind(...key),
      database
        .prepare(
          `SELECT p.id, p.service_item_id, p.duration_minutes, CAST(p.price_cents AS TEXT) AS price, p.price_option_label
      FROM service_item_price_options p JOIN service_items x ON x.id = p.service_item_id ${group}
      AND x.is_enabled = 1 AND x.deleted_at IS NULL ORDER BY p.rowid`,
        )
        .bind(...key),
    ],
  );
  const storeRow = groups!.results[0];
  if (!storeRow)
    return apiResponse(
      { status: "UNBOUND", storeName: null, actorName: null, aliases: [], members: [] },
      201,
    );
  const store = readStore(storeRow);
  if (store.status !== "ACTIVE" || store.deletedAt)
    throw botError(404, { code: "STORE_NOT_FOUND", messageZh: "店铺不存在或已停用" });
  const optionsByItem = new Map<unknown, Row[]>();
  for (const option of options!.results)
    optionsByItem.set(option.service_item_id, [
      ...(optionsByItem.get(option.service_item_id) ?? []),
      option,
    ]);
  const employees = members!.results as { id: string; displayName: string }[];
  const session = new BotSession(context, "", 0, new BotQueryBudget());
  return apiResponse(
    {
      status: "BOUND",
      protocolVersion: 2,
      capabilities: ["BOARD", "CONFIRMATION", "SERVICE_PRICE_OPTIONS"],
      storeId: store.id,
      today: session.businessDate(session.deviceNow(), store.timezone),
      timezone: store.timezone,
      managementSchema: workBotManagementSchema(),
      discounts: discounts!.results,
      addons: addons!.results,
      instructions: store.workBotInstructions,
      storeName: store.name,
      actorName: (actors!.results[0]?.display_name as string | undefined) ?? null,
      aliases: services!.results.map((item) => {
        const itemOptions = optionsByItem.get(item.id) ?? [];
        return {
          alias: item.id,
          serviceName: item.full_name,
          serviceShortName: item.short_name,
          defaultDurationMinutes: item.duration_minutes,
          availableDurationMinutes: [
            ...new Set(itemOptions.map((option) => option.duration_minutes)),
          ],
          priceOptions: itemOptions.map((option) => ({
            id: option.id,
            durationMinutes: option.duration_minutes,
            priceCents: Number(option.price),
            priceOptionLabel: option.price_option_label,
          })),
        };
      }),
      employees,
      members: employees.map((member) => member.displayName),
    },
    201,
  );
}

function followUpEvidence(input: WorkBotEventInput): string {
  if (!input.followUp) return input.rawText;
  const gap = Date.parse(input.occurredAt) - Date.parse(input.followUp.occurredAt);
  const evidence = `${input.followUp.rawText} ${input.rawText}`;
  if (
    input.followUp.messageId === input.messageId ||
    gap < 0 ||
    gap > workBotReviewMs ||
    evidence.length > 1000 ||
    !["START", "FINISH", "ADJUST"].includes(input.parsedIntent?.kind ?? "")
  ) {
    throw botError(400, "补充信息已过期或不完整，请重新发送指令");
  }
  return evidence;
}

function planAction(session: BotSession, input: BotInput, action: WorkAction) {
  if (action.kind === "START") return planStart(session, input, action);
  if (action.kind === "MANAGE") return planManage(session, input, action);
  return planFinish(session, input, action);
}

function batchRejected(action: { memberName?: string | undefined }, reply: string): never {
  throw botError(400, {
    code: "WORK_BOT_BATCH_REJECTED",
    messageZh: `${action.memberName}：${reply} 本条多人操作全部未执行。`,
  });
}

/** NAS `dispatchChange` review pass: every clause is resolved before anything is written. */
async function planChange(
  session: BotSession,
  input: BotInput,
  intent: WorkChange,
): Promise<{ reply: BotReply } | { steps: ExecutableStep[] }> {
  if (intent.kind !== "BATCH") {
    const step = await planAction(session, input, intent);
    return "reply" in step ? step : { steps: [step] };
  }
  // Intended difference from NAS, which runs a whole BATCH in one PostgreSQL transaction. Here each FINISH/ADJUST child runs a
  // work-record route that commits its own D1 batch, and those routes apply checks (pricing and discount limits, payment and
  // handoff rules, cash settlements, closed days, versions) that cannot be reproduced exactly before the first commit. A
  // business error in a later child would leave earlier children committed, so a BATCH may hold at most one such child.
  // START children only queue statements in the session batch, which is discarded when any child fails.
  if (intent.actions.filter((action) => action.kind !== "START").length > 1) {
    throw botError(400, {
      code: "WORK_BOT_BATCH_SPLIT_REQUIRED",
      messageZh: "多人下工或修改记工需要逐人发送，本条没有执行。请每位员工单独发一条消息。",
    });
  }
  const clauses = input.rawText.split(/[，。；;\n]+|(?<!\d),|,(?!\d)/u);
  const members = intent.actions.map((action) => normalizeWorkBotValue(action.memberMention!));
  const steps: ExecutableStep[] = [];
  for (const [index, action] of intent.actions.entries()) {
    // A price said for one employee cannot spill into another employee’s action.
    const servicePriceEvidence = clauses.find((clause) => {
      const text = normalizeWorkBotValue(clause);
      return (
        text.includes(members[index]!) &&
        members.every((name, other) => index === other || !text.includes(name))
      );
    });
    const step = await planAction(
      session,
      {
        ...input,
        batchChild: true,
        servicePriceEvidence: servicePriceEvidence ?? null,
        messageId: `batch:${workBotFingerprint([input.messageId, index])}`,
      },
      action,
    );
    if ("reply" in step) batchRejected(action, step.reply.reply);
    steps.push(step);
  }
  return { steps };
}

/** NAS `dispatchChange` commit pass. */
async function executeChange(
  session: BotSession,
  input: BotInput,
  intent: WorkChange,
  steps: ExecutableStep[],
): Promise<BotReply> {
  // Work-record routes commit one by one, so a batch that would pass the Workers Free D1 limit half way is refused first.
  const needed =
    session.budget.used + steps.reduce((total, step) => total + step.cost, 0) + session.reserved;
  if (needed > freePlanD1Queries) {
    throw botError(400, {
      code: "WORK_BOT_BATCH_TOO_LARGE",
      messageZh: "这条多人操作一次处理不完，本条没有执行。请分成几条消息发送。",
    });
  }
  if (intent.kind !== "BATCH") return steps[0]!.execute();
  const results: BotReply[] = [];
  for (const [index, step] of steps.entries()) {
    const result = await step.execute();
    if (!["REVIEW", "WORK_STARTED", "WORK_FINISHED", "WORK_ADJUSTED"].includes(result.outcome))
      batchRejected(intent.actions[index]!, result.reply);
    results.push(result);
  }
  return session.persist(
    input,
    intent,
    {
      outcome: "BATCH_COMPLETED",
      reply: results
        .map(
          (result, index) =>
            `${intent.actions[index]!.memberName}：${intent.actions[index]!.kind === "START" ? result.reply.split("\n")[0] : result.reply}${result.recordId ? `\n编号 ${result.recordId}` : ""}`,
        )
        .join("\n\n"),
    },
    await session.group(input),
  );
}

function randomCode() {
  return [...crypto.getRandomValues(new Uint8Array(4))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

async function reviewChange(
  session: BotSession,
  input: WorkBotEventInput,
  evidenceText: string,
  intent: WorkChange,
): Promise<BotReply> {
  const source = input.followUp ? { ...input, ...input.followUp } : input;
  if (input.followUp) {
    const prior = await findOperation(session.database, source);
    if (prior) return checkedOperationReply(prior, source);
  }
  const actionInput: BotInput = { ...input, rawText: evidenceText, receipt: input };
  const plan = await planChange(session, actionInput, intent);
  if ("reply" in plan)
    return session.persist(input, intent, plan.reply, await session.group(input));
  if (!input.followUp && !plan.steps.some((step) => step.review.sensitive))
    return executeChange(session, actionInput, intent, plan.steps);
  const group = await session.group(input);
  if (!group) throw botError(409, "群绑定已变化，请重新发送指令");
  const code = randomCode();
  const result = {
    outcome: previewOutcome,
    reply: `请核对，尚未记账：\n${plan.steps.map((step) => step.review.summary).join("\n")}\n10 分钟内回复「确认 ${code}」执行，或回复「取消 ${code}」。`,
  };
  session.persist(source, intent, result, group, {
    code,
    expiresAt: Date.now() + workBotReviewMs,
    intent,
    evidenceText,
    occurredAt: input.occurredAt,
    scope: group.id,
    fingerprints: plan.steps.map((step) => step.review.fingerprint),
  });
  return input.followUp ? session.persist(input, intent, result, group) : result;
}

async function resolvePreview(
  session: BotSession,
  input: WorkBotEventInput,
  command: { confirm: boolean; code: string },
): Promise<BotReply> {
  const { database } = session;
  // Previews expire after workBotReviewMs, so older rows cannot match; the bound and the literal outcome let the
  // work_bot_operations_previews partial index read only the sender's recent previews.
  const previous = await database
    .prepare(
      `SELECT id, parsed_json FROM work_bot_operations WHERE platform = ? AND bot_id = ? AND group_id = ?
    AND sender_id = ? AND outcome = '${previewOutcome}' AND created_at >= ? AND json_extract(parsed_json, '$.code') = ?
    ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .bind(
      input.platform,
      input.botId,
      input.groupId,
      input.senderId,
      new Date(Date.now() - workBotReviewMs - 60_000).toISOString(),
      command.code,
    )
    .first<Row>();
  const parsed = workBotPreviewSchema.safeParse(
    previous ? JSON.parse(previous.parsed_json as string) : undefined,
  );
  if (!previous || !parsed.success || parsed.data.expiresAt <= Date.now()) {
    return {
      outcome: "CONFIRMATION_UNAVAILABLE",
      reply: "找不到属于你的有效待确认操作，请核对确认码或重新发送指令。",
    };
  }
  const preview = parsed.data;
  const group = await session.group(input);
  if (!group || group.id !== preview.scope) throw botError(409, "群绑定已变化，请重新发送指令");
  const intent = preview.intent;
  const previewId = previous.id as string;
  // The claim is written before any work-record route runs, so a second confirmation cannot execute the same preview.
  const [, claim] = await database.batch([
    epochPrecondition(database, session.epoch),
    database
      .prepare("UPDATE work_bot_operations SET outcome = ? WHERE id = ? AND outcome = ?")
      .bind(command.confirm ? "PREVIEW_CONFIRMED" : "PREVIEW_CANCELLED", previewId, previewOutcome),
  ]);
  if (claim!.meta.changes !== 1) throw botError(409, "该操作已处理，请核对群内回复");
  // Releasing the claim after a failure needs one more query.
  session.reserved += 1;
  try {
    if (!command.confirm) {
      const reply = "已取消，记工未修改。";
      session.writes.push(
        database
          .prepare("UPDATE work_bot_operations SET reply = ? WHERE id = ?")
          .bind(reply, previewId),
      );
      const result = session.persist(input, intent, { outcome: "PREVIEW_CANCELLED", reply }, group);
      await session.commit();
      return result;
    }
    if (!["START", "FINISH", "ADJUST", "MANAGE", "BATCH"].includes(intent.kind))
      throw botError(409, "待确认操作无效，请重新发送指令");
    const actionInput: BotInput = {
      ...input,
      rawText: preview.evidenceText,
      occurredAt: preview.occurredAt,
      receipt: input,
      previewId,
    };
    const stale = () =>
      botError(409, {
        code: "WORK_BOT_PREVIEW_STALE",
        messageZh: "记录、目录或权限已变化，请重新发送指令。",
      });
    const plan = await planChange(session, actionInput, intent as WorkChange);
    if (
      "reply" in plan ||
      plan.steps.length !== preview.fingerprints.length ||
      plan.steps.some((step, index) => step.review.fingerprint !== preview.fingerprints[index])
    )
      throw stale();
    const result = await executeChange(session, actionInput, intent as WorkChange, plan.steps);
    session.writes.push(
      database
        .prepare("UPDATE work_bot_operations SET reply = ? WHERE id = ?")
        .bind(result.reply, previewId),
    );
    await session.commit();
    return result;
  } catch (error) {
    session.writes.length = 0;
    // Once a work-record route has committed, the preview stays claimed: a new confirmation must not run it again.
    if (!session.routeCommitted) {
      await database
        .prepare("UPDATE work_bot_operations SET outcome = ? WHERE id = ? AND outcome = ?")
        .bind(
          previewOutcome,
          previewId,
          command.confirm ? "PREVIEW_CONFIRMED" : "PREVIEW_CANCELLED",
        )
        .run();
    }
    throw error;
  }
}

async function bindStore(
  session: BotSession,
  input: WorkBotEventInput,
  intent: Extract<WorkBotParsedIntent, { kind: "BIND_STORE" }>,
) {
  const existing = await session.group(input);
  if (existing) {
    const same = existing.store.storeCode === intent.storeCode;
    return session.persist(
      input,
      intent,
      {
        outcome: same ? "STORE_ALREADY_BOUND" : "STORE_REBIND_FORBIDDEN",
        reply: same
          ? `✅ 本群已经绑定店铺：${existing.store.name}（${existing.store.storeCode}）。`
          : `⛔ 本群已经绑定 ${existing.store.name}。换店请由店主或经理在 Massage Note 的“记工机器人”设置中解除绑定。`,
      },
      existing,
    );
  }
  const row = await selectStore(
    session.database,
    "s.store_code = ? AND s.status = 'ACTIVE' AND s.deleted_at IS NULL",
    intent.storeCode,
  ).first<Row>();
  if (!row)
    return session.persist(input, intent, {
      outcome: "STORE_NOT_FOUND",
      reply: "没有找到这个营业中的店铺，请检查 6 位店铺代码。",
    });
  const store = readStore(row);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  session.writes.push(
    session.database
      .prepare(
        `INSERT INTO work_bot_group_bindings (id, platform, bot_id, group_id, store_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, input.platform, input.botId, input.groupId, store.id, now, now),
  );
  session.audit({
    storeId: store.id,
    actorMembershipId: null,
    action: "work_bot.group_bound",
    entityType: "work_bot_group_binding",
    entityId: id,
    after: {
      platform: input.platform,
      botId: input.botId,
      groupId: input.groupId,
      storeCode: store.storeCode,
    },
  });
  return session.persist(
    input,
    intent,
    {
      outcome: "STORE_BOUND",
      reply: `✅ 本群已绑定店铺：${store.name}（${store.storeCode}）。下一步请各自发送“绑定 员工姓名”。`,
    },
    { id, storeId: store.id },
  );
}

async function bindMember(
  session: BotSession,
  input: WorkBotEventInput,
  intent: Extract<WorkBotParsedIntent, { kind: "BIND_MEMBER" }>,
) {
  const group = await session.group(input);
  if (!group)
    return session.persist(input, intent, {
      outcome: "GROUP_NOT_BOUND",
      reply: "请先发送“绑定店铺 6位店铺代码”。",
    });
  const { database } = session;
  const [memberRows, bindingRows] = await database.batch<Row>([
    database
      .prepare(
        `SELECT id, display_name AS displayName, display_name_normalized AS normalized FROM store_memberships
      WHERE store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL ORDER BY display_name, id`,
      )
      .bind(group.storeId),
    database
      .prepare(
        `SELECT id, sender_id AS senderId, membership_id AS membershipId, active_work_record_id AS activeWorkRecordId, verified_at AS verifiedAt
      FROM work_bot_member_bindings WHERE group_binding_id = ?`,
      )
      .bind(group.id),
  ]);
  const members = memberRows!.results as { id: string; displayName: string; normalized: string }[];
  const targetName = normalizeDisplayName(intent.memberName);
  const exact = members.filter((member) => member.normalized === targetName);
  const fuzzy = exact.length
    ? exact
    : members.filter(
        (member) =>
          member.normalized.includes(targetName) || targetName.includes(member.normalized),
      );
  if (fuzzy.length !== 1) {
    const list = (fuzzy.length ? fuzzy : members)
      .slice(0, 8)
      .map((member) => member.displayName)
      .join("、");
    return session.persist(
      input,
      intent,
      {
        outcome: "MEMBER_AMBIGUOUS",
        reply:
          fuzzy.length > 1
            ? `姓名不唯一，请输入完整姓名：${list}`
            : `没有唯一匹配的在职员工。可选：${list || "暂无"}`,
      },
      group,
    );
  }
  const target = fuzzy[0]!;
  const bindings = bindingRows!.results as {
    id: string;
    senderId: string;
    membershipId: string;
    activeWorkRecordId: string | null;
  }[];
  const occupied = bindings.find(
    (binding) => binding.membershipId === target.id && binding.senderId !== input.senderId,
  );
  const placeholder = occupied?.senderId.startsWith(WORK_BOT_DELEGATED_SENDER_PREFIX)
    ? occupied
    : null;
  if (occupied && !placeholder) {
    return session.persist(
      input,
      intent,
      {
        outcome: "MEMBER_ALREADY_CLAIMED",
        reply: `${target.displayName} 已经绑定其他微信，请联系店主或经理在网页解除原绑定。`,
      },
      group,
    );
  }
  const current = bindings.find((binding) => binding.senderId === input.senderId);
  if (current?.activeWorkRecordId && current.membershipId !== target.id) {
    return session.persist(
      input,
      intent,
      {
        outcome: "ACTIVE_RECORD_BLOCKS_REBIND",
        reply: "你还有一条进行中的记工，请先下工后再重新绑定。",
      },
      group,
    );
  }
  if (placeholder && current && current.id !== placeholder.id) {
    return session.persist(
      input,
      intent,
      {
        outcome: "MEMBER_ALREADY_BOUND",
        reply: "这个微信已经代表另一名员工，请先下工并由管理员解除原绑定。",
      },
      group,
    );
  }
  const now = new Date().toISOString();
  let bindingId: string;
  if (placeholder) {
    bindingId = placeholder.id;
    session.writes.push(
      database
        .prepare(
          `UPDATE work_bot_member_bindings SET sender_id = ?, verified_at = NULL, version = version + 1, updated_at = ?
      WHERE id = ?`,
        )
        .bind(input.senderId, now, bindingId),
    );
  } else if (current) {
    bindingId = current.id;
    session.writes.push(
      database
        .prepare(
          `UPDATE work_bot_member_bindings SET membership_id = ?,
      verified_at = CASE WHEN membership_id = ? THEN verified_at ELSE NULL END, version = version + 1, updated_at = ? WHERE id = ?`,
        )
        .bind(target.id, target.id, now, bindingId),
    );
  } else {
    bindingId = crypto.randomUUID();
    session.writes.push(
      database
        .prepare(
          `INSERT INTO work_bot_member_bindings (id, group_binding_id, sender_id, membership_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(bindingId, group.id, input.senderId, target.id, now, now),
    );
  }
  session.audit({
    storeId: group.storeId,
    actorMembershipId: target.id,
    action: "work_bot.member_bound",
    entityType: "work_bot_member_binding",
    entityId: bindingId,
    before: placeholder
      ? { membershipId: placeholder.membershipId, senderId: "delegated-placeholder" }
      : current
        ? { membershipId: current.membershipId, senderId: current.senderId }
        : null,
    after: { membershipId: target.id, displayName: target.displayName, senderId: input.senderId },
  });
  return session.persist(
    input,
    intent,
    { outcome: "MEMBER_BOUND", reply: `✅ 绑定成功：这个微信现在代表 ${target.displayName}。` },
    group,
  );
}

async function handleEvent(session: BotSession, input: WorkBotEventInput): Promise<BotReply> {
  const evidence = followUpEvidence(input);
  const confirmation = workBotConfirmation(input.rawText);
  let intent: WorkBotParsedIntent = input.parsedIntent ?? parseWorkBotMessage(evidence);
  const evidenceRejected = !parsedIntentAppearsInRawText(intent, evidence);
  if (evidenceRejected) intent = { kind: "HELP" };
  if (confirmation) return resolvePreview(session, input, confirmation);
  switch (intent.kind) {
    case "BATCH":
    case "START":
    case "ADJUST":
    case "FINISH":
    case "MANAGE":
      return reviewChange(session, input, evidence, intent);
    case "BIND_STORE":
      return bindStore(session, input, intent);
    case "BIND_MEMBER":
      return bindMember(session, input, intent);
    case "QUERY":
      return queryWork(session, input, intent);
    case "BOARD":
      return board(session, input, intent);
    case "HELP":
      return session.persist(input, intent, {
        outcome: evidenceRejected ? "INTENT_EVIDENCE_REJECTED" : "HELP",
        reply: evidenceRejected
          ? "AI 已返回解析结果，但与消息原文的校验未通过，本次没有记账。请重试或到网页核对。"
          : WORK_BOT_HELP_REPLY,
      });
  }
}

export async function langbotWorkEvents(context: ApiContext): Promise<Response> {
  const key = validate(
    idempotencyKeySchema.safeParse(context.request.headers.get("Idempotency-Key") ?? undefined),
  );
  const input = validate(workBotEventSchema.safeParse(await readForm(context.request)));
  const secret = requireSecret(context);
  if (key !== `wechatpad:${input.botId}:${input.messageId}`) {
    throw botError(400, {
      code: "WORK_BOT_IDEMPOTENCY_MISMATCH",
      messageZh: "幂等编号与机器人消息不一致",
    });
  }
  const budget = new BotQueryBudget();
  const counted = countedContext(context, budget);
  const { database } = counted;
  const existing = await findOperation(database, input);
  const session = new BotSession(counted, secret, 0, budget);
  if (existing) {
    const reply = checkedOperationReply(existing, input);
    if (existing.intent !== "QUERY" && existing.intent !== "BOARD") return apiResponse(reply, 201);
    const query = workBotParsedIntentSchema.parse(JSON.parse(existing.parsedJson!));
    if (query.kind === "QUERY")
      return apiResponse(await queryWork(session, input, query, false), 201);
    if (query.kind === "BOARD") return apiResponse(await board(session, input, query, false), 201);
    return apiResponse(reply, 201);
  }
  const fenced = new BotSession(counted, secret, await writeEpoch(database), budget);
  try {
    const result = await handleEvent(fenced, input);
    await fenced.commit();
    return apiResponse(result, 201);
  } catch (error) {
    if (error instanceof Error && error.name === "DomainError") {
      throw botError(400, {
        code: (error as Error & { code: string }).code,
        messageZh: error.message,
      });
    }
    if (error instanceof RangeError)
      throw botError(400, { code: "AMOUNT_TOTAL_TOO_LARGE", messageZh: "金额超出系统允许范围" });
    if (!(error instanceof ApiHttpError) && uniqueViolation(error, "work_bot_operations")) {
      const duplicate = await findOperation(database, input);
      if (duplicate) return apiResponse(checkedOperationReply(duplicate, input), 201);
      if (input.followUp) {
        const source = { ...input, ...input.followUp };
        const duplicateSource = await findOperation(database, source);
        if (duplicateSource)
          return apiResponse(checkedOperationReply(duplicateSource, source), 201);
      }
    }
    throw error;
  } finally {
    fenced.notify();
  }
}
