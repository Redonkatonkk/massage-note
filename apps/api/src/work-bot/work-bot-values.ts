import { createHash } from "node:crypto";
import type { WorkBotParsedIntent } from "@massage-note/contracts";

/**
 * Framework-free work-bot rules shared by the NAS service and the Cloudflare Worker.
 * Errors carry the NestJS response body so each runtime maps them to the same HTTP error.
 */
export class WorkBotRequestError extends Error {
  constructor(readonly response: string | { code: string; messageZh: string }) {
    super(typeof response === "string" ? response : response.messageZh);
  }
}

export const WORK_BOT_HELP_REPLY =
  "支持记工和查账：最近 15 天折后大费列表；查询结果含记录编号，可按编号修改、付款、删除和恢复；高亮/取消高亮；折扣和加项添加/移除。示例：绑定店铺 123456、绑定 张三、大力 90、Jessie 脚 30、Lily 下了，收 75/15卡，评论；Lily 加热石；Lily 加评论折扣。信息不完整时不会写账。";
export const WORK_BOT_DELEGATED_SENDER_PREFIX = "__massage_note_delegated__:";

/** Parse a user-provided dollar amount into integer cents without floating point. */
export function parseWorkBotDollarValue(value: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match)
    throw new WorkBotRequestError({
      code: "WORK_BOT_AMOUNT_INVALID",
      messageZh: "金额必须是整数或最多两位小数",
    });
  const cents = BigInt(match[1]!) * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  if (cents > BigInt(Number.MAX_SAFE_INTEGER))
    throw new WorkBotRequestError({
      code: "AMOUNT_TOTAL_TOO_LARGE",
      messageZh: "金额超出系统允许范围",
    });
  return cents;
}

/** Format integer cents using the bot's existing dollar-and-cent reply style. */
export function formatWorkBotMoney(value: bigint): string {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  return `${sign}$${absolute / 100n}.${(absolute % 100n).toString().padStart(2, "0")}`;
}

/** Render a clock time in the store timezone for bot replies. */
export function formatWorkBotTime(value: Date, timezone: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(value);
}

/** Resolve a query's business-date range from the store's current business date. */
export function workBotDateRangeFrom(
  intent: Extract<WorkBotParsedIntent, { kind: "QUERY" }>,
  today: string,
) {
  if (Boolean(intent.dateFrom) !== Boolean(intent.dateTo) || (intent.days && intent.dateFrom)) {
    throw new WorkBotRequestError("请指定最近几天，或完整的起止营业日期");
  }
  const to = intent.dateTo ?? today;
  const end = new Date(`${to}T00:00:00.000Z`);
  const start = intent.dateFrom
    ? new Date(`${intent.dateFrom}T00:00:00.000Z`)
    : new Date(end.getTime() - ((intent.days ?? 1) - 1) * 86400000);
  const span = (end.getTime() - start.getTime()) / 86400000;
  if (!Number.isFinite(span) || span < 0 || span > 365)
    throw new WorkBotRequestError("查询日期范围须为 1 至 366 天");
  return { from: start.toISOString().slice(0, 10), to, start, end };
}

/** Stable creator ID for records the bot starts without a user session. */
export function workBotIntegrationActorId(secret: string): string {
  const hex = createHash("sha256")
    .update(`massage-note-work-bot:${secret}`)
    .digest("hex")
    .slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Idempotency key used for every work-record command caused by one chat message. */
export function workBotCommandKey(input: {
  botId: string;
  groupId: string;
  messageId: string;
}): string {
  return `bot-${createHash("sha256").update(`${input.botId}:${input.groupId}:${input.messageId}`).digest("hex")}`;
}

/** Human-readable summary of a numbered management change, shared by previews and audits. */
export function workBotManagementChanges(
  intent: Extract<WorkBotParsedIntent, { kind: "MANAGE" }>,
  employee?: string,
  service?: string,
): string {
  const labels: Record<string, string> = {
    employeeMembershipId: "员工",
    serviceItemId: "项目",
    startAt: "开始",
    endAt: "结束",
    businessDate: "营业日",
    durationMinutes: "时长",
    serviceDurationMinutes: "项目时长",
    mainServiceAmountCents: "项目金额",
    mainServiceCommissionBps: "提成",
    cashServiceCents: "现金大费",
    cardServiceCents: "刷卡大费",
    giftCardServiceCents: "礼卡大费",
    cashTipCents: "现金小费",
    cardTipCents: "刷卡小费",
    giftCardTipCents: "礼卡小费",
    giftCardSerialNumber: "礼卡",
    isPlaceholder: "占位",
    customerType: "客源",
    customService: "自定义项目",
    isHighlighted: "高亮",
    isDispatchExcluded: "排工时排除",
    addons: "加项",
    discounts: "折扣",
    automaticDiscountSuppressed: "停用自动折扣",
    tipSettledManualFlag: "小费已结清",
    largeFeeSettledManualFlag: "大费已结清",
    note: "备注",
    reason: "原因",
  };
  return Object.entries({
    ...intent.create,
    ...intent.details,
    ...intent.payment,
    ...(intent.reason ? { reason: intent.reason } : {}),
  })
    .filter(([field]) => field !== "servicePriceOptionId")
    .map(([field, value]) => {
      let shown = String(value);
      if (field === "employeeMembershipId" && employee) shown = employee;
      if (field === "serviceItemId" && service) shown = service;
      if (typeof value === "number" && field.endsWith("Cents"))
        shown = formatWorkBotMoney(BigInt(value));
      if (typeof value === "number" && field.endsWith("Bps")) shown = `${value / 100}%`;
      if (typeof value === "boolean") shown = value ? "是" : "否";
      if (value === null) shown = "清空";
      if (Array.isArray(value))
        shown =
          value
            .map((item) =>
              `${item.name} ${"amountCents" in item && item.amountCents != null ? formatWorkBotMoney(BigInt(item.amountCents)) : ""}`.trim(),
            )
            .join("、") || "清空";
      if (field === "customService" && intent.create?.customService) {
        const custom = intent.create.customService;
        shown = `${custom.name} ${custom.durationMinutes} 分钟 ${formatWorkBotMoney(BigInt(custom.amountCents))}`;
      } else if (field === "customService" && intent.details?.customService) {
        const custom = intent.details.customService;
        shown = `${custom.name} ${custom.durationMinutes} 分钟 ${formatWorkBotMoney(BigInt(custom.amountCents))}`;
      }
      return `${labels[field] ?? field} ${shown}`;
    })
    .join("；");
}
