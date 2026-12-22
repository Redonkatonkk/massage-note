import { randomInt, randomUUID } from "node:crypto";
import { ConflictException } from "@nestjs/common";
import type { ModuleRef } from "@nestjs/core";
import { AiStoreActionService } from "../src/ai/store-action.service.js";
import { WorkRecordsController } from "../src/work-records/work-records.controller.js";
import type { User } from "@massage-note/database";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AiService } from "../src/ai/ai.service.js";
import { OpenAiLanguageModelProvider } from "../src/ai/language-model.provider.js";
import { SpeechToTextProvider } from "../src/ai/speech-to-text.provider.js";
import { IdempotencyService } from "../src/common/idempotency.service.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { CashSettlementsService } from "../src/finance/cash-settlements.service.js";
import { FinanceQueriesService } from "../src/finance/finance-queries.service.js";
import { StoreAccessService } from "../src/stores/store-access.service.js";
import { WorkRecordsService } from "../src/work-records/work-records.service.js";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const access = new StoreAccessService(prisma);
const idempotency = new IdempotencyService(prisma);
const workRecords = new WorkRecordsService(prisma, access, idempotency);
const finance = new FinanceQueriesService(prisma, access);
const cash = new CashSettlementsService(prisma, access, idempotency);
const provider = new OpenAiLanguageModelProvider();
const speech = new SpeechToTextProvider();
const ai = new AiService(prisma, access, finance, cash, workRecords, provider, speech);
const storeId = randomUUID();
const userId = randomUUID();
const membershipId = randomUUID();
const serviceItemId = randomUUID();
const addonItemId = randomUUID();
const discountItemId = randomUUID();
const actor = { id: userId } as User;
const originalKey = process.env.OPENAI_API_KEY;

describe.skipIf(!enabled).sequential("AI 预览、确认和确定性财务工具", () => {
  beforeAll(async () => {
    process.env.OPENAI_API_KEY = "";
    await prisma.user.create({
      data: {
        id: userId,
        firebaseUid: `ai-test-${userId}`,
        phoneE164: `+1212${randomInt(10_000_000, 99_000_000)}`,
      },
    });
    await prisma.store.create({
      data: {
        id: storeId,
        storeCode: randomInt(0, 1_000_000).toString().padStart(6, "0"),
        name: "AI 测试店",
        timezone: "America/New_York",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 5_000,
        status: "ACTIVE",
      },
    });
    await prisma.storeMembership.create({
      data: {
        id: membershipId,
        storeId,
        userId,
        role: "OWNER",
        displayName: "AI店主",
        displayNameNormalized: "ai店主",
        isServiceProvider: true,
      },
    });
    await prisma.store.update({
      where: { id: storeId },
      data: { ownerMembershipId: membershipId },
    });
    await prisma.serviceItem.create({
      data: {
        id: serviceItemId,
        storeId,
        fullName: "按摩",
        shortName: "按摩",
        durationMinutes: 60,
        priceCents: 10_000n,
        defaultCommissionBps: 6_000,
        position: 0,
        priceOptions: {
          create: [
            { durationMinutes: 30, priceCents: 6_000n, position: 0 },
            { durationMinutes: 60, priceCents: 10_000n, position: 1 },
          ],
        },
      },
    });
    await prisma.addonItem.create({
      data: {
        id: addonItemId,
        storeId,
        name: "热石加项",
        shortName: "热石",
        amountCents: 2_000n,
        durationMinutes: 15,
        defaultCommissionBps: 5_000,
        position: 0,
      },
    });
    await prisma.discountItem.create({
      data: {
        id: discountItemId,
        storeId,
        name: "会员优惠",
        shortName: "会员减",
        amountCents: 1_000n,
        position: 0,
      },
    });
  });

  afterAll(async () => {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
    if (enabled) {
      await prisma.aiQueryLog.deleteMany({ where: { storeId } });
      await prisma.aiConversation.deleteMany({ where: { storeId } });
      await prisma.aiChangePreview.deleteMany({ where: { storeId } });
      await prisma.paymentBreakdown.deleteMany({ where: { workRecord: { storeId } } });
      await prisma.workRecord.deleteMany({ where: { storeId } });
      await prisma.idempotencyRequest.deleteMany({ where: { storeId } });
      await prisma.auditLog.deleteMany({ where: { storeId } });
      await prisma.domainOutbox.deleteMany({ where: { storeId } });
      await prisma.addonItem.deleteMany({ where: { storeId } });
      await prisma.discountItem.deleteMany({ where: { storeId } });
      await prisma.serviceItem.deleteMany({ where: { storeId } });
      await prisma.store.update({ where: { id: storeId }, data: { ownerMembershipId: null } });
      await prisma.dailyEmployeeRow.deleteMany({ where: { storeId } });
      await prisma.dailyBoard.deleteMany({ where: { storeId } });
      await prisma.storeMembership.deleteMany({ where: { storeId } });
      await prisma.store.delete({ where: { id: storeId } });
      await prisma.user.delete({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it("无模型密钥时仍可生成简单新增预览，且确认只能消费一次", async () => {
    const message = await ai.workMessage(actor, storeId, {
      text: "给AI店主记60分按摩，现金大费100，刷卡小费20",
    });
    expect(message.preview).toMatchObject({ operation: "CREATE_WORK_RECORD" });
    const previewId = message.preview!.previewId;
    const confirmed = await ai.confirmPreview(actor, storeId, previewId, "ai-confirm-test");
    expect(confirmed).toMatchObject({ status: "CONSUMED" });
    const records = await prisma.workRecord.findMany({ where: { storeId } });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      status: "CONFIRMED",
      cashServiceCents: 10_000n,
      cardTipCents: 2_000n,
    });
    await expect(
      ai.confirmPreview(actor, storeId, previewId, "ai-confirm-repeat"),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("并发确认同一预览时只有一个请求能进入执行流程", async () => {
    const message = await ai.workMessage(actor, storeId, {
      text: "给AI店主记60分按摩，现金大费80，现金小费10",
    });
    const previewId = message.preview!.previewId;
    const originalCreate = workRecords.create.bind(workRecords);
    let releaseExecution!: () => void;
    let markEntered!: () => void;
    const enteredExecution = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const executionGate = new Promise<void>((resolve) => {
      releaseExecution = resolve;
    });
    const createSpy = vi.spyOn(workRecords, "create").mockImplementationOnce(async (...args) => {
      markEntered();
      await executionGate;
      return originalCreate(...args);
    });

    const first = ai.confirmPreview(actor, storeId, previewId, "ai-confirm-concurrent-1");
    await enteredExecution;
    await expect(
      ai.confirmPreview(actor, storeId, previewId, "ai-confirm-concurrent-2"),
    ).rejects.toMatchObject({
      response: { code: "AI_PREVIEW_EXECUTING" },
    });
    releaseExecution();
    await expect(first).resolves.toMatchObject({ status: "CONSUMED" });
    createSpy.mockRestore();

    expect(
      await prisma.auditLog.count({
        where: { storeId, entityId: previewId, action: "ai.preview_consumed" },
      }),
    ).toBe(1);
  });

  it("模型工具参数不完整时返回中文追问，且包含 BigInt 的上下文可以安全序列化", async () => {
    const configuredSpy = vi.spyOn(provider, "isConfigured").mockReturnValue(true);
    const completeSpy = vi.spyOn(provider, "complete").mockResolvedValue({
      content: "",
      toolCall: { name: "prepare_work_change", arguments: { operation: "CREATE" } },
      provider: "test",
      model: "test",
    });
    const response = await ai.workMessage(actor, storeId, { text: "帮我记一单" });
    expect(response.preview).toBeNull();
    expect(response.answer).toContain("请补充员工显示名");
    expect(completeSpy.mock.calls[0]?.[0].user).toContain("10000");
    completeSpy.mockRestore();
    configuredSpy.mockRestore();
  });

  it("模型预览可新增额外项目、折扣、结束时间和备注，并在确认后完整写入", async () => {
    const startAt = new Date();
    const endAt = new Date(startAt.getTime() + 60 * 60_000);
    const configuredSpy = vi.spyOn(provider, "isConfigured").mockReturnValue(true);
    const completeSpy = vi.spyOn(provider, "complete").mockResolvedValue({
      content: "",
      toolCall: {
        name: "prepare_work_change",
        arguments: {
          operation: "CREATE",
          employeeName: "AI店主",
          serviceName: "按摩",
          serviceDurationMinutes: 60,
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
          addons: [{ name: "热石" }],
          discounts: [{ name: "会员优惠" }],
          cashServiceCents: 11_000,
          cashTipCents: 0,
          note: "AI 完整录入",
        },
      },
      provider: "test",
      model: "test",
    });
    const response = await ai.workMessage(actor, storeId, {
      text: "给我记一单60分按摩，加热石和会员优惠，现金大费110，没有小费",
    });
    expect(response.preview?.after).toMatchObject({
      employee: "AI店主",
      service: "按摩",
      durationMinutes: 60,
      note: "AI 完整录入",
    });
    const confirmed = await ai.confirmPreview(
      actor,
      storeId,
      response.preview!.previewId,
      "ai-complete-create",
    );
    expect(confirmed).toMatchObject({ status: "CONSUMED" });
    const saved = await prisma.workRecord.findFirstOrThrow({
      where: { storeId, note: "AI 完整录入" },
      include: { addonSnapshots: true, discountSnapshots: true },
    });
    expect(saved).toMatchObject({
      status: "CONFIRMED",
      endAt,
      grossFeeBaseCents: 12_000n,
      discountedFeePerformanceCents: 11_000n,
      cashServiceCents: 11_000n,
      cashTipCents: 0n,
    });
    expect(saved.addonSnapshots).toHaveLength(1);
    expect(saved.discountSnapshots).toHaveLength(1);
    completeSpy.mockRestore();
    configuredSpy.mockRestore();
  });

  it("模型预览可修改记录时间、项目金额、完整加项折扣列表和付款", async () => {
    const record = await prisma.workRecord.findFirstOrThrow({
      where: { storeId, note: "AI 完整录入" },
    });
    const startAt = new Date(record.startAt.getTime() + 5 * 60_000);
    const configuredSpy = vi.spyOn(provider, "isConfigured").mockReturnValue(true);
    const completeSpy = vi.spyOn(provider, "complete").mockResolvedValue({
      content: "",
      toolCall: {
        name: "prepare_work_change",
        arguments: {
          operation: "UPDATE",
          recordId: record.id,
          startAt: startAt.toISOString(),
          mainServiceAmountCents: 9_000,
          addons: [],
          discounts: [],
          cashServiceCents: 0,
          cardServiceCents: 9_000,
          cardTipCents: 500,
          note: "AI 已修改",
        },
      },
      provider: "test",
      model: "test",
    });
    const response = await ai.workMessage(actor, storeId, { text: "修改刚才那单" });
    expect(response.preview).toMatchObject({
      operation: "UPDATE_WORK_RECORD",
      after: {
        startAt: startAt.toISOString(),
        amountCents: 9_000,
        addons: [],
        discounts: [],
        note: "AI 已修改",
      },
    });
    await expect(
      ai.confirmPreview(actor, storeId, response.preview!.previewId, "ai-complete-update"),
    ).resolves.toMatchObject({ status: "CONSUMED" });
    const saved = await prisma.workRecord.findUniqueOrThrow({
      where: { id: record.id },
      include: { addonSnapshots: true, discountSnapshots: true },
    });
    expect(saved).toMatchObject({
      startAt,
      mainServiceAmountCents: 9_000n,
      grossFeeBaseCents: 9_000n,
      cardServiceCents: 9_000n,
      cardTipCents: 500n,
      note: "AI 已修改",
    });
    expect(saved.addonSnapshots).toHaveLength(0);
    expect(saved.discountSnapshots).toHaveLength(0);
    completeSpy.mockRestore();
    configuredSpy.mockRestore();
  });

  it("付款预览生成后记录若已变化，不会用新版本覆盖旧预览", async () => {
    const record = await prisma.workRecord.findFirstOrThrow({
      where: { storeId },
      orderBy: { createdAt: "asc" },
    });
    const preview = await prisma.aiChangePreview.create({
      data: {
        storeId,
        userId,
        operation: "UPDATE_WORK_RECORD",
        canonicalPayloadJson: {
          recordId: record.id,
          payment: {
            cashServiceCents: 9_000,
            cardServiceCents: 0,
            cashTipCents: 0,
            cardTipCents: 1_000,
          },
        },
        baseVersionsJson: { workRecord: record.version },
        warningsJson: [],
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await prisma.workRecord.update({
      where: { id: record.id },
      data: { version: { increment: 1 }, note: "其他人刚刚修改" },
    });

    await expect(
      ai.confirmPreview(actor, storeId, preview.id, "ai-stale-payment"),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      await prisma.aiChangePreview.findUniqueOrThrow({ where: { id: preview.id } }),
    ).toMatchObject({ status: "PENDING", consumedAt: null });
    expect(await prisma.workRecord.findUniqueOrThrow({ where: { id: record.id } })).toMatchObject({
      cashServiceCents: 10_000n,
      cardTipCents: 2_000n,
    });
  });

  it("财务助手始终使用后端统计结果并记录查询日志", async () => {
    const response = await ai.financeMessage(actor, storeId, { text: "查一下今天全部大费和小费" });
    expect(response.answer).toContain("实际收到大费 $270");
    expect(response.answer).toContain("小费 $35");
    expect(response.answer).toContain("确定性财务引擎");
    expect(await prisma.aiQueryLog.count({ where: { storeId } })).toBeGreaterThanOrEqual(2);
  });

  it("英语安全降级模式可解析简单新增记工并返回英语预览说明", async () => {
    const response = await ai.workMessage(actor, storeId, {
      text: "Add a 60 min 按摩 record for AI店主, cash service fee 90, card tip 10",
      locale: "en-US",
    });
    expect(response.answer).toContain("structured preview");
    expect(response.preview).toMatchObject({
      operation: "CREATE_WORK_RECORD",
      after: {
        employee: "AI店主",
        service: "按摩",
        payment: { cashServiceCents: 9_000, cardTipCents: 1_000 },
      },
    });
  });

  it("英语财务问题使用英语确定性回答和英语筛选词", async () => {
    const response = await ai.financeMessage(actor, storeId, {
      text: "Show service fees and tips for today",
      locale: "en-US",
    });
    expect(response.answer).toContain("service fees collected $270");
    expect(response.answer).toContain("tips $35");
    expect(response.answer).toContain("deterministic server-side finance engine");
  });
  it("付款步骤失败时创建、看板、审计和幂等记录全部回滚，预览可以重试", async () => {
    const message = await ai.workMessage(actor, storeId, {
      text: "给AI店主记60分按摩，现金大费80，现金小费10",
    });
    const previewId = message.preview!.previewId;
    const count = await prisma.workRecord.count({ where: { storeId } });
    const auditCount = await prisma.auditLog.count({ where: { storeId } });
    const paymentSpy = vi
      .spyOn(workRecords, "confirmPayment")
      .mockRejectedValueOnce(new Error("simulated payment failure"));
    try {
      await expect(
        ai.confirmPreview(actor, storeId, previewId, "rollback-failure"),
      ).rejects.toThrow("simulated payment failure");
    } finally {
      paymentSpy.mockRestore();
    }
    expect(await prisma.workRecord.count({ where: { storeId } })).toBe(count);
    expect(await prisma.auditLog.count({ where: { storeId } })).toBe(auditCount);
    expect(
      await prisma.idempotencyRequest.count({
        where: { storeId, key: { startsWith: `ai-${previewId}` } },
      }),
    ).toBe(0);
    expect(
      await prisma.aiChangePreview.findUniqueOrThrow({ where: { id: previewId } }),
    ).toMatchObject({ status: "PENDING", consumedAt: null });
    await expect(
      ai.confirmPreview(actor, storeId, previewId, "rollback-retry"),
    ).resolves.toMatchObject({ status: "CONSUMED" });
  });

  it("AI 只改小费时保留其他金额及礼物卡用户名信息", async () => {
    const record = await workRecords.create(
      actor,
      storeId,
      {
        employeeMembershipId: membershipId,
        serviceItemId,
        serviceDurationMinutes: 60,
        startAt: new Date().toISOString(),
      },
      randomUUID(),
      "partial-create",
    );
    await workRecords.confirmPayment(
      actor,
      storeId,
      record.id,
      {
        version: record.version,
        cashServiceCents: 2000,
        cardServiceCents: 3000,
        giftCardServiceCents: 5000,
        giftCardSerialNumber: "123456",
        giftCardIsOnline: true,
        cashTipCents: 100,
        cardTipCents: 200,
        giftCardTipCents: 300,
      },
      randomUUID(),
      "partial-payment",
    );
    const configured = vi.spyOn(provider, "isConfigured").mockReturnValue(true);
    const complete = vi.spyOn(provider, "complete").mockResolvedValue({
      content: "",
      provider: "test",
      model: "test",
      toolCall: {
        name: "prepare_work_change",
        arguments: { operation: "UPDATE", recordId: record.id, cashTipCents: 2000 },
      },
    });
    try {
      const message = await ai.workMessage(actor, storeId, { text: "把现金小费改成20" });
      await ai.confirmPreview(actor, storeId, message.preview!.previewId, "partial-confirm");
      expect(await prisma.workRecord.findUniqueOrThrow({ where: { id: record.id } })).toMatchObject(
        {
          cashServiceCents: 2000n,
          cardServiceCents: 3000n,
          giftCardServiceCents: 5000n,
          giftCardSerialNumber: "123456",
          giftCardIsOnline: true,
          cashTipCents: 2000n,
          cardTipCents: 200n,
          giftCardTipCents: 300n,
        },
      );
    } finally {
      complete.mockRestore();
      configured.mockRestore();
    }
  });

  it("网页详情与付款原子保存，失败不改变原记录，重试不重复写入", async () => {
    const record = await workRecords.create(
      actor,
      storeId,
      {
        employeeMembershipId: membershipId,
        serviceItemId,
        serviceDurationMinutes: 60,
        startAt: new Date().toISOString(),
      },
      randomUUID(),
      "web-save-create",
    );
    const input = {
      details: { version: record.version, note: "atomic web save" },
      payment: {
        version: record.version,
        cashServiceCents: 10000,
        cardServiceCents: 0,
        giftCardServiceCents: 0,
        giftCardSerialNumber: null,
        cashTipCents: 0,
        cardTipCents: 0,
        giftCardTipCents: 0,
      },
    };
    const key = randomUUID();
    const spy = vi
      .spyOn(workRecords, "confirmPayment")
      .mockRejectedValueOnce(new Error("payment unavailable"));
    try {
      await expect(
        workRecords.save(actor, storeId, record.id, input, key, "web-save-fail"),
      ).rejects.toThrow("payment unavailable");
    } finally {
      spy.mockRestore();
    }
    expect(await prisma.workRecord.findUniqueOrThrow({ where: { id: record.id } })).toMatchObject({
      version: record.version,
      note: record.note,
      status: "PENDING_PAYMENT",
    });
    const saved = await workRecords.save(actor, storeId, record.id, input, key, "web-save-retry");
    expect(saved).toMatchObject({ note: "atomic web save", status: "CONFIRMED" });
    await workRecords.save(actor, storeId, record.id, input, key, "web-save-repeat");
    expect(await prisma.workRecord.findUniqueOrThrow({ where: { id: record.id } })).toMatchObject({
      version: saved.version,
    });
    expect(
      await prisma.dailyEmployeeRow.findFirst({
        where: { storeId, membershipId, board: { businessDate: record.businessDate } },
      }),
    ).not.toBeNull();
  });

  it("站内 AI 按明确报价生成选档预览，实收金额不会消除档位歧义", async () => {
    await prisma.serviceItem.create({
      data: {
        storeId,
        fullName: "Combo",
        shortName: "Combo",
        durationMinutes: 90,
        priceCents: 11_000n,
        position: 2,
        priceOptions: {
          create: [
            { durationMinutes: 90, priceCents: 11_000n, position: 0 },
            { durationMinutes: 90, priceCents: 12_000n, position: 1, priceOptionLabel: "脚多" },
          ],
        },
      },
    });
    const ambiguous = await ai.workMessage(actor, storeId, {
      text: "给AI店主记90分钟Combo，现金大费120",
    });
    expect(ambiguous.preview).toBeNull();
    expect(ambiguous.answer).toContain("明确选择");
    const picked = await ai.workMessage(actor, storeId, {
      text: "给AI店主记90分钟Combo，档价 $120，现金大费110",
    });
    expect(picked.preview).toMatchObject({ after: { priceOption: "90 分钟 · 脚多 · $120.00" } });
    const result = await ai.confirmPreview(
      actor,
      storeId,
      picked.preview!.previewId,
      "combo-ai-price",
    );
    expect(result.result).toMatchObject({
      mainServiceAmountCents: 12_000n,
      cashServiceCents: 11_000n,
    });
  });

  it("店铺助手的实际写入工具核对档位是否由员工明说", async () => {
    const combo = await prisma.serviceItem.findFirstOrThrow({
      where: { storeId, shortName: "Combo" },
      include: { priceOptions: { orderBy: { priceCents: "asc" } } },
    });
    const member = await prisma.storeMembership.findUniqueOrThrow({ where: { id: membershipId } });
    const controller = new WorkRecordsController(workRecords);
    const actions = new AiStoreActionService(prisma, access, {
      get: () => controller,
    } as unknown as ModuleRef);
    const startAt = new Date().toISOString();
    const data = {
      employeeMembershipId: membershipId,
      serviceItemId: combo.id,
      serviceDurationMinutes: 90,
      startAt,
    };
    const ambiguous = "给AI店主记90分钟Combo";
    await expect(
      actions.request(actor, storeId, member, ambiguous, randomUUID(), {
        action: "work_create",
        data: { ...data, servicePriceOptionId: combo.priceOptions[0]!.id },
        evidence: ambiguous,
      }),
    ).rejects.toMatchObject({ response: { code: "SERVICE_PRICE_OPTION_AMBIGUOUS" } });
    const explicit = "给AI店主记90分钟Combo，档价 $120";
    await expect(
      actions.request(actor, storeId, member, explicit, randomUUID(), {
        action: "work_create",
        data,
        evidence: explicit,
      }),
    ).resolves.toMatchObject({
      changed: true,
      data: {
        mainServiceAmountCents: 12_000,
        serviceSnapshot: {
          sourceServicePriceOptionId: combo.priceOptions[1]!.id,
          priceOptionLabel: "脚多",
        },
      },
    });
  });
});
