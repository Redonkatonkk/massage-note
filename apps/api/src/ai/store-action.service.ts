import { chooseServicePriceOption, describeServicePrice } from "../common/service-price-options.js";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { businessDateSchema, uuidSchema } from "@massage-note/contracts";
import { Prisma, type StoreMembership, type User } from "@massage-note/database";
import type { Response } from "express";
import { z } from "zod";
import { businessDateFor, deviceNow, deviceTimezone } from "../common/device-time.js";
import { toJsonSafe } from "../common/json-safe.interceptor.js";
import { parseRequest } from "../common/zod-request.js";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { isStoreAction, storeActions, type StoreAction } from "./store-action-registry.js";

const object = z.record(z.string(), z.unknown());
const commandInput = z.strictObject({
  action: z.string(),
  params: z.record(z.string(), z.string()).default({}),
  data: object.default({}),
  evidence: z.string().max(4000).optional(),
});

const writeVerbs = /记一|记单|记上|记下|补记|记(?=\s*\d)|入账|录一|加一|补一|新增|创建|添加|登记|修改|改成|改为|改到|调整|更新|换成|安排|排班|上班|下班|打卡|排序|调到|调至|套用|生成|保存|移除|删除|恢复|撤销|取消|重新|结算|结清|日结|收款|付款|支付|退[款钱]|转让|转移|导入|覆盖|发送|重发|批准|拒绝|停用|启用|\b(?:add|create|record|log|edit|set|update|change|schedule|move|rank|reorder|apply|clock|save|remove|delete|restore|undo|cancel|reopen|settle|close|pay|charge|refund|transfer|import|replace|send|resend|approve|reject|deactivate|enable|disable)\b/i;
const discussion = /[?？]|怎么|如何|能否|可否|能不能|怎么办|可以吗|如果|不要|查询|查看|列出|告诉我|统计|显示|别(?:动|改|删|写|记)|不[要用需做能会]|只(?:查|看)|是否|\b(?:what|why|how|can you tell|could you tell|if|whether|do not|don't|never|would)\b/i;
const paymentMethods = {
  cash: /现金|\bcash\b/i,
  card: /刷卡|卡付|信用卡|借记卡|\b(?:card|credit|debit)\b/i,
  giftCard: /礼[物品]?卡|\bgift card\b/i,
};
const createWork = /记(?:一|单|上|下|工|\s*\d)|开单|新(?:增|建)|补记|入账|\b(?:add|create|record|log)\b/i;
const editWork = /改|更新|调整|换|标记|高亮|\b(?:edit|change|update|set|mark)\b/i;
const scheduleWrite = /排班|排工|排位|排序|调[到整至]|套用|派工|上班|下班|打卡|\b(?:schedule|reorder|rank|clock|roster|apply|move)\b/i;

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
      if (units[digit]) { total += (current || 1) * units[digit]!; current = 0; }
      else current = digit === "两" ? 2 : digits.indexOf(digit);
    }
    amounts.add((total + current) * 100);
  }
  return amounts;
}

function statedPayment(payment: unknown, text: string) {
  const values = object.parse(payment);
  const amounts = amountsIn(text);
  const charged = Object.entries(values).filter(([field, amount]) => field.endsWith("Cents") && typeof amount === "number" && amount > 0);
  if (!charged.length && !/免费|不收|零元|\b(?:free|no charge)\b/i.test(text) && !amounts.has(0)) return false;
  return charged.every(([field, amount]) => amounts.has(amount as number) &&
    Object.entries(paymentMethods).some(([name, pattern]) => field.startsWith(name) && pattern.test(text)) &&
    (!field.endsWith("TipCents") || /小费|\btip\b/i.test(text)));
}
const ordinaryEditFields = new Set(["version", "customerType", "employeeMembershipId", "businessDate", "startAt", "endAt", "isHighlighted", "isDispatchExcluded", "note"]);
const ownerOnly = new Set<StoreAction>(["store_transfer_owner", "store_delete"]);
const alwaysRisky = /批量|全部|所有|整店|覆盖|删|移除|撤销|作废|退款|补收|\b(?:all|bulk|delete|remove|refund|void|overwrite)\b/i;

export function aiScope(member: Pick<StoreMembership, "id" | "role">) {
  return `${member.id}:${member.role}`;
}

export function explicitStoreWrite(text: string, evidence: string | undefined) {
  return Boolean(evidence?.trim() && text.includes(evidence) && writeVerbs.test(evidence) && !discussion.test(text));
}

export function modelBusinessData(value: unknown): unknown {
  const safe = toJsonSafe(value);
  if (Array.isArray(safe)) return safe.map(modelBusinessData);
  if (!safe || typeof safe !== "object") return safe;
  return Object.fromEntries(Object.entries(safe)
    .filter(([key]) => !/token|secret|credential|password|sessioncookie|firebaseuid|claimid|leaseid|privatekey|apikey|storecode/i.test(key))
    .map(([key, item]) => [key, modelBusinessData(item)]));
}

function json(value: unknown) {
  return modelBusinessData(value) as Prisma.InputJsonValue;
}

type Command = { action: StoreAction; params: Record<string, string>; data: Record<string, unknown> };

@Injectable()
export class AiStoreActionService {
  constructor(private readonly prisma: PrismaService, private readonly access: StoreAccessService, private readonly modules: ModuleRef) {}

  catalog() {
    return Object.entries(storeActions).map(([name, route]) => ({ name, mode: route.mode }));
  }

  describe(action: string) {
    if (!isStoreAction(action)) throw new BadRequestException({ code: "AI_OPERATION_UNSUPPORTED" });
    const config = storeActions[action];
    return { action, mode: config.mode, params: config.parameters ?? [], data: config.schema
      ? z.toJSONSchema(config.schema, { io: "input", unrepresentable: "any" })
      : { type: "object", properties: {}, additionalProperties: false } };
  }

  private command(input: unknown): Command & { evidence?: string | undefined } {
    const args = parseRequest(commandInput, input);
    if (!isStoreAction(args.action)) throw new BadRequestException({ code: "AI_OPERATION_UNSUPPORTED" });
    const config = storeActions[args.action];
    const expected = config.parameters ?? [];
    if (expected.length !== Object.keys(args.params).length || expected.some(name => !args.params[name])) {
      throw new BadRequestException({ code: "AI_OPERATION_PARAMETERS_REQUIRED", required: expected });
    }
    for (const key of expected) parseRequest(key === "businessDate" ? businessDateSchema : uuidSchema, args.params[key]);
    if (config.schema) parseRequest(config.schema, args.data);
    return { ...args, action: args.action };
  }

  async request(actor: User, storeId: string, member: StoreMembership, latestText: string, turnId: string, input: unknown) {
    const args = this.command(input);
    const config = storeActions[args.action];
    if (ownerOnly.has(args.action) && member.role !== "OWNER") throw new ForbiddenException({ code: "STORE_CAPABILITY_REQUIRED" });
    if (config.mode === "read") return { data: modelBusinessData(await this.execute(actor, storeId, turnId, args)) };
    if (!explicitStoreWrite(latestText, args.evidence)) {
      throw new BadRequestException({ code: "AI_EXPLICIT_WRITE_REQUIRED", messageZh: "请明确说明要改变的记录和内容" });
    }
    const command = { action: args.action, params: args.params, data: args.data };
    const priceOptions = await this.pinServicePriceOptions(storeId, command, latestText);
    if (config.mode === "direct" && config.idempotent && !alwaysRisky.test(latestText) &&
        await this.isRoutine(storeId, command, latestText)) {
      const result = modelBusinessData(await this.execute(actor, storeId, turnId, command));
      if (args.action === "schedule_apply_weekly_dispatch" && result && typeof result === "object" && "applied" in result && result.applied === false) {
        return { data: result };
      }
      await this.audit(actor, storeId, member, args.action, turnId);
      return { data: result, changed: true, operation: args.action };
    }
    const store = args.action === "store_delete"
      ? await this.prisma.store.findUniqueOrThrow({ where: { id: storeId }, select: { name: true } })
      : null;
    const ownerTarget = args.action === "store_transfer_owner"
      ? await this.prisma.storeMembership.findFirst({ where: { id: String(args.data.newOwnerMembershipId), storeId, status: "ACTIVE", deletedAt: null }, select: { displayName: true } })
      : null;
    if (args.action === "store_transfer_owner" && !ownerTarget) throw new NotFoundException({ code: "STORE_MEMBER_NOT_FOUND" });
    const row = await this.prisma.aiChangePreview.create({
      data: {
        storeId, userId: actor.id, operation: "STORE_ACTION",
        canonicalPayloadJson: json({ command, scope: aiScope(member), turnId, ...(store ? { confirmName: store.name } : {}), ...(ownerTarget ? { targetName: ownerTarget.displayName } : {}), ...(priceOptions.length ? { priceOptions } : {}) }),
        baseVersionsJson: json({}), warningsJson: json([]), status: "PENDING", expiresAt: new Date(Date.now() + 600_000),
      },
    });
    return { preview: this.publicPreview(row) };
  }

  private async pinServicePriceOptions(storeId: string, command: Command, evidence: string) {
    const fields = command.action === "work_create" || command.action === "work_update" ? [command.data]
      : command.action === "work_create_detailed" ? [object.parse(command.data.create), object.parse(command.data.details)]
      : command.action === "work_save" ? [object.parse(command.data.details)] : [];
    const descriptions = new Set<string>();
    for (const selection of fields) {
      if (typeof selection.serviceItemId !== "string") continue;
      const item = await this.prisma.serviceItem.findFirst({
        where: { id: selection.serviceItemId, storeId, isEnabled: true, deletedAt: null },
        select: { fullName: true, priceOptions: { orderBy: { position: "asc" } } },
      });
      if (!item) throw new NotFoundException({ code: "SERVICE_ITEM_NOT_FOUND", messageZh: "主要项目不存在或已经停用" });
      const option = chooseServicePriceOption(item.priceOptions, {
        durationMinutes: typeof selection.serviceDurationMinutes === "number" ? selection.serviceDurationMinutes : undefined,
        optionId: typeof selection.servicePriceOptionId === "string" ? selection.servicePriceOptionId : undefined,
        evidence,
      });
      selection.servicePriceOptionId = option.id;
      selection.serviceDurationMinutes = option.durationMinutes;
      descriptions.add(`${item.fullName} · ${describeServicePrice(option)}`);
    }
    if (command.action === "work_create_detailed") [command.data.create, command.data.details] = fields;
    if (command.action === "work_save") [command.data.details] = fields;
    return [...descriptions];
  }

  private async isRoutine(storeId: string, command: Command, text: string) {
    if (command.action.startsWith("schedule_")) return scheduleWrite.test(text);
    if (command.action.startsWith("lost_customer_")) return /跑客|\blost customer\b/i.test(text);
    if (!command.action.startsWith("work_")) return false;
    const store = await this.prisma.store.findUniqueOrThrow({
      where: { id: storeId }, select: { timezone: true },
    });
    const dateOf = (date: Date) => businessDateFor({ startAt: date, timezone: deviceTimezone(store.timezone) });
    const today = dateOf(deviceNow());
    if (command.action === "work_update") {
      const record = await this.prisma.workRecord.findFirst({
        where: { id: command.params.recordId!, storeId }, select: { businessDate: true },
      });
      return editWork.test(text) && record?.businessDate.toISOString().slice(0, 10) === today &&
        (command.data.businessDate === undefined || command.data.businessDate === today) &&
        (command.data.startAt === undefined || dateOf(new Date(String(command.data.startAt))) === today) &&
        Object.keys(command.data).every(field => ordinaryEditFields.has(field));
    }
    const detail = command.action === "work_create_detailed" ? command.data : null;
    const create = detail ? object.parse(detail.create) : command.data;
    const requestedDate = detail ? object.parse(detail.details).businessDate : undefined;
    return createWork.test(text) && dateOf(new Date(String(create.startAt))) === today && (requestedDate === undefined || requestedDate === today) &&
      (!detail?.payment || statedPayment(detail.payment, text));
  }

  private execute(actor: User, storeId: string, key: string, command: Command) {
    if (!isStoreAction(command.action)) {
      throw new BadRequestException({ code: "AI_OPERATION_UNSUPPORTED", messageZh: "此操作已停用，请在对应业务页面修正" });
    }
    return storeActions[command.action].execute(this.modules, {
      actor, storeId, params: command.params, query: command.data, body: command.data,
      idempotencyKey: `ai-${key}`, response: { locals: { requestId: key } } as unknown as Response,
    });
  }

  private audit(actor: User, storeId: string, member: StoreMembership, action: StoreAction, requestId: string) {
    return this.prisma.auditLog.create({ data: {
      storeId, actorUserId: actor.id, actorMembershipId: member.id,
      source: "ai", action: "ai.store_action", entityType: "ai_query_log", entityId: requestId, afterJson: json({ operation: action }), requestId,
    } });
  }

  publicPreview(row: { id: string; expiresAt: Date; status: string; canonicalPayloadJson: Prisma.JsonValue; consumedAt: Date | null }) {
    const payload = row.canonicalPayloadJson as { command: Command; confirmName?: string; targetName?: string; priceOptions?: string[] };
    return { previewId: row.id, operation: payload.command.action, payload: {
      params: payload.command.params, data: payload.command.data, priceOptions: payload.priceOptions,
      ...(payload.confirmName ? { confirmName: payload.confirmName } : {}),
      ...(payload.targetName ? { targetName: payload.targetName } : {}),
    }, status: row.consumedAt ? "CONSUMED" : row.expiresAt <= new Date() && row.status === "PENDING" ? "EXPIRED" : row.status, expiresAt: row.expiresAt };
  }

  async resolve(actor: User, storeId: string, previewId: string, decision: "confirm" | "cancel", confirmName?: string) {
    const member = await this.access.requireActiveMembership(actor.id, storeId);
    const row = await this.prisma.aiChangePreview.findFirst({ where: { id: previewId, storeId, userId: actor.id, operation: "STORE_ACTION" } });
    if (!row) throw new NotFoundException({ code: "AI_PREVIEW_NOT_FOUND" });
    const payload = row.canonicalPayloadJson as { command: Command; scope: string; turnId: string; confirmName?: string };
    if (payload.scope !== aiScope(member)) throw new ForbiddenException({ code: "STORE_CAPABILITY_REQUIRED" });
    if (decision === "confirm" && payload.confirmName && payload.confirmName !== confirmName) {
      throw new BadRequestException({ code: "AI_STORE_NAME_MISMATCH", messageZh: "请输入完整店铺名确认" });
    }
    if (row.consumedAt && decision === "confirm") return { previewId, status: "CONSUMED" as const, operation: payload.command.action };
    const next = decision === "confirm" ? "CONFIRMED" : "CANCELLED";
    const claimed = await this.prisma.aiChangePreview.updateMany({
      where: { id: row.id, storeId, userId: actor.id, status: "PENDING", expiresAt: { gt: new Date() } },
      data: { status: next, ...(decision === "confirm" ? { confirmedAt: new Date() } : {}) },
    });
    if (!claimed.count) throw new ConflictException({ code: "AI_PREVIEW_NOT_PENDING", messageZh: "预览已失效、已放弃或正在执行" });
    try {
      if (decision === "cancel") return { previewId, status: "CANCELLED" as const, operation: payload.command.action };
      const result = modelBusinessData(await this.execute(actor, storeId, row.id, payload.command));
      await this.prisma.$transaction([
        this.prisma.aiChangePreview.update({ where: { id: row.id }, data: { consumedAt: new Date() } }),
        this.prisma.auditLog.create({ data: {
          storeId, actorUserId: actor.id, actorMembershipId: member.id, source: "ai",
          action: "ai.store_action", entityType: "ai_change_preview", entityId: row.id,
          afterJson: json({ operation: payload.command.action }), requestId: row.id,
        } }),
      ]);
      return { previewId, status: "CONSUMED" as const, operation: payload.command.action, result };
    } catch (error) {
      await this.prisma.aiChangePreview.updateMany({ where: { id: row.id, status: "CONFIRMED", consumedAt: null }, data: { status: "CANCELLED" } });
      throw error;
    }
  }
}
