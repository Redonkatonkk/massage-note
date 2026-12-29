import { z } from "zod";
import { toJsonSafe } from "../common/json-money.js";

// Pure store action rules shared by the NAS AiStoreActionService and the Cloudflare Worker.

export const storeActionObject = z.record(z.string(), z.unknown());
export const storeActionInput = z.strictObject({
  action: z.string(),
  params: z.record(z.string(), z.string()).default({}),
  data: storeActionObject.default({}),
  evidence: z.string().max(4000).optional(),
});

const writeVerbs =
  /记一|记单|记上|记下|补记|记(?=\s*\d)|入账|录一|加一|补一|新增|创建|添加|登记|修改|改成|改为|改到|调整|更新|换成|安排|排班|上班|下班|打卡|排序|调到|调至|套用|生成|保存|移除|删除|恢复|撤销|取消|重新|结算|结清|日结|收款|付款|支付|退[款钱]|转让|转移|导入|覆盖|发送|重发|批准|拒绝|停用|启用|\b(?:add|create|record|log|edit|set|update|change|schedule|move|rank|reorder|apply|clock|save|remove|delete|restore|undo|cancel|reopen|settle|close|pay|charge|refund|transfer|import|replace|send|resend|approve|reject|deactivate|enable|disable)\b/i;
const discussion =
  /[?？]|怎么|如何|能否|可否|能不能|怎么办|可以吗|如果|不要|查询|查看|列出|告诉我|统计|显示|别(?:动|改|删|写|记)|不[要用需做能会]|只(?:查|看)|是否|\b(?:what|why|how|can you tell|could you tell|if|whether|do not|don't|never|would)\b/i;
const paymentMethods = {
  cash: /现金|\bcash\b/i,
  card: /刷卡|卡付|信用卡|借记卡|\b(?:card|credit|debit)\b/i,
  giftCard: /礼[物品]?卡|\bgift card\b/i,
};
const createWork =
  /记(?:一|单|上|下|工|\s*\d)|开单|新(?:增|建)|补记|入账|\b(?:add|create|record|log)\b/i;
const editWork = /改|更新|调整|换|标记|高亮|\b(?:edit|change|update|set|mark)\b/i;
const scheduleWrite =
  /排班|排工|排位|排序|调[到整至]|套用|派工|上班|下班|打卡|\b(?:schedule|reorder|rank|clock|roster|apply|move)\b/i;
// Moving a record to another employee is previewed: the model chooses the member id.
const ordinaryEditFields = new Set([
  "version",
  "customerType",
  "businessDate",
  "startAt",
  "endAt",
  "isHighlighted",
  "isDispatchExcluded",
  "note",
]);

export const ownerOnlyStoreActions: ReadonlySet<string> = new Set([
  "store_transfer_owner",
  "store_delete",
]);
export const alwaysRiskyStoreText =
  /批量|全部|所有|整店|覆盖|删|移除|撤销|作废|退款|补收|\b(?:all|bulk|delete|remove|refund|void|overwrite)\b/i;
/** A store backup import needs a stated import or overwrite in the quoted instruction. */
export const storeImportEvidence = /导入|覆盖|\bimport\b/i;
export const storeActionPreviewTtlMs = 600_000;

export type StoreActionCommand = {
  action: string;
  params: Record<string, string>;
  data: Record<string, unknown>;
};

function amountsIn(text: string) {
  const amounts = new Set<number>();
  for (const match of text.matchAll(/\d+(?:,\d{3})*(?:\.\d{1,2})?/g)) {
    amounts.add(Math.round(Number(match[0].replaceAll(",", "")) * 100));
  }
  const digits = "零一二三四五六七八九";
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
  for (const [amount] of text.matchAll(/[零一二三四五六七八九两十百千]+/g)) {
    let current = 0;
    let total = 0;
    for (const digit of amount) {
      if (units[digit]) {
        total += (current || 1) * units[digit]!;
        current = 0;
      } else current = digit === "两" ? 2 : digits.indexOf(digit);
    }
    amounts.add((total + current) * 100);
  }
  return amounts;
}

function statedPayment(payment: unknown, text: string) {
  const values = storeActionObject.parse(payment);
  const amounts = amountsIn(text);
  const charged = Object.entries(values).filter(
    ([field, amount]) => field.endsWith("Cents") && typeof amount === "number" && amount > 0,
  );
  if (!charged.length && !/免费|不收|零元|\b(?:free|no charge)\b/i.test(text) && !amounts.has(0))
    return false;
  return charged.every(
    ([field, amount]) =>
      amounts.has(amount as number) &&
      Object.entries(paymentMethods).some(
        ([name, pattern]) => field.startsWith(name) && pattern.test(text),
      ) &&
      (!field.endsWith("TipCents") || /小费|\btip\b/i.test(text)),
  );
}

function percentagesIn(text: string) {
  const rates = new Set<number>();
  for (const match of text.matchAll(/(\d+(?:\.\d{1,2})?)\s*[%％]/g))
    rates.add(Math.round(Number(match[1]) * 100));
  // "八折" / "8折" is 20% off; "八五折" / "8.5折" is 15% off.
  const digit = (value: string) =>
    /\d/.test(value) ? Number(value) : "零一二三四五六七八九".indexOf(value);
  for (const match of text.matchAll(
    /([一二三四五六七八九\d])(?:\.?([一二三四五六七八九\d]))?\s*折/g,
  )) {
    const tenths = digit(match[1]!) * 10 + (match[2] ? digit(match[2]) : 0);
    if (tenths > 0 && tenths < 100) rates.add((100 - tenths) * 100);
  }
  return rates;
}

/**
 * Whether every amount, rate and commission a work write would save appears in the user's own words. Preset add-ons
 * and discounts also take their amounts from the request, so a figure the model filled in (or took from business
 * data) goes through a preview instead of straight into the books.
 */
function statedWorkFigures(fields: Record<string, unknown>[], handoffSplit: unknown, text: string) {
  const amounts = amountsIn(text);
  const rates = percentagesIn(text);
  const amount = (value: unknown) =>
    value === undefined ||
    value === null ||
    value === 0 ||
    (typeof value === "number" && amounts.has(value));
  const rate = (value: unknown) =>
    value === undefined || value === null || (typeof value === "number" && rates.has(value));
  const items = (value: unknown) =>
    Array.isArray(value) ? value.map((item) => storeActionObject.parse(item)) : [];
  return (
    fields.every((field) => {
      const custom =
        field.customService === undefined ? {} : storeActionObject.parse(field.customService);
      return (
        amount(custom.amountCents) &&
        amount(field.mainServiceAmountCents) &&
        rate(field.mainServiceCommissionBps) &&
        items(field.addons).every(
          (addon) => amount(addon.amountCents) && rate(addon.commissionBps),
        ) &&
        items(field.discounts).every(
          (discount) => amount(discount.amountCents) && rate(discount.rateBps),
        )
      );
    }) &&
    (handoffSplit === undefined ||
      handoffSplit === null ||
      amount(storeActionObject.parse(handoffSplit).amountCents))
  );
}

export function aiScope(member: { id: string; role: string }) {
  return `${member.id}:${member.role}`;
}

export function explicitStoreWrite(text: string, evidence: string | undefined, photo = false) {
  return Boolean(
    evidence?.trim() &&
    text.includes(evidence) &&
    (writeVerbs.test(evidence) || (photo && /填入|录入|补录|\benter\b/i.test(evidence))) &&
    !discussion.test(text),
  );
}

export function modelBusinessData(value: unknown): unknown {
  const safe = toJsonSafe(value);
  if (Array.isArray(safe)) return safe.map(modelBusinessData);
  if (!safe || typeof safe !== "object") return safe;
  return Object.fromEntries(
    Object.entries(safe)
      .filter(
        ([key]) =>
          !/token|secret|credential|password|sessioncookie|firebaseuid|claimid|leaseid|privatekey|apikey|storecode/i.test(
            key,
          ),
      )
      .map(([key, item]) => [key, modelBusinessData(item)]),
  );
}

/** Main-service selections whose price option is pinned before a work write runs or is previewed. */
export function servicePriceSelections(command: StoreActionCommand) {
  return command.action === "work_create" || command.action === "work_update"
    ? [command.data]
    : command.action === "work_create_detailed"
      ? [
          storeActionObject.parse(command.data.create),
          storeActionObject.parse(command.data.details),
        ]
      : command.action === "work_save"
        ? [storeActionObject.parse(command.data.details)]
        : [];
}

export function applyServicePriceSelections(
  command: StoreActionCommand,
  fields: Record<string, unknown>[],
) {
  if (command.action === "work_create_detailed")
    [command.data.create, command.data.details] = fields;
  if (command.action === "work_save") [command.data.details] = fields;
}

export interface RoutineClock {
  today: string;
  dateOf: (date: Date) => string;
  /** The `YYYY-MM-DD` business date of the record a `work_update` targets, when it exists in this store. */
  recordBusinessDate?: string | undefined;
}

/** Whether a direct write is routine enough to save without a confirmation preview. */
export function routineStoreAction(
  command: StoreActionCommand,
  text: string,
  clock: () => RoutineClock,
) {
  // Saving the weekly dispatch replaces the whole template; a day the model leaves out would be dropped.
  if (command.action === "schedule_save_weekly_dispatch") return false;
  if (command.action.startsWith("schedule_")) return scheduleWrite.test(text);
  if (command.action.startsWith("lost_customer_")) return /跑客|\blost customer\b/i.test(text);
  if (!command.action.startsWith("work_")) return false;
  const { today, dateOf, recordBusinessDate } = clock();
  if (command.action === "work_update") {
    return (
      editWork.test(text) &&
      recordBusinessDate === today &&
      (command.data.businessDate === undefined || command.data.businessDate === today) &&
      (command.data.startAt === undefined ||
        dateOf(new Date(String(command.data.startAt))) === today) &&
      Object.keys(command.data).every((field) => ordinaryEditFields.has(field))
    );
  }
  const detail = command.action === "work_create_detailed" ? command.data : null;
  const create = detail ? storeActionObject.parse(detail.create) : command.data;
  const requestedDate = detail ? storeActionObject.parse(detail.details).businessDate : undefined;
  const fields = detail ? [create, storeActionObject.parse(detail.details)] : [create];
  return (
    createWork.test(text) &&
    dateOf(new Date(String(create.startAt))) === today &&
    (requestedDate === undefined || requestedDate === today) &&
    statedWorkFigures(fields, detail?.handoffSplit, text) &&
    (!detail?.payment || statedPayment(detail.payment, text))
  );
}

export type StoreActionPreviewPayload = {
  command: StoreActionCommand;
  scope: string;
  turnId: string;
  confirmName?: string;
  targetName?: string;
  priceOptions?: string[];
};

export function publicStoreActionPreview(
  row: {
    id: string;
    expiresAt: Date;
    status: string;
    canonicalPayloadJson: unknown;
    consumedAt: Date | null;
  },
  now = new Date(),
) {
  const payload = row.canonicalPayloadJson as StoreActionPreviewPayload;
  return {
    previewId: row.id,
    operation: payload.command.action,
    payload: {
      params: payload.command.params,
      data: payload.command.data,
      priceOptions: payload.priceOptions,
      ...(payload.confirmName ? { confirmName: payload.confirmName } : {}),
      ...(payload.targetName ? { targetName: payload.targetName } : {}),
    },
    status: row.consumedAt
      ? "CONSUMED"
      : row.expiresAt <= now && row.status === "PENDING"
        ? "EXPIRED"
        : row.status,
    expiresAt: row.expiresAt,
  };
}
