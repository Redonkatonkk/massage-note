import { randomInt, randomUUID } from "node:crypto";
import type { ModuleRef } from "@nestjs/core";
import type { User } from "@massage-note/database";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AiService } from "../src/ai/ai.service.js";
import { OpenAiLanguageModelProvider } from "../src/ai/language-model.provider.js";
import { SpeechToTextProvider } from "../src/ai/speech-to-text.provider.js";
import { AiStoreActionService } from "../src/ai/store-action.service.js";
import { StoreChatService } from "../src/ai/store-chat.service.js";
import { IdempotencyService } from "../src/common/idempotency.service.js";
import { PrismaService } from "../src/database/prisma.service.js";
import { CashSettlementsService } from "../src/finance/cash-settlements.service.js";
import { FinanceQueriesService } from "../src/finance/finance-queries.service.js";
import { StoreAccessService } from "../src/stores/store-access.service.js";
import { StoreManagementService } from "../src/stores/store-management.service.js";
import { StoresController } from "../src/stores/stores.controller.js";
import { StoresService } from "../src/stores/stores.service.js";
import { WorkRecordsController } from "../src/work-records/work-records.controller.js";
import { WorkRecordsService } from "../src/work-records/work-records.service.js";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const access = new StoreAccessService(prisma);
const idempotency = new IdempotencyService(prisma);
const work = new WorkRecordsService(prisma, access, idempotency);
const provider = new OpenAiLanguageModelProvider();
const legacy = new AiService(
  prisma,
  access,
  new FinanceQueriesService(prisma, access),
  new CashSettlementsService(prisma, access, idempotency),
  work,
  provider,
  new SpeechToTextProvider(),
);
const storeController = new StoresController(
  new StoresService(prisma),
  new StoreManagementService(prisma, access, idempotency),
);
const workController = new WorkRecordsController(work);
const modules = {
  get: (controller: unknown) => {
    if (controller === StoresController) return storeController;
    if (controller === WorkRecordsController) return workController;
    throw new Error("Missing test controller");
  },
} as ModuleRef;
const chat = new StoreChatService(
  prisma,
  access,
  provider,
  new AiStoreActionService(prisma, access, modules),
  legacy,
);
const storeId = randomUUID();
const ownerId = randomUUID();
const employeeId = randomUUID();
const ownerMembership = randomUUID();
const employeeMembership = randomUUID();
const serviceItemId = randomUUID();
const owner = { id: ownerId } as User;
const employee = { id: employeeId } as User;
const storeName = "Store Chat Fixture";
let conversationId: string;

function modelAction(action: string, data: object, evidence: string, params: object = {}) {
  return {
    items: [],
    calls: [
      { id: "call_1", name: "call_store_action", arguments: { action, data, evidence, params } },
    ],
    content: "",
  };
}

function turn(text: string) {
  return { text, locale: "en-US" as const, clientMessageId: randomUUID() };
}

describe.skipIf(!enabled).sequential("Shared store AI conversations", () => {
  beforeAll(async () => {
    vi.spyOn(provider, "isConfigured").mockReturnValue(true);
    for (const id of [ownerId, employeeId]) {
      await prisma.user.create({
        data: {
          id,
          firebaseUid: `shared-chat-${id}`,
          phoneE164: `+1212${randomInt(10_000_000, 99_000_000)}`,
        },
      });
    }
    await prisma.store.create({
      data: {
        id: storeId,
        storeCode: randomInt(0, 1_000_000).toString().padStart(6, "0"),
        name: storeName,
        timezone: "America/New_York",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 5_000,
        status: "ACTIVE",
      },
    });
    await prisma.storeMembership.createMany({
      data: [
        {
          id: ownerMembership,
          storeId,
          userId: ownerId,
          role: "OWNER",
          displayName: "Owner",
          displayNameNormalized: "owner",
          isServiceProvider: true,
        },
        {
          id: employeeMembership,
          storeId,
          userId: employeeId,
          role: "EMPLOYEE",
          displayName: "Amy",
          displayNameNormalized: "amy",
          isServiceProvider: true,
        },
      ],
    });
    await prisma.store.update({
      where: { id: storeId },
      data: { ownerMembershipId: ownerMembership },
    });
    await prisma.serviceItem.create({
      data: {
        id: serviceItemId,
        storeId,
        fullName: "Massage",
        shortName: "Massage",
        durationMinutes: 60,
        priceCents: 10_000n,
        defaultCommissionBps: 5_000,
        position: 0,
        priceOptions: { create: [{ durationMinutes: 60, priceCents: 10_000n, position: 0 }] },
      },
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (enabled) {
      await prisma.aiQueryLog.deleteMany({ where: { storeId } });
      await prisma.aiConversation.deleteMany({ where: { storeId } });
      await prisma.aiChangePreview.deleteMany({ where: { storeId } });
      await prisma.paymentBreakdown.deleteMany({ where: { workRecord: { storeId } } });
      await prisma.workRecord.deleteMany({ where: { storeId } });
      await prisma.auditLog.deleteMany({ where: { storeId } });
      await prisma.idempotencyRequest.deleteMany({ where: { storeId } });
      await prisma.domainOutbox.deleteMany({ where: { storeId } });
      await prisma.dailyEmployeeRow.deleteMany({ where: { storeId } });
      await prisma.dailyBoard.deleteMany({ where: { storeId } });
      await prisma.serviceItem.deleteMany({ where: { storeId } });
      await prisma.store.updateMany({ where: { id: storeId }, data: { ownerMembershipId: null } });
      await prisma.storeMembership.deleteMany({ where: { storeId } });
      await prisma.store.deleteMany({ where: { id: storeId } });
      await prisma.user.deleteMany({ where: { id: { in: [ownerId, employeeId] } } });
    }
    await prisma.$disconnect();
  });

  it("reuses the latest conversation and denies other store members access", async () => {
    const [workEntry, financeEntry] = await Promise.all([
      chat.open(owner, storeId, false),
      chat.open(owner, storeId, false),
    ]);
    expect(workEntry.id).toBe(financeEntry.id);
    conversationId = workEntry.id;
    expect(await chat.list(owner, storeId)).toHaveLength(1);
    expect(await chat.list(employee, storeId)).toEqual([]);
    await expect(chat.history(employee, storeId, conversationId)).rejects.toMatchObject({
      response: { code: "AI_CONVERSATION_NOT_FOUND" },
    });
  });

  it("saves a paid same-day work entry once and reuses the actual receipt in the next turn", async () => {
    const evidence = "Record Amy's massage today for $100 cash with a $20 card tip";
    const model = vi.spyOn(provider, "respond").mockResolvedValueOnce(
      modelAction(
        "work_create_detailed",
        {
          create: {
            employeeMembershipId: employeeMembership,
            startAt: new Date().toISOString(),
            serviceItemId,
            serviceDurationMinutes: 60,
          },
          details: { version: 1 },
          payment: { version: 1, cashServiceCents: 10_000, cardTipCents: 2_000 },
        },
        evidence,
      ),
    );
    const input = turn(evidence);
    const response = await chat.message(owner, storeId, conversationId, input);
    expect(response).toMatchObject({
      outcome: "SUCCESS",
      answer: "Saved.",
      result: { operation: "work_create_detailed" },
    });
    expect(await chat.message(owner, storeId, conversationId, input)).toEqual(response);
    expect(
      await prisma.workRecord.findMany({
        where: { storeId },
        select: { cashServiceCents: true, cardTipCents: true },
      }),
    ).toEqual([{ cashServiceCents: 10_000n, cardTipCents: 2_000n }]);
    model.mockResolvedValueOnce({
      items: [],
      calls: [],
      content: "That record was paid in cash with a card tip.",
    });
    await chat.message(owner, storeId, conversationId, turn("How did she pay?"));
    expect(model.mock.calls.at(-1)?.[1]).toEqual(
      expect.arrayContaining([
        { role: "user", content: evidence },
        expect.objectContaining({
          role: "assistant",
          content: expect.stringContaining("work_create_detailed"),
        }),
      ]),
    );
    expect((await chat.history(owner, storeId, conversationId)).turns).toHaveLength(2);
    model.mockRestore();
  });

  it("compacts long conversations and finds the older original under the same scope", async () => {
    const scope = ownerMembership + ":OWNER";
    await prisma.aiQueryLog.createMany({
      data: Array.from({ length: 23 }, (_, index) => ({
        conversationId,
        storeId,
        userId: ownerId,
        permissionScope: scope,
        inputText: `Older test turn ${index}`,
        outcome: "SUCCESS",
        modelProvider: "openai",
        modelName: "gpt-6.2-sol",
        latencyMs: 0,
        createdAt: new Date(Date.now() - (23 - index) * 100_000),
        toolResultsRedactedJson: {
          answer: (index === 0 ? "ARCHIVE-ORIGINAL " : "") + "A".repeat(6500),
        },
      })),
    });
    const model = vi
      .spyOn(provider, "respond")
      .mockResolvedValueOnce({
        items: [],
        calls: [],
        content: "Earlier turns have been summarized.",
      })
      .mockResolvedValueOnce({
        items: [],
        calls: [
          { id: "lookup", name: "search_chat_history", arguments: { query: "ARCHIVE-ORIGINAL" } },
        ],
        content: "",
      })
      .mockResolvedValueOnce({ items: [], calls: [], content: "The original turn is available." });
    const response = await chat.message(owner, storeId, conversationId, turn("Find the original."));
    expect(response.answer).toBe("The original turn is available.");
    expect(JSON.stringify(model.mock.calls.at(-1)?.[1])).toContain("ARCHIVE-ORIGINAL");
    expect(
      (await prisma.aiConversation.findUniqueOrThrow({ where: { id: conversationId } }))
        .contextSummary,
    ).toMatchObject({ scope, text: "Earlier turns have been summarized." });

    await prisma.storeMembership.update({
      where: { id: ownerMembership },
      data: { role: "MANAGER" },
    });
    try {
      expect((await chat.history(owner, storeId, conversationId)).turns).toEqual([]);
    } finally {
      await prisma.storeMembership.update({
        where: { id: ownerMembership },
        data: { role: "OWNER" },
      });
    }
    model.mockRestore();
  });

  it("records a transfer receipt at the former owner's new permission level", async () => {
    const version = (await prisma.store.findUniqueOrThrow({ where: { id: storeId } })).version;
    const evidence = "Transfer store ownership to Amy";
    const model = vi
      .spyOn(provider, "respond")
      .mockImplementation(async (instructions) =>
        instructions.startsWith("Summarize")
          ? { items: [], calls: [], content: "Earlier turns preserved." }
          : modelAction(
              "store_transfer_owner",
              { version, newOwnerMembershipId: employeeMembership },
              evidence,
            ),
      );
    const result = await chat.message(owner, storeId, conversationId, turn(evidence));
    expect(result).toMatchObject({
      outcome: "PREVIEW",
      preview: { operation: "store_transfer_owner", payload: { targetName: "Amy" } },
    });
    await chat.resolve(
      owner,
      storeId,
      conversationId,
      result.preview!.previewId!,
      "confirm",
      "en-US",
    );
    const changed = await prisma.store.findUniqueOrThrow({ where: { id: storeId } });
    try {
      expect(changed.ownerMembershipId).toBe(employeeMembership);
      expect((await chat.history(owner, storeId, conversationId)).turns).toEqual([
        expect.objectContaining({ answer: "Ownership transferred.", outcome: "CONFIRMED" }),
      ]);
    } finally {
      await storeController.transferOwner(
        employee,
        storeId,
        randomUUID(),
        { version: changed.version, newOwnerMembershipId: ownerMembership },
        { locals: { requestId: randomUUID() } } as never,
      );
      model.mockRestore();
    }
  });

  it("uses a preview for deletion and requires the exact store name", async () => {
    const version = (
      await prisma.store.findUniqueOrThrow({ where: { id: storeId }, select: { version: true } })
    ).version;
    const evidence = "Delete this store because it was created for testing";
    const model = vi
      .spyOn(provider, "respond")
      .mockImplementation(async (instructions) =>
        instructions.startsWith("Summarize")
          ? { items: [], calls: [], content: "Earlier turns preserved." }
          : modelAction("store_delete", { version, reason: "Test fixture" }, evidence),
      );
    const result = await chat.message(owner, storeId, conversationId, turn(evidence));
    expect(result).toMatchObject({
      outcome: "PREVIEW",
      preview: {
        operation: "store_delete",
        status: "PENDING",
        payload: { confirmName: storeName },
      },
    });
    const previewId = result.preview!.previewId!;
    await expect(
      chat.resolve(owner, storeId, conversationId, previewId, "confirm", "en-US", "Other store"),
    ).rejects.toMatchObject({ response: { code: "AI_STORE_NAME_MISMATCH" } });
    expect((await prisma.store.findUniqueOrThrow({ where: { id: storeId } })).status).toBe(
      "ACTIVE",
    );
    await expect(
      chat.resolve(owner, storeId, conversationId, previewId, "confirm", "en-US", storeName),
    ).resolves.toMatchObject({ status: "CONSUMED" });
    expect((await prisma.store.findUniqueOrThrow({ where: { id: storeId } })).status).toBe(
      "DELETED",
    );
    model.mockRestore();
  });
});
