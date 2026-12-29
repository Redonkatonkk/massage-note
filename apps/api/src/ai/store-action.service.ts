import { chooseServicePriceOption, describeServicePrice } from "../common/service-price-options.js";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { businessDateSchema, uuidSchema } from "@massage-note/contracts";
import { Prisma, type StoreMembership, type User } from "@massage-note/database";
import type { Response } from "express";
import { businessDateFor, deviceNow, deviceTimezone } from "../common/device-time.js";
import { parseRequest } from "../common/zod-request.js";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { describeStoreActionContract, storeActionList } from "./store-action-catalog.js";
import { isStoreAction, storeActions, type StoreAction } from "./store-action-registry.js";
import {
  aiScope,
  alwaysRiskyStoreText,
  applyServicePriceSelections,
  explicitStoreWrite,
  modelBusinessData,
  ownerOnlyStoreActions,
  publicStoreActionPreview,
  routineStoreAction,
  servicePriceSelections,
  storeActionInput,
  storeActionPreviewTtlMs,
  type StoreActionCommand,
} from "./store-action-values.js";

export { aiScope, explicitStoreWrite, modelBusinessData } from "./store-action-values.js";

function json(value: unknown) {
  return modelBusinessData(value) as Prisma.InputJsonValue;
}

type Command = StoreActionCommand & { action: StoreAction };

@Injectable()
export class AiStoreActionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly modules: ModuleRef,
  ) {}

  catalog() {
    return storeActionList();
  }

  describe(action: string) {
    if (!isStoreAction(action)) throw new BadRequestException({ code: "AI_OPERATION_UNSUPPORTED" });
    return describeStoreActionContract(action);
  }

  private command(input: unknown): Command & { evidence?: string | undefined } {
    const args = parseRequest(storeActionInput, input);
    if (!isStoreAction(args.action))
      throw new BadRequestException({ code: "AI_OPERATION_UNSUPPORTED" });
    const config = storeActions[args.action];
    const expected = config.parameters ?? [];
    if (
      expected.length !== Object.keys(args.params).length ||
      expected.some((name) => !args.params[name])
    ) {
      throw new BadRequestException({
        code: "AI_OPERATION_PARAMETERS_REQUIRED",
        required: expected,
      });
    }
    for (const key of expected)
      parseRequest(key === "businessDate" ? businessDateSchema : uuidSchema, args.params[key]);
    if (config.schema) parseRequest(config.schema, args.data);
    return { ...args, action: args.action };
  }

  async request(
    actor: User,
    storeId: string,
    member: StoreMembership,
    latestText: string,
    turnId: string,
    input: unknown,
    readOnly = false,
  ) {
    const args = this.command(input);
    const config = storeActions[args.action];
    if (ownerOnlyStoreActions.has(args.action) && member.role !== "OWNER")
      throw new ForbiddenException({ code: "STORE_CAPABILITY_REQUIRED" });
    if (config.mode === "read")
      return { data: modelBusinessData(await this.execute(actor, storeId, turnId, args)) };
    if (readOnly) throw new BadRequestException({ code: "AI_PHOTO_PREVIEW_REQUIRED" });
    if (!explicitStoreWrite(latestText, args.evidence)) {
      throw new BadRequestException({
        code: "AI_EXPLICIT_WRITE_REQUIRED",
        messageZh: "请明确说明要改变的记录和内容",
      });
    }
    const command = { action: args.action, params: args.params, data: args.data };
    const priceOptions = await this.pinServicePriceOptions(storeId, command, latestText);
    if (
      config.mode === "direct" &&
      config.idempotent &&
      !alwaysRiskyStoreText.test(latestText) &&
      (await this.isRoutine(storeId, command, latestText))
    ) {
      const result = modelBusinessData(await this.execute(actor, storeId, turnId, command));
      if (
        args.action === "schedule_apply_weekly_dispatch" &&
        result &&
        typeof result === "object" &&
        "applied" in result &&
        result.applied === false
      ) {
        return { data: result };
      }
      await this.audit(actor, storeId, member, args.action, turnId);
      return { data: result, changed: true, operation: args.action };
    }
    const store =
      args.action === "store_delete"
        ? await this.prisma.store.findUniqueOrThrow({
            where: { id: storeId },
            select: { name: true },
          })
        : null;
    const ownerTarget =
      args.action === "store_transfer_owner"
        ? await this.prisma.storeMembership.findFirst({
            where: {
              id: String(args.data.newOwnerMembershipId),
              storeId,
              status: "ACTIVE",
              deletedAt: null,
            },
            select: { displayName: true },
          })
        : null;
    if (args.action === "store_transfer_owner" && !ownerTarget)
      throw new NotFoundException({ code: "STORE_MEMBER_NOT_FOUND" });
    const row = await this.prisma.aiChangePreview.create({
      data: {
        storeId,
        userId: actor.id,
        operation: "STORE_ACTION",
        canonicalPayloadJson: json({
          command,
          scope: aiScope(member),
          turnId,
          ...(store ? { confirmName: store.name } : {}),
          ...(ownerTarget ? { targetName: ownerTarget.displayName } : {}),
          ...(priceOptions.length ? { priceOptions } : {}),
        }),
        baseVersionsJson: json({}),
        warningsJson: json([]),
        status: "PENDING",
        expiresAt: new Date(Date.now() + storeActionPreviewTtlMs),
      },
    });
    return { preview: this.publicPreview(row) };
  }

  async pinServicePriceOptions(storeId: string, command: Command, evidence: string) {
    const fields = servicePriceSelections(command);
    const descriptions = new Set<string>();
    for (const selection of fields) {
      if (typeof selection.serviceItemId !== "string") continue;
      const item = await this.prisma.serviceItem.findFirst({
        where: { id: selection.serviceItemId, storeId, isEnabled: true, deletedAt: null },
        select: { fullName: true, priceOptions: { orderBy: { position: "asc" } } },
      });
      if (!item)
        throw new NotFoundException({
          code: "SERVICE_ITEM_NOT_FOUND",
          messageZh: "主要项目不存在或已经停用",
        });
      const option = chooseServicePriceOption(item.priceOptions, {
        durationMinutes:
          typeof selection.serviceDurationMinutes === "number"
            ? selection.serviceDurationMinutes
            : undefined,
        optionId:
          typeof selection.servicePriceOptionId === "string"
            ? selection.servicePriceOptionId
            : undefined,
        evidence,
      });
      selection.servicePriceOptionId = option.id;
      selection.serviceDurationMinutes = option.durationMinutes;
      descriptions.add(`${item.fullName} · ${describeServicePrice(option)}`);
    }
    applyServicePriceSelections(command, fields);
    return [...descriptions];
  }

  private async isRoutine(storeId: string, command: Command, text: string) {
    if (!command.action.startsWith("work_"))
      return routineStoreAction(command, text, () => {
        throw new Error("Unexpected clock");
      });
    const store = await this.prisma.store.findUniqueOrThrow({
      where: { id: storeId },
      select: { timezone: true },
    });
    const dateOf = (date: Date) =>
      businessDateFor({ startAt: date, timezone: deviceTimezone(store.timezone) });
    const record =
      command.action === "work_update"
        ? await this.prisma.workRecord.findFirst({
            where: { id: command.params.recordId!, storeId },
            select: { businessDate: true },
          })
        : null;
    return routineStoreAction(command, text, () => ({
      today: dateOf(deviceNow()),
      dateOf,
      recordBusinessDate: record?.businessDate.toISOString().slice(0, 10),
    }));
  }

  private execute(actor: User, storeId: string, key: string, command: Command) {
    if (!isStoreAction(command.action)) {
      throw new BadRequestException({
        code: "AI_OPERATION_UNSUPPORTED",
        messageZh: "此操作已停用，请在对应业务页面修正",
      });
    }
    return storeActions[command.action].execute(this.modules, {
      actor,
      storeId,
      params: command.params,
      query: command.data,
      body: command.data,
      idempotencyKey: `ai-${key}`,
      response: { locals: { requestId: key } } as unknown as Response,
    });
  }

  private audit(
    actor: User,
    storeId: string,
    member: StoreMembership,
    action: StoreAction,
    requestId: string,
  ) {
    return this.prisma.auditLog.create({
      data: {
        storeId,
        actorUserId: actor.id,
        actorMembershipId: member.id,
        source: "ai",
        action: "ai.store_action",
        entityType: "ai_query_log",
        entityId: requestId,
        afterJson: json({ operation: action }),
        requestId,
      },
    });
  }

  publicPreview(row: {
    id: string;
    expiresAt: Date;
    status: string;
    canonicalPayloadJson: Prisma.JsonValue;
    consumedAt: Date | null;
  }) {
    return publicStoreActionPreview(row);
  }

  async resolve(
    actor: User,
    storeId: string,
    previewId: string,
    decision: "confirm" | "cancel",
    confirmName?: string,
  ) {
    const member = await this.access.requireActiveMembership(actor.id, storeId);
    const row = await this.prisma.aiChangePreview.findFirst({
      where: { id: previewId, storeId, userId: actor.id, operation: "STORE_ACTION" },
    });
    if (!row) throw new NotFoundException({ code: "AI_PREVIEW_NOT_FOUND" });
    const payload = row.canonicalPayloadJson as {
      command: Command;
      scope: string;
      turnId: string;
      confirmName?: string;
    };
    if (payload.scope !== aiScope(member))
      throw new ForbiddenException({ code: "STORE_CAPABILITY_REQUIRED" });
    if (decision === "confirm" && payload.confirmName && payload.confirmName !== confirmName) {
      throw new BadRequestException({
        code: "AI_STORE_NAME_MISMATCH",
        messageZh: "请输入完整店铺名确认",
      });
    }
    if (row.consumedAt && decision === "confirm")
      return { previewId, status: "CONSUMED" as const, operation: payload.command.action };
    const next = decision === "confirm" ? "CONFIRMED" : "CANCELLED";
    const claimed = await this.prisma.aiChangePreview.updateMany({
      where: {
        id: row.id,
        storeId,
        userId: actor.id,
        status: "PENDING",
        expiresAt: { gt: new Date() },
      },
      data: { status: next, ...(decision === "confirm" ? { confirmedAt: new Date() } : {}) },
    });
    if (!claimed.count)
      throw new ConflictException({
        code: "AI_PREVIEW_NOT_PENDING",
        messageZh: "预览已失效、已放弃或正在执行",
      });
    try {
      if (decision === "cancel")
        return { previewId, status: "CANCELLED" as const, operation: payload.command.action };
      const result = modelBusinessData(await this.execute(actor, storeId, row.id, payload.command));
      await this.prisma.$transaction([
        this.prisma.aiChangePreview.update({
          where: { id: row.id },
          data: { consumedAt: new Date() },
        }),
        this.prisma.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: member.id,
            source: "ai",
            action: "ai.store_action",
            entityType: "ai_change_preview",
            entityId: row.id,
            afterJson: json({ operation: payload.command.action }),
            requestId: row.id,
          },
        }),
      ]);
      return { previewId, status: "CONSUMED" as const, operation: payload.command.action, result };
    } catch (error) {
      await this.prisma.aiChangePreview.updateMany({
        where: { id: row.id, status: "CONFIRMED", consumedAt: null },
        data: { status: "CANCELLED" },
      });
      throw error;
    }
  }
}
