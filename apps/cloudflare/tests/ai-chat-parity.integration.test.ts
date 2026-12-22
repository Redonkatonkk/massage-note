import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { ModuleRef } from "@nestjs/core";
import { afterAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { AiService } from "../../api/src/ai/ai.service.js";
import { OpenAiLanguageModelProvider } from "../../api/src/ai/language-model.provider.js";
import { SpeechToTextProvider } from "../../api/src/ai/speech-to-text.provider.js";
import { AiStoreActionService } from "../../api/src/ai/store-action.service.js";
import { StoreChatService } from "../../api/src/ai/store-chat.service.js";
import { IdempotencyService } from "../../api/src/common/idempotency.service.js";
import { toJsonSafe } from "../../api/src/common/json-safe.interceptor.js";
import { PrismaService } from "../../api/src/database/prisma.service.js";
import { CashSettlementsService } from "../../api/src/finance/cash-settlements.service.js";
import { FinanceQueriesService } from "../../api/src/finance/finance-queries.service.js";
import { StoreAccessService } from "../../api/src/stores/store-access.service.js";
import { WorkRecordsService } from "../../api/src/work-records/work-records.service.js";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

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
const modules = {
  get: () => {
    throw new Error("No store action runs in this parity test");
  },
} as unknown as ModuleRef;
const chat = new StoreChatService(
  prisma,
  access,
  provider,
  new AiStoreActionService(prisma, access, modules),
  legacy,
);

const storeId = randomUUID(),
  ownerId = randomUUID(),
  ownerMembership = randomUUID();
const uid = `chat-parity-${ownerId}`;
const scope = `${ownerMembership}:OWNER`;
const chatId = randomUUID(),
  olderChat = randomUUID();
const modelBase = "https://model-parity.test/v1";

type Log = {
  id: string;
  conversationId: string;
  clientMessageId: string | null;
  permissionScope: string | null;
  inputText: string;
  outcome: string;
  createdAt: Date;
  toolResultsRedactedJson: object | null;
  modelProvider: string;
};
type Preview = {
  id: string;
  operation: string;
  status: string;
  expiresAt: Date;
  consumedAt: Date | null;
  canonicalPayloadJson: object;
};

describe.skipIf(!enabled)("PostgreSQL and D1 store chat parity", () => {
  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await prisma.aiQueryLog.deleteMany({ where: { storeId } });
    await prisma.aiConversation.deleteMany({ where: { storeId } });
    await prisma.aiChangePreview.deleteMany({ where: { storeId } });
    await prisma.storeMembership.deleteMany({ where: { storeId } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
    await prisma.$disconnect();
  });

  it("returns the same conversation list, history pages and model context", async () => {
    const now = Date.now();
    const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000);
    const phone = `+1557${randomInt(1_000_000, 9_999_999)}`;
    const previewIds = {
      pending: randomUUID(),
      expired: randomUUID(),
      consumed: randomUUID(),
      legacy: randomUUID(),
      missing: randomUUID(),
    };
    const command = { action: "store_update", params: {}, data: { version: 1, name: "Renamed" } };
    const previews: Preview[] = [
      {
        id: previewIds.pending,
        operation: "STORE_ACTION",
        status: "PENDING",
        expiresAt: at(-30),
        consumedAt: null,
        canonicalPayloadJson: {
          command,
          scope,
          turnId: randomUUID(),
          priceOptions: ["Massage · 60 分钟 · $100.00"],
        },
      },
      {
        id: previewIds.expired,
        operation: "STORE_ACTION",
        status: "PENDING",
        expiresAt: at(5),
        consumedAt: null,
        canonicalPayloadJson: { command, scope, turnId: randomUUID(), confirmName: "Chat parity" },
      },
      {
        id: previewIds.consumed,
        operation: "STORE_ACTION",
        status: "CONFIRMED",
        expiresAt: at(50),
        consumedAt: at(55),
        canonicalPayloadJson: { command, scope, turnId: randomUUID(), targetName: "Amy" },
      },
      {
        id: previewIds.legacy,
        operation: "WORK_RECORD_CREATE",
        status: "CANCELLED",
        expiresAt: at(60),
        consumedAt: null,
        canonicalPayloadJson: { draft: true },
      },
    ];
    const answer = (index: number) => ({
      answer: `Answer ${index} ${"x".repeat(index % 7 === 0 ? 20_000 : 40)}`,
      scope,
      reads: [{ tool: "call_store_action", value: "{}" }],
    });
    const logs: Log[] = Array.from({ length: 52 }, (_, index) => ({
      id: randomUUID(),
      conversationId: chatId,
      clientMessageId: randomUUID(),
      permissionScope: index % 11 === 5 ? null : scope,
      inputText: `Question ${index}`,
      outcome: "SUCCESS",
      createdAt: at(600 - index * 10),
      toolResultsRedactedJson: answer(index),
      modelProvider: "openai",
    }));
    logs[3]!.permissionScope = `${randomUUID()}:EMPLOYEE`;
    logs[16]!.toolResultsRedactedJson = { answer: "Legacy unscoped" };
    logs[27]!.permissionScope = null;
    logs[27]!.toolResultsRedactedJson = {
      answer: "Other scope",
      scope: `${ownerMembership}:MANAGER`,
    };
    logs[40]!.toolResultsRedactedJson = {
      answer: "Pending change",
      scope,
      preview: { previewId: previewIds.pending },
    };
    logs[41]!.toolResultsRedactedJson = {
      answer: "Expired change",
      scope,
      preview: { previewId: previewIds.expired },
    };
    logs[42]!.toolResultsRedactedJson = {
      answer: "Consumed change",
      scope,
      preview: { previewId: previewIds.consumed },
    };
    logs[43]!.toolResultsRedactedJson = {
      answer: "Legacy draft",
      scope,
      preview: { previewId: previewIds.legacy, kind: "work" },
    };
    logs[44]!.toolResultsRedactedJson = {
      answer: "Missing preview",
      scope,
      preview: { previewId: previewIds.missing },
    };
    logs[45]!.outcome = "PROCESSING";
    logs[46] = {
      ...logs[46]!,
      clientMessageId: null,
      inputText: "",
      modelProvider: "system",
      outcome: "CONFIRMED",
      toolResultsRedactedJson: {
        answer: "Change saved.",
        result: { previewId: previewIds.consumed, decision: "confirm" },
      },
    };
    logs[47]!.createdAt = logs[48]!.createdAt;
    logs[50]!.toolResultsRedactedJson = {
      answer: "Workflow",
      scope,
      workflow: "store_import",
      error: "AI_OPERATION_FAILED",
      result: { operation: "work_create", record: { id: "r", amountCents: 100 } },
    };
    const conversations = [
      {
        id: olderChat,
        assistantType: "FINANCE" as const,
        createdAt: at(900),
        lastMessageAt: at(800),
      },
      { id: chatId, assistantType: "STORE" as const, createdAt: at(700), lastMessageAt: at(1) },
    ];

    await prisma.user.create({ data: { id: ownerId, firebaseUid: uid, phoneE164: phone } });
    await prisma.store.create({
      data: {
        id: storeId,
        storeCode: String(randomInt(100_000, 999_999)),
        name: "Chat parity",
        timezone: "America/New_York",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 5000,
        status: "ACTIVE",
      },
    });
    await prisma.storeMembership.create({
      data: {
        id: ownerMembership,
        storeId,
        userId: ownerId,
        role: "OWNER",
        displayName: "Owner",
        displayNameNormalized: "owner",
      },
    });
    await prisma.aiConversation.createMany({
      data: conversations.map((row) => ({ ...row, storeId, userId: ownerId })),
    });
    await prisma.aiChangePreview.createMany({
      data: previews.map((row) => ({
        ...row,
        storeId,
        userId: ownerId,
        baseVersionsJson: {},
        warningsJson: [],
      })),
    });
    await prisma.aiQueryLog.createMany({
      data: logs.map((row) => ({
        ...row,
        storeId,
        userId: ownerId,
        modelName: "gpt",
        latencyMs: 0,
        toolResultsRedactedJson: row.toolResultsRedactedJson ?? undefined,
      })),
    });

    type Environment = Parameters<typeof worker.fetch>[1];
    const platform = await getPlatformProxy<Pick<Environment, "DB">>({
      configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    try {
      const db = platform.env.DB;
      await applyD1Migrations(db);
      const iso = (value: Date | null) => value?.toISOString() ?? null;
      await db.batch([
        db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
        db
          .prepare(
            "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
          )
          .bind(ownerId, uid, phone, iso(at(900))),
        db
          .prepare(
            `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
          VALUES (?, '483920', 'Chat parity', 'America/New_York', '22:00', 5000, 'ACTIVE', ?)`,
          )
          .bind(storeId, iso(at(900))),
        db
          .prepare(
            `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
          VALUES (?, ?, ?, 'OWNER', 'Owner', 'owner', ?)`,
          )
          .bind(ownerMembership, storeId, ownerId, iso(at(900))),
        ...conversations.map((row) =>
          db
            .prepare(
              `INSERT INTO ai_conversations (id, store_id, user_id, assistant_type, created_at, last_message_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              row.id,
              storeId,
              ownerId,
              row.assistantType,
              iso(row.createdAt),
              iso(row.lastMessageAt),
            ),
        ),
        ...previews.map((row) =>
          db
            .prepare(
              `INSERT INTO ai_change_previews (id, store_id, user_id, operation, canonical_payload_json, base_versions_json,
          warnings_json, status, expires_at, consumed_at) VALUES (?, ?, ?, ?, ?, '{}', '[]', ?, ?, ?)`,
            )
            .bind(
              row.id,
              storeId,
              ownerId,
              row.operation,
              JSON.stringify(row.canonicalPayloadJson),
              row.status,
              iso(row.expiresAt),
              iso(row.consumedAt),
            ),
        ),
        ...logs.map((row) =>
          db
            .prepare(
              `INSERT INTO ai_query_logs (id, conversation_id, store_id, user_id, client_message_id, permission_scope, input_text,
          outcome, model_provider, model_name, latency_ms, created_at, tool_results_redacted_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'gpt', 0, ?, ?)`,
            )
            .bind(
              row.id,
              row.conversationId,
              storeId,
              ownerId,
              row.clientMessageId,
              row.permissionScope,
              row.inputText,
              row.outcome,
              row.modelProvider,
              iso(row.createdAt),
              row.toolResultsRedactedJson && JSON.stringify(row.toolResultsRedactedJson),
            ),
        ),
      ]);
      const env = {
        DB: db,
        OPENAI_API_KEY: "parity-key",
        OPENAI_BASE_URL: modelBase,
        RATE_LIMIT: {
          getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
        },
        AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
      } as unknown as Environment;
      const send = async (method: string, path: string, body?: object) => {
        const response = await worker.fetch(
          new Request(`https://fixture.test/api/v1/stores/${storeId}/${path}`, {
            method,
            headers: {
              Origin: "https://fixture.test",
              Cookie: "massage_note_session=parity",
              "Content-Type": "application/json",
            },
            ...(body && { body: JSON.stringify(body) }),
          }),
          env,
        );
        return { status: response.status, body: await response.json() };
      };
      const actor = { id: ownerId } as Parameters<typeof chat.list>[0];

      expect(await send("GET", "ai/conversations")).toEqual({
        status: 200,
        body: toJsonSafe(await chat.list(actor, storeId)),
      });
      const first = toJsonSafe(await chat.history(actor, storeId, chatId)) as {
        turns: unknown[];
        nextBefore: string;
      };
      expect(first.turns.length).toBeGreaterThan(30);
      expect(await send("GET", `ai/conversations/${chatId}`)).toEqual({ status: 200, body: first });
      expect(await send("GET", `ai/conversations/${chatId}?before=${first.nextBefore}`)).toEqual({
        status: 200,
        body: toJsonSafe(await chat.history(actor, storeId, chatId, first.nextBefore)),
      });
      expect(first.turns).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            answer: "Pending change",
            preview: expect.objectContaining({
              status: "PENDING",
              payload: expect.objectContaining({ priceOptions: ["Massage · 60 分钟 · $100.00"] }),
            }),
          }),
          expect.objectContaining({
            answer: "Expired change",
            preview: expect.objectContaining({ status: "EXPIRED" }),
          }),
          expect.objectContaining({
            answer: "Legacy draft",
            preview: expect.objectContaining({ kind: "work", status: "CANCELLED" }),
          }),
          expect.objectContaining({ text: "Question 45", outcome: "INTERRUPTED" }),
        ]),
      );

      // The same long conversation produces the same summary request and model context on both platforms.
      vi.spyOn(provider, "isConfigured").mockReturnValue(true);
      const nasInputs: unknown[] = [];
      vi.spyOn(provider, "respond").mockImplementation(async (instructions, input) => {
        nasInputs.push({
          summary: instructions.startsWith("Summarize"),
          input: structuredClone(input),
        });
        return {
          items: [],
          calls: [],
          content: instructions.startsWith("Summarize") ? "Archived summary." : "Done.",
        };
      });
      const workerInputs: unknown[] = [];
      const realFetch = globalThis.fetch;
      vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (!url.startsWith(modelBase)) return realFetch(input, init);
        const request = JSON.parse(String(init?.body)) as { instructions: string; input: unknown };
        workerInputs.push({
          summary: request.instructions.startsWith("Summarize"),
          input: request.input,
        });
        const text = request.instructions.startsWith("Summarize") ? "Archived summary." : "Done.";
        return Response.json({
          status: "completed",
          output: [{ type: "message", content: [{ type: "output_text", text }] }],
        });
      });
      const input = {
        text: "What changed?",
        locale: "en-US" as const,
        clientMessageId: randomUUID(),
      };
      const nas = toJsonSafe(await chat.message(actor, storeId, chatId, input)) as Record<
        string,
        unknown
      >;
      const cloudflare = await send("POST", `ai/conversations/${chatId}/messages`, input);
      expect(cloudflare.status).toBe(201);
      expect(workerInputs).toEqual(nasInputs);
      expect(nasInputs.filter((item) => (item as { summary: boolean }).summary)).toHaveLength(1);
      expect({ ...cloudflare.body, id: null, createdAt: null }).toEqual({
        ...nas,
        id: null,
        createdAt: null,
      });
      const summary = await db
        .prepare("SELECT context_summary FROM ai_conversations WHERE id = ?")
        .bind(chatId)
        .first<string>("context_summary");
      const nasSummary = (await prisma.aiConversation.findUniqueOrThrow({ where: { id: chatId } }))
        .contextSummary;
      expect(JSON.parse(summary!)).toEqual(nasSummary);
    } finally {
      await platform.dispose();
    }
  });
});
