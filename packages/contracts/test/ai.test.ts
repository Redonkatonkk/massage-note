import { describe, expect, it } from "vitest";
import {
  aiMessageSchema,
  aiWorkToolArgumentsSchema,
  confirmAiPreviewSchema,
  storeAiTurnSchema,
} from "../src/index.js";

describe("AI 安全契约", () => {
  it("accepts bounded base64 image data and rejects a mismatched MIME type or URL", () => {
    const turn = { text: "填入对应日期的记工", clientMessageId: crypto.randomUUID() };
    const base64 = Buffer.from("\xff\xd8\xff\xe0synthetic", "latin1").toString("base64");
    expect(
      storeAiTurnSchema.safeParse({ ...turn, image: { mediaType: "image/jpeg", base64 } }).success,
    ).toBe(true);
    for (const image of [
      { mediaType: "image/png", base64 },
      { mediaType: "image/jpeg", base64: "https://example.test/image.jpg" },
      { mediaType: "image/jpeg", base64: base64 + "A".repeat(7_000_000) },
    ]) {
      expect(storeAiTurnSchema.safeParse({ ...turn, image }).success).toBe(false);
    }
  });

  it("限制消息长度并要求显式确认", () => {
    expect(aiMessageSchema.parse({ text: "  查一下今天小费  " })).toMatchObject({
      text: "查一下今天小费",
      locale: "zh-CN",
    });
    expect(aiMessageSchema.parse({ text: "tips today", locale: "en-US" }).locale).toBe("en-US");
    expect(aiMessageSchema.safeParse({ text: "tips today", locale: "fr-FR" }).success).toBe(false);
    expect(confirmAiPreviewSchema.safeParse({ confirm: false }).success).toBe(false);
  });

  it("工具参数拒绝未知字段和负数金额", () => {
    expect(
      aiWorkToolArgumentsSchema.safeParse({
        operation: "CREATE",
        employeeName: "Amy",
        serviceName: "按摩",
        serviceDurationMinutes: 60,
        cashServiceCents: 10_000,
      }).success,
    ).toBe(true);
    expect(
      aiWorkToolArgumentsSchema.safeParse({
        operation: "CREATE",
        employeeName: "Amy",
        serviceName: "按摩",
        serviceDurationMinutes: 60,
        addons: [{ name: "热石" }],
        discounts: [{ name: "优惠", amountCents: 500 }],
      }).success,
    ).toBe(true);
    expect(
      aiWorkToolArgumentsSchema.safeParse({
        operation: "CREATE",
        employeeName: "Amy",
        serviceName: "按摩",
        serviceDurationMinutes: 60,
        cashServiceCents: -1,
      }).success,
    ).toBe(false);
    expect(
      aiWorkToolArgumentsSchema.safeParse({
        operation: "CREATE",
        employeeName: "Amy",
        serviceName: "按摩",
      }).success,
    ).toBe(false);
    expect(
      aiWorkToolArgumentsSchema.safeParse({
        operation: "DELETE",
        recordId: crypto.randomUUID(),
        reason: "重复",
        arbitrarySql: "DROP TABLE",
      }).success,
    ).toBe(false);
  });
});
