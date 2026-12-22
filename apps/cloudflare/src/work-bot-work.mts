import type { TrustedWorkBot } from "./api-http.mts";
import { automaticDiscounts } from "../../api/src/common/automatic-discounts.ts";
import {
  chooseServicePriceOption,
  describeServicePrice,
  servicePriceSnapshot,
  ServicePriceSelectionError,
  type PriceOption,
} from "../../api/src/common/service-price-selection.ts";
import { normalizeDisplayName } from "../../api/src/stores/display-name.ts";
import { normalizeWorkBotValue } from "../../api/src/work-bot/work-bot.parser.ts";
import { workBotStartTime } from "./work-bot-start-time.mts";
import {
  formatWorkBotMoney,
  formatWorkBotTime,
  parseWorkBotDollarValue,
  WORK_BOT_DELEGATED_SENDER_PREFIX,
  workBotCommandKey,
  workBotIntegrationActorId,
  workBotManagementChanges,
  WorkBotRequestError,
} from "../../api/src/work-bot/work-bot-values.ts";
import {
  confirmPaymentSchema,
  updateWorkRecordSchema,
  type UpdateWorkRecordInput,
} from "../../../packages/contracts/src/work-record.ts";
import type { WorkBotParsedIntent } from "../../../packages/contracts/src/work-bot.ts";
import { resolveCommission } from "../../../packages/domain/src/commission.ts";
import { multiplyByBps } from "../../../packages/domain/src/money.ts";
import { hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import { validate } from "./api-http.mts";
import { ensureBoardMembership, requireOpenDay } from "./board-d1.mts";
import { moneyProjection, restoreMoneyColumns } from "./d1-values.mts";
import { invokeApiRoute } from "./internal-invoke.mts";
import { assertOneChanged } from "./store-command.mts";
import type { StoreScope } from "./store-scope.mts";
import { botError, uniqueViolation, type BotInput, type BotSession } from "./work-bot-d1.mts";
import {
  boundMemberIdentity,
  requireBoundMember,
  reviewOf,
  reviewScope,
  type BotActor,
  type BotStep,
} from "./work-bot-members.mts";
import { boardMembers } from "./work-bot-reports.mts";
import { workBotAvailability } from "../../api/src/work-bot/work-bot-availability.ts";

type Row = Record<string, unknown>;
type StartIntent = Extract<WorkBotParsedIntent, { kind: "START" }>;
type FinishIntent = Extract<WorkBotParsedIntent, { kind: "FINISH" | "ADJUST" }>;
type ManageIntent = Extract<WorkBotParsedIntent, { kind: "MANAGE" }>;
interface CatalogOption extends PriceOption {
  automaticDiscountAmountCents: bigint | null;
  automaticDiscountRateBps: number | null;
}

const optionColumns = `p.id, p.duration_minutes AS durationMinutes, p.price_option_label AS priceOptionLabel,
  p.automatic_discount_rate_bps AS automaticDiscountRateBps,
  CAST(p.price_cents AS TEXT) AS priceText, CAST(p.automatic_discount_amount_cents AS TEXT) AS automaticText`;

function readOption(row: Row): CatalogOption {
  return {
    id: row.id as string,
    durationMinutes: row.durationMinutes as number,
    priceOptionLabel: row.priceOptionLabel as string | null,
    priceCents: BigInt(row.priceText as string),
    automaticDiscountRateBps: row.automaticDiscountRateBps as number | null,
    automaticDiscountAmountCents:
      row.automaticText === null ? null : BigInt(row.automaticText as string),
  };
}

function dollars(value: string) {
  try {
    return parseWorkBotDollarValue(value);
  } catch (error) {
    if (error instanceof WorkBotRequestError) throw botError(400, error.response);
    throw error;
  }
}

function priceChoice<T extends PriceOption>(
  options: readonly T[],
  selection: Parameters<typeof chooseServicePriceOption>[1],
) {
  try {
    return chooseServicePriceOption(options, selection);
  } catch (error) {
    if (error instanceof ServicePriceSelectionError) throw botError(400, error.details);
    throw error;
  }
}

/**
 * D1 queries each work-record route uses when the bot runs it (checked in tests/work-bot-budget.test.ts), plus headroom.
 * A step's cost adds the final read of the record.
 */
export const workBotRouteQueries = {
  save: 7,
  patch: 7,
  confirmPayment: 6,
  visibility: 6,
  create: 7,
} as const;

/** Runs a work-record route as the bound member, with the same validation, permissions and receipts as the web forms. */
async function workRecordCommand(
  session: BotSession,
  member: TrustedWorkBot,
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  body: unknown,
  key: string,
) {
  const result = await invokeApiRoute(session.context, {
    method,
    path,
    body,
    idempotencyKey: key,
    actingWorkBot: member,
  });
  // The route has committed its own D1 batch: a later failure must not reopen the preview that led here.
  session.routeCommitted = true;
  return result.body as Row;
}

/** NAS `WorkBotAccess` downgrades an unverified identity to employee rights. The work-record routes enforce the same ceiling; this check answers before a preview is offered. */
function employeeCeiling(actor: BotActor, check: () => void) {
  if (actor.scope.role !== actor.realRole) check();
}

const memberSearch = `SELECT id, display_name AS displayName, display_name_normalized AS normalized FROM store_memberships
  WHERE store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL AND is_service_provider = 1 ORDER BY display_name, id`;

function fuzzyMembers<T extends { displayName: string; normalized: string }>(
  members: T[],
  name: string,
) {
  const target = normalizeDisplayName(name);
  const exact = members.filter((member) => member.normalized === target);
  return exact.length
    ? exact
    : members.filter(
        (member) => member.normalized.includes(target) || target.includes(member.normalized),
      );
}

export async function planStart(
  session: BotSession,
  input: BotInput,
  intent: StartIntent,
): Promise<BotStep> {
  const bound = await requireBoundMember(session, input, intent);
  if ("reply" in bound) return { reply: bound.reply };
  const { group, binding: actorBinding } = bound;
  const { database } = session;
  const store = group.store;
  const isCatalogId = /^[0-9a-f-]{36}$/i.test(intent.serviceAlias);
  const aliasKey = [group.storeId, normalizeWorkBotValue(intent.serviceAlias)];
  const [membersResult, aliasResult, aliasOptions, itemResult, itemOptions] =
    await database.batch<Row>([
      database
        .prepare(intent.memberName ? memberSearch : "SELECT NULL WHERE ? IS NULL AND 0")
        .bind(group.storeId),
      database
        .prepare(
          `SELECT a.alias, a.duration_minutes AS aliasDuration, a.is_enabled AS aliasEnabled, i.id, i.full_name AS fullName,
        i.short_name AS shortName, i.duration_minutes AS durationMinutes, i.default_commission_bps AS defaultCommissionBps,
        i.is_enabled AS isEnabled, i.deleted_at AS deletedAt
      FROM work_bot_aliases a JOIN service_items i ON i.id = a.service_item_id WHERE a.store_id = ? AND a.alias_normalized = ?`,
        )
        .bind(...aliasKey),
      database
        .prepare(
          `SELECT ${optionColumns} FROM service_item_price_options p WHERE p.service_item_id =
      (SELECT service_item_id FROM work_bot_aliases WHERE store_id = ? AND alias_normalized = ?) ORDER BY p.rowid`,
        )
        .bind(...aliasKey),
      database
        .prepare(
          `SELECT i.id, i.full_name AS fullName, i.short_name AS shortName, i.duration_minutes AS durationMinutes,
        i.default_commission_bps AS defaultCommissionBps, i.is_enabled AS isEnabled, i.deleted_at AS deletedAt
      FROM service_items i WHERE i.id = ? AND i.store_id = ? AND i.is_enabled = 1 AND i.deleted_at IS NULL`,
        )
        .bind(isCatalogId ? intent.serviceAlias.toLowerCase() : null, group.storeId),
      database
        .prepare(
          `SELECT ${optionColumns} FROM service_item_price_options p JOIN service_items i ON i.id = p.service_item_id
      WHERE i.id = ? AND i.store_id = ? ORDER BY p.rowid`,
        )
        .bind(isCatalogId ? intent.serviceAlias.toLowerCase() : null, group.storeId),
    ]);
  let targetMembershipId = actorBinding.membershipId;
  if (intent.memberName) {
    const members = membersResult!.results as unknown as {
      id: string;
      displayName: string;
      normalized: string;
    }[];
    const fuzzy = fuzzyMembers(members, intent.memberName);
    if (fuzzy.length !== 1) {
      const list = (fuzzy.length ? fuzzy : members)
        .slice(0, 8)
        .map((member) => member.displayName)
        .join("、");
      return {
        reply: {
          outcome: "TARGET_MEMBER_AMBIGUOUS",
          reply:
            fuzzy.length > 1
              ? `员工姓名不唯一，请输入完整姓名：${list}`
              : `没有唯一匹配的在职员工。可选：${list || "暂无"}`,
        },
      };
    }
    targetMembershipId = fuzzy[0]!.id;
  }
  const startAt = workBotStartTime(input.rawText, input.occurredAt, store.timezone);
  const businessDate = startAt ? session.businessDate(startAt, store.timezone) : null;
  const aliasRow = aliasResult!.results[0];
  const itemRow = itemResult!.results[0];
  // AI returns a catalog ID; legacy aliases still support already queued messages.
  const alias = itemRow
    ? {
        alias: itemRow.shortName as string,
        durationMinutes: itemRow.durationMinutes as number,
        isEnabled: true,
        item: itemRow,
        options: itemOptions!.results,
      }
    : aliasRow
      ? {
          alias: aliasRow.alias as string,
          durationMinutes: aliasRow.aliasDuration as number,
          isEnabled: Boolean(aliasRow.aliasEnabled),
          item: aliasRow,
          options: aliasOptions!.results,
        }
      : null;
  const instant = startAt?.toISOString() ?? null;
  const itemId = (alias?.item.id as string | undefined) ?? null;
  const [targetResult, otherResult, employeeResult, defaultResult, itemCommissionResult] =
    await database.batch<Row>([
      database
        .prepare(
          `SELECT id, version, active_work_record_id AS activeWorkRecordId FROM work_bot_member_bindings
      WHERE group_binding_id = ? AND membership_id = ?`,
        )
        .bind(group.id, targetMembershipId),
      database
        .prepare(
          "SELECT active_work_record_id AS activeWorkRecordId FROM work_bot_member_bindings WHERE membership_id = ? AND active_work_record_id IS NOT NULL LIMIT 1",
        )
        .bind(targetMembershipId),
      database
        .prepare(
          `SELECT id, display_name AS displayName, default_commission_bps AS defaultCommissionBps FROM store_memberships
      WHERE id = ? AND store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL AND is_service_provider = 1`,
        )
        .bind(targetMembershipId, group.storeId),
      database
        .prepare(
          `SELECT commission_bps FROM employee_default_commissions WHERE store_id = ? AND membership_id = ? AND effective_from <= ?
      AND (effective_to IS NULL OR effective_to > ?) ORDER BY effective_from DESC LIMIT 1`,
        )
        .bind(group.storeId, targetMembershipId, instant, instant),
      database
        .prepare(
          `SELECT commission_bps FROM employee_item_commissions WHERE store_id = ? AND membership_id = ? AND item_type = 'SERVICE'
      AND item_id = ? AND effective_from <= ? AND (effective_to IS NULL OR effective_to > ?) ORDER BY effective_from DESC LIMIT 1`,
        )
        .bind(group.storeId, targetMembershipId, itemId, instant, instant),
    ]);
  const targetBinding = intent.memberName ? (targetResult!.results[0] ?? null) : null;
  const targetBindingId = intent.memberName
    ? ((targetBinding?.id as string | undefined) ?? null)
    : actorBinding.id;
  const targetBindingVersion = intent.memberName
    ? ((targetBinding?.version as number | undefined) ?? null)
    : actorBinding.version;
  const targetActive = intent.memberName
    ? ((targetBinding?.activeWorkRecordId as string | null | undefined) ?? null)
    : actorBinding.activeWorkRecordId;
  if (targetActive) {
    return {
      reply: {
        outcome: "WORK_ALREADY_ACTIVE",
        reply: intent.memberName
          ? "该员工已经有一条进行中的机器人记工，请先下工。"
          : "你已经有一条进行中的机器人记工，请先下工。",
        recordId: targetActive,
      },
    };
  }
  const other = otherResult!.results[0]?.activeWorkRecordId as string | undefined;
  if (other)
    return {
      reply: {
        outcome: "WORK_ALREADY_ACTIVE",
        reply: "这个员工已经在另一个群里有一条进行中的机器人记工，请回原群下工。",
        recordId: other,
      },
    };
  if (!alias || !alias.isEnabled || !alias.item.isEnabled || alias.item.deletedAt) {
    return {
      reply: {
        outcome: "SERVICE_ALIAS_UNKNOWN",
        reply: `没有配置“${intent.serviceAlias}”对应的可用项目，请让店主或经理检查项目和记工说明。`,
      },
    };
  }
  if (intent.durationSource === "SKILL" && !store.workBotInstructions.trim()) {
    return {
      reply: {
        outcome: "SERVICE_DURATION_UNKNOWN",
        reply: "店铺尚未配置默认时长说明，请在消息中说明服务时长。",
      },
    };
  }
  const item = alias.item;
  const options = alias.options.map(readOption);
  const durationMinutes = intent.durationMinutes ?? alias.durationMinutes;
  let option: CatalogOption;
  try {
    option = chooseServicePriceOption(options, {
      durationMinutes,
      evidence:
        input.servicePriceEvidence === null
          ? undefined
          : (input.servicePriceEvidence ?? input.rawText),
    });
  } catch (error) {
    if (!(error instanceof ServicePriceSelectionError)) throw error;
    const ambiguous = error.details.code === "SERVICE_PRICE_OPTION_AMBIGUOUS";
    return {
      reply: {
        outcome: ambiguous ? "SERVICE_PRICE_OPTION_AMBIGUOUS" : "SERVICE_DURATION_UNKNOWN",
        reply: ambiguous
          ? `${item.shortName} ${durationMinutes} 分钟。 ${error.details.messageZh}。请重发完整上工指令，例如「上工 ${item.shortName} ${durationMinutes}分钟 档价 ${formatWorkBotMoney(options.find((entry) => entry.durationMinutes === durationMinutes)!.priceCents)}」。`
          : `${item.shortName} 没有 ${durationMinutes} 分钟这个价格档，请检查项目设置。`,
      },
    };
  }
  if (!startAt || !businessDate) {
    return {
      reply: {
        outcome: "START_TIME_UNCLEAR",
        reply:
          "上工时间不明确，尚未记工。请注明最近的实际开始时间，例如‘下午1:00 上工，大力60’；历史补录请在网页处理。",
      },
    };
  }
  const actor = await reviewScope(session, store, actorBinding, businessDate);
  const employee = employeeResult!.results[0];
  if (!employee)
    return { reply: { outcome: "MEMBER_INACTIVE", reply: "绑定的员工已停用，请联系管理员处理。" } };
  const employeeDefaultBps =
    (defaultResult!.results[0]?.commission_bps as number | undefined) ??
    (employee.defaultCommissionBps as number | null);
  const employeeItemBps =
    (itemCommissionResult!.results[0]?.commission_bps as number | undefined) ?? null;
  const commission = resolveCommission({
    employeeItemBps,
    itemDefaultBps: item.defaultCommissionBps as number | null,
    employeeDefaultBps,
    storeDefaultBps: store.globalCommissionBps,
  });
  const discounts = automaticDiscounts(store, businessDate, {
    ...option,
    amountCents: option.priceCents,
  });
  const discountTotal = discounts.reduce((sum, discount) => sum + discount.amountCents, 0n);
  const wage = multiplyByBps(option.priceCents, commission.bps);
  const endAt = new Date(startAt.getTime() + durationMinutes * 60_000);
  const displayName = employee.displayName as string;
  const review = reviewOf(
    `${displayName} 上工｜${item.shortName} ${describeServicePrice(option)}｜${businessDate} ${formatWorkBotTime(startAt, store.timezone)}｜项目金额 ${formatWorkBotMoney(option.priceCents)}`,
    actor.scope.historical,
    [
      actor.scope,
      employee.id,
      item.id,
      option.id,
      startAt,
      durationMinutes,
      option.priceCents,
      commission.bps,
      discounts,
    ],
  );
  // A batch reply keeps only the first line of each start, so a batch child skips the board read.
  return {
    review,
    cost: input.batchChild ? 0 : 1,
    execute: async () => {
      const actorId = workBotIntegrationActorId(session.secret);
      const recordId = crypto.randomUUID();
      const now = new Date().toISOString();
      const auditId = crypto.randomUUID();
      const snapshot = servicePriceSnapshot(option);
      const money = (value: bigint) => value.toString();
      const writes: D1PreparedStatement[] = [
        requireOpenDay(database, group.storeId, businessDate),
        database
          .prepare(
            `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot, business_cutoff_snapshot,
        start_at, end_at, actual_duration_minutes, status, main_service_amount_cents, addon_total_cents, gross_fee_base_cents, discount_total_cents,
        discounted_fee_performance_cents, main_service_wage_cents, addon_wage_cents, total_large_fee_wage_cents, created_by, updated_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PAYMENT', ?, 0, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
          )
          .bind(
            recordId,
            group.storeId,
            employee.id,
            businessDate,
            store.timezone,
            store.businessCutoffLocal,
            startAt.toISOString(),
            endAt.toISOString(),
            durationMinutes,
            money(option.priceCents),
            money(option.priceCents),
            money(discountTotal),
            money(option.priceCents - discountTotal),
            money(wage),
            money(wage),
            actorId,
            actorId,
            now,
            now,
          ),
        database
          .prepare(
            `INSERT INTO work_record_service_snapshots (id, work_record_id, source_service_price_option_id, price_option_label, catalog_price_cents,
        source_service_item_id, is_custom, name, short_name, amount_cents, duration_minutes, automatic_discount_amount_cents, automatic_discount_rate_bps,
        commission_bps, commission_source, wage_cents) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            recordId,
            snapshot.sourceServicePriceOptionId,
            snapshot.priceOptionLabel,
            money(snapshot.catalogPriceCents),
            item.id,
            item.fullName,
            item.shortName,
            money(option.priceCents),
            durationMinutes,
            option.automaticDiscountAmountCents === null
              ? null
              : money(option.automaticDiscountAmountCents),
            option.automaticDiscountRateBps,
            commission.bps,
            commission.source,
            money(wage),
          ),
        ...discounts.map((discount) =>
          database
            .prepare(
              `INSERT INTO work_record_discount_snapshots (id, work_record_id, source_discount_item_id, is_custom,
        name, amount_cents, position, is_automatic, rate_bps) VALUES (?, ?, NULL, 0, ?, ?, ?, 1, NULL)`,
            )
            .bind(
              crypto.randomUUID(),
              recordId,
              discount.name,
              money(discount.amountCents),
              discount.position,
            ),
        ),
        ...ensureBoardMembership(
          database,
          { storeId: group.storeId, actorId } as StoreScope,
          businessDate,
          employee.id as string,
          now,
          auditId,
        ),
      ];
      let claimId = targetBindingId;
      let claimVersion = targetBindingVersion;
      if (!claimId || claimVersion === null) {
        claimId = crypto.randomUUID();
        claimVersion = 1;
        writes.push(
          database
            .prepare(
              `INSERT INTO work_bot_member_bindings (id, group_binding_id, sender_id, membership_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              claimId,
              group.id,
              `${WORK_BOT_DELEGATED_SENDER_PREFIX}${targetMembershipId}`,
              targetMembershipId,
              now,
              now,
            ),
        );
      }
      writes.push(
        database
          .prepare(
            `UPDATE work_bot_member_bindings SET active_work_record_id = ?, version = version + 1, updated_at = ?
        WHERE id = ? AND active_work_record_id IS NULL AND version = ?`,
          )
          .bind(recordId, now, claimId, claimVersion),
        assertOneChanged(database),
      );
      session.writes.push(...writes);
      session.audit({
        id: auditId,
        storeId: group.storeId,
        actorMembershipId: employee.id as string,
        action: "work_bot.work_started",
        entityType: "work_record",
        entityId: recordId,
        businessDate,
        after: {
          employeeMembershipId: employee.id,
          requestedByMembershipId: actorBinding.membershipId,
          alias: alias.alias,
          serviceItemId: item.id,
          ...snapshot,
          catalogPriceCents: option.priceCents.toString(),
          durationMinutes,
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
          amountCents: option.priceCents.toString(),
          status: "PENDING_PAYMENT",
        },
      });
      session.conflict = (error) => {
        if (error.message.includes("MASSAGE_NOTE_VERSION_CHANGED")) {
          throw botError(409, {
            code: "WORK_BOT_CONCURRENT_START",
            messageZh: "另一条上工指令正在处理，请刷新后重试",
          });
        }
        if (uniqueViolation(error, "work_bot_member_bindings")) {
          throw botError(409, {
            code: "WORK_BOT_CONCURRENT_START",
            messageZh: "这个员工的另一条上工指令正在处理，请回原群核对",
          });
        }
      };
      const current = new Date();
      const availability = input.batchChild
        ? ""
        : workBotAvailability(
            await boardMembers(session, store, current, {
              membershipId: employee.id as string,
              displayName,
              businessDate,
              startAt,
              endAt,
            }),
            current,
            store.timezone,
          );
      return session.persist(
        input,
        intent,
        {
          outcome: "WORK_STARTED",
          reply: `✅ ${displayName} 已上工：${item.shortName} ${describeServicePrice(option)}，开始 ${formatWorkBotTime(startAt, store.timezone)}，预计 ${formatWorkBotTime(endAt, store.timezone)}。\n${availability}`,
          recordId,
          businessDate,
        },
        group,
      );
    },
  };
}

const finalRecordQueries = (database: D1Database, recordId: string) => [
  database
    .prepare(
      `SELECT r.status, r.business_date, r.is_highlighted, ${moneyProjection("r", [
        "main_service_amount_cents",
        "addon_total_cents",
        "discount_total_cents",
        "discounted_fee_performance_cents",
        "actual_service_collected_cents",
        "total_tip_cents",
      ])}
    FROM work_records r WHERE r.id = ?`,
    )
    .bind(recordId),
  database
    .prepare(
      "SELECT name FROM work_record_discount_snapshots WHERE work_record_id = ? ORDER BY position, id",
    )
    .bind(recordId),
  database
    .prepare(
      "SELECT name FROM work_record_addon_snapshots WHERE work_record_id = ? ORDER BY position, id",
    )
    .bind(recordId),
];

async function finalRecord(session: BotSession, recordId: string) {
  const [record, discounts, addons] = await session.database.batch<Row>(
    finalRecordQueries(session.database, recordId),
  );
  const row = restoreMoneyColumns(record!.results[0]!);
  return {
    status: row.status as string,
    businessDate: row.business_date as string,
    isHighlighted: Boolean(row.is_highlighted),
    mainServiceAmountCents: row.main_service_amount_cents as bigint,
    addonTotalCents: row.addon_total_cents as bigint,
    discountTotalCents: row.discount_total_cents as bigint,
    discountedFeePerformanceCents: row.discounted_fee_performance_cents as bigint,
    actualServiceCollectedCents: row.actual_service_collected_cents as bigint | null,
    totalTipCents: row.total_tip_cents as bigint | null,
    discountNames: discounts!.results.map((item) => item.name as string),
    addonNames: addons!.results.map((item) => item.name as string),
  };
}

function allZero(payment: Record<string, unknown>) {
  return [
    "cashServiceCents",
    "cardServiceCents",
    "giftCardServiceCents",
    "cashTipCents",
    "cardTipCents",
    "giftCardTipCents",
  ].every((field) => (payment[field] ?? 0) === 0);
}

/**
 * NAS `update` followed by `confirmPayment` in one transaction. `/save` commits both atomically, but it reopens an all-zero
 * payment as pending, so a zero payment is confirmed through the two separate routes as NAS does.
 */
async function updateAndPay(
  session: BotSession,
  uid: TrustedWorkBot,
  storeId: string,
  recordId: string,
  details: UpdateWorkRecordInput,
  payment: Record<string, unknown>,
  key: string,
) {
  const base = `/stores/${storeId}/work-records/${recordId}`;
  if (!allZero(payment)) {
    await workRecordCommand(
      session,
      uid,
      "POST",
      `${base}/save`,
      { details, payment: { ...payment, version: details.version } },
      key,
    );
    return;
  }
  const updated = await workRecordCommand(session, uid, "PATCH", base, details, key);
  await workRecordCommand(
    session,
    uid,
    "POST",
    `${base}/confirm-payment`,
    { ...payment, version: updated.version },
    key,
  );
}

export async function planFinish(
  session: BotSession,
  input: BotInput,
  intent: FinishIntent,
): Promise<BotStep> {
  const bound = await requireBoundMember(session, input, intent);
  if ("reply" in bound) return { reply: bound.reply };
  const { group, binding } = bound;
  const { database } = session;
  let targetId: string | undefined =
    intent.recordId && !intent.memberName ? undefined : binding.membershipId;
  if (intent.memberName) {
    const { results } = await database
      .prepare(
        `SELECT id FROM store_memberships WHERE store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL
      AND display_name_normalized = ?`,
      )
      .bind(group.storeId, normalizeDisplayName(intent.memberName))
      .all<Row>();
    if (results.length !== 1)
      return {
        reply: {
          outcome: "TARGET_MEMBER_AMBIGUOUS",
          reply: "没有唯一匹配的在职员工，请输入完整姓名。",
        },
      };
    targetId = results[0]!.id as string;
  }
  const clauses = ["r.store_id = ?", "r.deleted_at IS NULL", "r.start_at <= ?"];
  const args: unknown[] = [group.storeId, new Date(input.occurredAt).toISOString()];
  if (intent.recordId) {
    clauses.push("r.id = ?");
    args.push(intent.recordId);
  }
  if (targetId) {
    clauses.push("r.employee_membership_id = ?");
    args.push(targetId);
  }
  clauses.push(
    !intent.recordId || intent.kind === "FINISH"
      ? "r.status = 'PENDING_PAYMENT'"
      : "r.status <> 'PLACEHOLDER'",
  );
  const selected = `WITH selected AS (SELECT r.id FROM work_records r WHERE ${clauses.join(" AND ")} LIMIT 2)`;
  const [records, discountRows, addonRows, discountCatalog, addonCatalog] =
    await database.batch<Row>([
      database
        .prepare(
          `${selected} SELECT r.id, r.version, r.status, r.business_date, m.display_name, s.short_name FROM selected x
      JOIN work_records r ON r.id = x.id JOIN store_memberships m ON m.id = r.employee_membership_id
      LEFT JOIN work_record_service_snapshots s ON s.work_record_id = r.id`,
        )
        .bind(...args),
      database
        .prepare(
          `${selected} SELECT d.work_record_id, d.source_discount_item_id, d.is_custom, d.name, d.is_automatic, d.rate_bps,
      CAST(d.amount_cents AS TEXT) AS amount FROM work_record_discount_snapshots d JOIN selected x ON x.id = d.work_record_id
      ORDER BY d.position, d.id`,
        )
        .bind(...args),
      database
        .prepare(
          `${selected} SELECT a.work_record_id, a.source_addon_item_id, a.is_custom, a.name, a.short_name, a.duration_minutes,
      CAST(a.amount_cents AS TEXT) AS amount FROM work_record_addon_snapshots a JOIN selected x ON x.id = a.work_record_id
      ORDER BY a.position, a.id`,
        )
        .bind(...args),
      database
        .prepare(
          `SELECT id, name, short_name, rate_bps, CAST(amount_cents AS TEXT) AS amount FROM discount_items
      WHERE store_id = ? AND is_enabled = 1 AND deleted_at IS NULL ORDER BY rowid`,
        )
        .bind(group.storeId),
      database
        .prepare(
          `SELECT id, name, short_name, duration_minutes, CAST(amount_cents AS TEXT) AS amount FROM addon_items
      WHERE store_id = ? AND is_enabled = 1 AND deleted_at IS NULL ORDER BY rowid`,
        )
        .bind(group.storeId),
    ]);
  if (records!.results.length !== 1) {
    const found = records!.results.length;
    return {
      reply: {
        outcome: found ? "ACTIVE_WORK_AMBIGUOUS" : "NO_ACTIVE_WORK",
        reply: found
          ? "该员工有多条待付款记工，请查询待付款列表后指定完整记录编号。"
          : "没有找到对应记工，请先上工或核对编号。",
      },
    };
  }
  const record = records!.results[0]!;
  const recordId = record.id as string;
  const details: UpdateWorkRecordInput = { version: record.version as number };
  if (intent.isHighlighted !== undefined) details.isHighlighted = intent.isHighlighted;
  if (intent.discounts?.length) {
    details.discounts = discountRows!.results
      .filter((item) => !item.is_automatic)
      .map((item) => ({
        sourceItemId: item.source_discount_item_id as string | null,
        isCustom: Boolean(item.is_custom),
        name: item.name as string,
        amountCents: Number(item.amount),
        rateBps: item.rate_bps as number | null,
      }));
    for (const selection of intent.discounts) {
      if (selection.action === "REMOVE") {
        const existing: NonNullable<UpdateWorkRecordInput["discounts"]> = details.discounts.filter(
          (item) => normalizeWorkBotValue(item.name) === normalizeWorkBotValue(selection.name),
        );
        if (existing.length !== 1) throw botError(400, `记工中没有唯一的折扣「${selection.name}」`);
        details.discounts = details.discounts.filter((item) => item !== existing[0]);
      } else {
        const items = discountCatalog!.results.filter((item) =>
          [item.name, item.short_name].some(
            (name) =>
              normalizeWorkBotValue(name as string) === normalizeWorkBotValue(selection.name),
          ),
        );
        if (items.length !== 1)
          return {
            reply: {
              outcome: "DISCOUNT_UNKNOWN",
              reply: `折扣「${selection.name}」没有唯一配置，未修改记工。`,
            },
          };
        const item = items[0]!;
        if (!details.discounts.some((entry) => entry.sourceItemId === item.id)) {
          details.discounts.push({
            sourceItemId: item.id as string,
            isCustom: false,
            name: item.name as string,
            amountCents: Number(item.amount),
            rateBps: item.rate_bps as number | null,
          });
        }
      }
    }
  }
  if (intent.addons?.length) {
    details.addons = addonRows!.results.map((item) => ({
      sourceItemId: item.source_addon_item_id as string | null,
      isCustom: Boolean(item.is_custom),
      name: item.name as string,
      shortName: item.short_name as string,
      amountCents: Number(item.amount),
      durationMinutes: item.duration_minutes as number | null,
    }));
    for (const selection of intent.addons) {
      if (selection.action === "REMOVE") {
        const existing: NonNullable<UpdateWorkRecordInput["addons"]> = details.addons.filter(
          (item) => normalizeWorkBotValue(item.name) === normalizeWorkBotValue(selection.name),
        );
        if (existing.length !== 1) throw botError(400, `记工中没有唯一的加项「${selection.name}」`);
        details.addons = details.addons.filter((item) => item !== existing[0]);
      } else {
        const items = addonCatalog!.results.filter(
          (item) =>
            normalizeWorkBotValue(item.name as string) === normalizeWorkBotValue(selection.name),
        );
        if (items.length !== 1)
          return {
            reply: {
              outcome: "ADDON_UNKNOWN",
              reply: `加项「${selection.name}」没有唯一配置，未修改记工。`,
            },
          };
        const item = items[0]!;
        if (!details.addons.some((entry) => entry.sourceItemId === item.id)) {
          details.addons.push({
            sourceItemId: item.id as string,
            isCustom: false,
            name: item.name as string,
            shortName: item.short_name as string,
            amountCents: Number(item.amount),
            durationMinutes: item.duration_minutes as number | null,
          });
        }
      }
    }
  }
  if (intent.kind === "FINISH") details.endAt = input.occurredAt;
  const store = group.store;
  const businessDate = record.business_date as string;
  const actor = await reviewScope(session, store, binding, businessDate);
  const changes = [
    ...(intent.discounts ?? []).map(
      (item) => `${item.action === "REMOVE" ? "移除" : "加"}折扣「${item.name}」`,
    ),
    ...(intent.addons ?? []).map(
      (item) => `${item.action === "REMOVE" ? "移除" : "加"}加项「${item.name}」`,
    ),
    ...(intent.isHighlighted === undefined ? [] : [intent.isHighlighted ? "高亮" : "取消高亮"]),
  ];
  const serviceCents = intent.kind === "FINISH" ? dollars(intent.serviceAmount) : 0n;
  const tipCents = intent.kind === "FINISH" ? dollars(intent.tipAmount) : 0n;
  if (intent.kind === "FINISH")
    changes.unshift(
      `${intent.paymentMethod === "CASH" ? "现金" : "刷卡"}大费 ${formatWorkBotMoney(serviceCents)}，小费 ${formatWorkBotMoney(tipCents)}`,
    );
  const displayName = record.display_name as string;
  const review = reviewOf(
    `${displayName} ${intent.kind === "FINISH" ? "下工" : "修改记工"}｜${businessDate} ${record.short_name ?? ""}｜${changes.join("；")}（编号 ${recordId}）`,
    actor.scope.historical || record.status === "CONFIRMED",
    [actor.scope, recordId, record.version, details, intent],
  );
  const uid = boundMemberIdentity(actor);
  const cost =
    1 +
    (intent.kind === "ADJUST"
      ? workBotRouteQueries.patch
      : serviceCents || tipCents
        ? workBotRouteQueries.save
        : workBotRouteQueries.patch + workBotRouteQueries.confirmPayment);
  return {
    review,
    cost,
    execute: async () => {
      const key = workBotCommandKey(input);
      const parsed = validate(updateWorkRecordSchema.safeParse(details));
      if (intent.kind === "FINISH") {
        const cash = intent.paymentMethod === "CASH";
        const payment = {
          cashServiceCents: cash ? Number(serviceCents) : 0,
          cardServiceCents: cash ? 0 : Number(serviceCents),
          cashTipCents: cash ? Number(tipCents) : 0,
          cardTipCents: cash ? 0 : Number(tipCents),
        };
        await updateAndPay(session, uid, group.storeId, recordId, parsed, payment, key);
      } else {
        await workRecordCommand(
          session,
          uid,
          "PATCH",
          `/stores/${group.storeId}/work-records/${recordId}`,
          parsed,
          key,
        );
      }
      session.stores.add(group.storeId);
      const final = await finalRecord(session, recordId);
      session.audit({
        storeId: group.storeId,
        actorMembershipId: binding.membershipId,
        action: intent.kind === "FINISH" ? "work_bot.work_finished" : "work_bot.work_adjusted",
        entityType: "work_record",
        entityId: recordId,
        businessDate,
        after: { requestedByMembershipId: binding.membershipId, messageId: input.messageId },
      });
      const actual = final.actualServiceCollectedCents;
      if (intent.kind === "FINISH") {
        const amounts: string[] = [];
        if (final.mainServiceAmountCents !== actual)
          amounts.push(`项目金额 ${formatWorkBotMoney(final.mainServiceAmountCents)}`);
        const lines: string[] = [];
        if (final.addonNames.length || final.addonTotalCents !== 0n) {
          amounts.push(`加项 ${formatWorkBotMoney(final.addonTotalCents)}`);
          if (final.addonNames.length) lines.push(`加项：${final.addonNames.join("、")}`);
        }
        if (final.discountNames.length || final.discountTotalCents !== 0n) {
          amounts.push(`折扣 ${formatWorkBotMoney(final.discountTotalCents)}`);
          if (final.discountNames.length) lines.push(`折扣项：${final.discountNames.join("、")}`);
        }
        const reply = [
          `✅ ${displayName} 已下工`,
          ...(amounts.length ? [amounts.join("；")] : []),
          `实收 ${actual === null ? "未收款" : formatWorkBotMoney(actual)}；小费 ${formatWorkBotMoney(final.totalTipCents ?? 0n)}${final.isHighlighted ? "；已高亮" : ""}`,
        ];
        if (lines.length) reply.push(lines.join("；"));
        if (actual !== null && actual !== final.discountedFeePerformanceCents) {
          const difference = actual - final.discountedFeePerformanceCents;
          reply.push(
            `⚠️ 金额不一致：应收 ${formatWorkBotMoney(final.discountedFeePerformanceCents)}，${difference < 0n ? "少收" : "多收"} ${formatWorkBotMoney(difference < 0n ? -difference : difference)}`,
          );
        }
        return session.persist(
          input,
          intent,
          { outcome: "WORK_FINISHED", recordId, businessDate, reply: reply.join("\n") },
          group,
        );
      }
      return session.persist(
        input,
        intent,
        {
          outcome: "WORK_ADJUSTED",
          recordId,
          businessDate,
          reply: `✅ ${displayName} 记工已更新\n项目金额 ${formatWorkBotMoney(final.mainServiceAmountCents)}；加项 ${formatWorkBotMoney(final.addonTotalCents)}；折扣 ${formatWorkBotMoney(final.discountTotalCents)}；折后大费 ${formatWorkBotMoney(final.discountedFeePerformanceCents)}\n实收 ${actual === null ? "未收款" : formatWorkBotMoney(actual)}；小费 ${formatWorkBotMoney(final.totalTipCents ?? 0n)}；${final.isHighlighted ? "已高亮" : "未高亮"}\n折扣项：${final.discountNames.join("、") || "无"}；加项：${final.addonNames.join("、") || "无"}\n编号 ${recordId}`,
        },
        group,
      );
    },
  };
}

function commissionOverrideForbidden(): never {
  throw botError(403, {
    code: "COMMISSION_OVERRIDE_FORBIDDEN",
    messageZh: "普通员工不能修改提成比例",
  });
}

export async function planManage(
  session: BotSession,
  input: BotInput,
  intent: ManageIntent,
): Promise<BotStep> {
  const bound = await requireBoundMember(session, input, intent);
  if ("reply" in bound) return { reply: bound.reply };
  const { group, binding } = bound;
  const { database } = session;
  const store = group.store;
  const employeeId = intent.create?.employeeMembershipId ?? intent.details?.employeeMembershipId;
  const serviceId = intent.create?.serviceItemId ?? intent.details?.serviceItemId;
  const [employeeResult, itemResult, optionResult] = await database.batch<Row>([
    database
      .prepare(
        `SELECT display_name AS displayName FROM store_memberships WHERE id = ? AND store_id = ? AND status = 'ACTIVE'
      AND deleted_at IS NULL AND is_service_provider = 1`,
      )
      .bind(employeeId ?? null, store.id),
    database
      .prepare(
        "SELECT short_name AS shortName, duration_minutes AS durationMinutes FROM service_items WHERE id = ? AND store_id = ? AND is_enabled = 1 AND deleted_at IS NULL",
      )
      .bind(serviceId ?? null, store.id),
    database
      .prepare(
        `SELECT ${optionColumns} FROM service_item_price_options p JOIN service_items i ON i.id = p.service_item_id
      WHERE i.id = ? AND i.store_id = ? AND i.is_enabled = 1 AND i.deleted_at IS NULL ORDER BY p.duration_minutes, p.rowid`,
      )
      .bind(serviceId ?? null, store.id),
  ]);
  const employee = employeeId
    ? employeeResult!.results[0]
      ? { displayName: employeeResult!.results[0]!.displayName as string }
      : null
    : null;
  const catalogRow = serviceId ? itemResult!.results[0] : undefined;
  const catalogItem = catalogRow
    ? {
        shortName: catalogRow.shortName as string,
        durationMinutes: catalogRow.durationMinutes as number,
        priceOptions: optionResult!.results.map((row) => {
          const option = readOption(row);
          return {
            id: option.id,
            durationMinutes: option.durationMinutes,
            priceCents: option.priceCents,
            priceOptionLabel: option.priceOptionLabel,
          };
        }),
      }
    : null;
  if ((employeeId && !employee) || (serviceId && !catalogItem))
    throw botError(400, "没有找到本店的可用员工或项目");
  const selection = intent.create?.serviceItemId
    ? intent.create
    : intent.details?.serviceItemId
      ? intent.details
      : undefined;
  const option =
    selection && catalogItem
      ? priceChoice(catalogItem.priceOptions, {
          durationMinutes: selection.serviceDurationMinutes,
          optionId: selection.servicePriceOptionId,
          evidence: input.rawText,
        })
      : undefined;
  if (selection && option) selection.servicePriceOptionId = option.id;
  const changes = workBotManagementChanges(
    intent,
    employee?.displayName,
    catalogItem && option
      ? `${catalogItem.shortName} · ${describeServicePrice(option)}`
      : catalogItem?.shortName,
  );
  const key = workBotCommandKey(input);
  if (intent.operation === "CREATE") {
    if (!intent.create || intent.recordId || intent.details || intent.payment)
      throw botError(400, "新增记工请提供完整员工、项目和开始时间");
    const businessDate = session.businessDate(new Date(intent.create.startAt), store.timezone);
    const actor = await reviewScope(session, store, binding, businessDate);
    const review = reviewOf(`补录记工｜${businessDate}｜${changes}`, true, [
      actor.scope,
      intent,
      employee,
      catalogItem,
    ]);
    const uid = boundMemberIdentity(actor);
    const create = intent.create;
    // Creating has no record version to reject a second run, so a confirmed preview always uses the same route key and
    // replays the first result instead of adding the record again.
    const createKey = input.previewId
      ? workBotCommandKey({
          botId: input.botId,
          groupId: input.groupId,
          messageId: `preview:${input.previewId}`,
        })
      : key;
    return {
      review,
      cost: workBotRouteQueries.create,
      execute: async () => {
        const created = await workRecordCommand(
          session,
          uid,
          "POST",
          `/stores/${store.id}/work-records`,
          create,
          createKey,
        );
        session.stores.add(store.id);
        return session.persist(
          input,
          intent,
          {
            outcome: "WORK_CREATED",
            recordId: created.id as string,
            businessDate: (created.businessDate as string).slice(0, 10),
            reply: `✅ 已新增记工，编号 ${created.id as string}`,
          },
          group,
        );
      },
    };
  }
  if (!intent.recordId || intent.create || (intent.operation === "PAYMENT" && intent.details))
    throw botError(400, "请指定完整记录编号，并将修改字段放在 UPDATE 中");
  const record = await database
    .prepare(
      `SELECT r.id, r.version, r.status, r.business_date, r.start_at, r.store_timezone_snapshot, m.display_name, s.short_name
    FROM work_records r JOIN store_memberships m ON m.id = r.employee_membership_id LEFT JOIN work_record_service_snapshots s ON s.work_record_id = r.id
    WHERE r.id = ? AND r.store_id = ? AND r.deleted_at ${intent.operation === "RESTORE" ? "IS NOT NULL" : "IS NULL"}`,
    )
    .bind(intent.recordId, store.id)
    .first<Row>();
  if (!record) throw botError(404, "没有找到本店的指定记工");
  if (record.status === "PLACEHOLDER" && !["DELETE", "RESTORE"].includes(intent.operation)) {
    throw botError(400, {
      code: "PLACEHOLDER_READ_ONLY",
      messageZh: "占位只能删除或恢复，不能修改或付款",
    });
  }
  const version = record.version as number;
  if (intent.operation === "UPDATE") {
    if (!intent.details || !Object.keys(intent.details).length)
      throw botError(400, "请说明要修改的记工字段");
    validate(updateWorkRecordSchema.safeParse({ ...intent.details, version }));
  }
  if (intent.operation === "DELETE" && (intent.details || intent.payment))
    throw botError(400, "删除不能同时修改记工");
  if (intent.payment) {
    if (intent.operation !== "UPDATE" && intent.operation !== "PAYMENT")
      throw botError(400, "操作不支持付款");
    validate(confirmPaymentSchema.safeParse({ ...intent.payment, version }));
  } else if (intent.operation === "PAYMENT") throw botError(400, "请提供付款明细");
  const businessDate = record.business_date as string;
  const actor = await reviewScope(session, store, binding, businessDate);
  const operation = { UPDATE: "修改", DELETE: "删除", RESTORE: "恢复", PAYMENT: "调整收款" }[
    intent.operation
  ];
  const review = reviewOf(
    `${operation}记工｜${record.display_name as string}｜${businessDate} ${(record.short_name as string | null) ?? ""}${changes ? `｜${changes}` : ""}（编号 ${record.id as string}）`,
    true,
    [actor.scope, record.id, version, intent, employee, catalogItem],
  );
  const uid = boundMemberIdentity(actor);
  const recordId = record.id as string;
  const paid = intent.payment ? !allZero(intent.payment) : false;
  const cost =
    1 +
    (intent.operation === "UPDATE"
      ? intent.payment
        ? paid
          ? workBotRouteQueries.save
          : workBotRouteQueries.patch + workBotRouteQueries.confirmPayment
        : workBotRouteQueries.patch
      : intent.operation === "PAYMENT"
        ? workBotRouteQueries.confirmPayment
        : workBotRouteQueries.visibility);
  return {
    review,
    cost,
    execute: async () => {
      const base = `/stores/${store.id}/work-records/${recordId}`;
      if (intent.operation === "UPDATE") {
        const details = validate(updateWorkRecordSchema.safeParse({ ...intent.details, version }));
        employeeCeiling(actor, () => {
          if (
            details.mainServiceCommissionBps !== undefined ||
            details.addons?.some((addon) => addon.commissionBps !== undefined)
          )
            commissionOverrideForbidden();
          if (
            details.startAt !== undefined &&
            Date.parse(details.startAt) !== Date.parse(record.start_at as string)
          ) {
            const moved = session.businessDate(
              details.startAt,
              record.store_timezone_snapshot as string,
            );
            if (
              moved !==
              session.businessDate(session.deviceNow(), record.store_timezone_snapshot as string)
            ) {
              throw botError(403, {
                code: "WORK_RECORD_WRITE_FORBIDDEN",
                messageZh: "普通员工只能修改当前营业日的记工",
              });
            }
          }
        });
        if (intent.payment) {
          const payment = validate(confirmPaymentSchema.safeParse({ ...intent.payment, version }));
          const { version: _version, ...amounts } = payment;
          await updateAndPay(session, uid, store.id, recordId, details, amounts, key);
        } else {
          await workRecordCommand(session, uid, "PATCH", base, details, key);
        }
      } else if (intent.operation === "DELETE") {
        await workRecordCommand(
          session,
          uid,
          "DELETE",
          base,
          { version, ...(intent.reason ? { reason: intent.reason } : {}) },
          key,
        );
      } else if (intent.operation === "RESTORE") {
        if (intent.details || intent.payment) throw botError(400, "恢复不能同时修改记工");
        employeeCeiling(actor, () => {
          if (!hasStoreCapability(actor.scope.role, "WORK_RECORD_WRITE_HISTORY")) {
            throw botError(403, {
              code: "WORK_RECORD_RESTORE_FORBIDDEN",
              messageZh: "只有店长或经理可以恢复已删除记工",
            });
          }
        });
        await workRecordCommand(session, uid, "POST", `${base}/restore`, { version }, key);
      }
      if (intent.operation === "PAYMENT" && intent.payment) {
        await workRecordCommand(
          session,
          uid,
          "POST",
          `${base}/confirm-payment`,
          validate(confirmPaymentSchema.safeParse({ ...intent.payment, version })),
          key,
        );
      }
      session.stores.add(store.id);
      session.audit({
        storeId: store.id,
        actorMembershipId: binding.membershipId,
        action: `work_bot.${intent.operation.toLowerCase()}`,
        entityType: "work_record",
        entityId: recordId,
        after: { messageId: input.messageId, operation: intent.operation },
      });
      const updated = await finalRecord(session, recordId);
      if (updated.status === "PLACEHOLDER") {
        return session.persist(
          input,
          intent,
          {
            outcome: "WORK_MANAGED",
            recordId,
            businessDate: updated.businessDate,
            reply: `✅ 占位${intent.operation === "DELETE" ? "已删除" : "已恢复"}：${recordId}`,
          },
          group,
        );
      }
      return session.persist(
        input,
        intent,
        {
          outcome: "WORK_MANAGED",
          recordId,
          businessDate: updated.businessDate,
          reply: `✅ 记工${intent.operation === "DELETE" ? "已删除" : intent.operation === "RESTORE" ? "已恢复" : "已更新"}：${recordId}\n折后大费 ${formatWorkBotMoney(updated.discountedFeePerformanceCents)}；实收 ${updated.actualServiceCollectedCents === null ? "未收款" : formatWorkBotMoney(updated.actualServiceCollectedCents)}；${updated.isHighlighted ? "已高亮" : "未高亮"}。`,
        },
        group,
      );
    },
  };
}
