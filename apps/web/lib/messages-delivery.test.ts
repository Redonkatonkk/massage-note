import { afterEach, expect, it, vi } from "vitest";
import {
  messagesNeedsReviewLabel,
  messagesReceiptError,
  messagesReceiptLabel,
  messagesStatusClass,
  messagesPollInterval,
} from "./messages-delivery";
import { translateText } from "./i18n";

afterEach(() => vi.useRealTimers());
it("polls in-flight tasks quickly and receipts for their first hour, without reviving cancelled or old tasks", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-26T12:00:00Z"));
  const item = { status: "SENT" as const, createdAt: "2026-10-26T11:30:00Z" };
  expect(messagesPollInterval([item], 15_000)).toBe(60_000);
  expect(messagesPollInterval([{ ...item, status: "FAILED" }], 15_000)).toBe(60_000);
  expect(messagesPollInterval([item, { ...item, status: "QUEUED" }], 15_000)).toBe(15_000);
  expect(messagesPollInterval([{ ...item, deliveryStatus: "DELIVERED" }], 15_000)).toBeNull();
  expect(messagesPollInterval([{ ...item, status: "CANCELLED" }], 15_000)).toBeNull();
  // SMS often never confirms delivery; after the first hour the page stops polling.
  expect(messagesPollInterval([{ ...item, createdAt: "2026-10-26T10:59:00Z" }], 15_000)).toBeNull();
  expect(messagesPollInterval([], 15_000)).toBeNull();
  // A task queued for over an hour waits on an offline Mac: check every five minutes, not every few seconds.
  expect(
    messagesPollInterval(
      [{ ...item, status: "QUEUED", createdAt: "2026-10-26T10:00:00Z" }],
      15_000,
    ),
  ).toBe(300_000);
  expect(
    messagesReceiptLabel({ ...item, status: "QUEUED", deliveryStatus: "DELIVERED" }),
  ).toBeNull();
  expect(messagesReceiptError({ ...item, lastError: "obsolete failure" })).toBeNull();
  const macError = { ...item, deliveryStatus: "FAILED" as const, deliveryErrorCode: 100 };
  expect(messagesReceiptLabel(macError)).toBe(messagesNeedsReviewLabel);
  expect(messagesStatusClass(macError)).toBe("is-sent");
  expect(translateText(messagesNeedsReviewLabel, "en-US")).toBe("Check delivery");
  expect(translateText(messagesReceiptError(macError)!, "en-US")).toContain("error 100");
});
