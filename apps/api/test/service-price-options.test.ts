import { describe, expect, it } from "vitest";
import {
  chooseServicePriceOption,
  statedServicePrices,
} from "../src/common/service-price-options.js";

const options = [
  {
    id: "short-foot",
    durationMinutes: 90,
    priceCents: 11_000n,
    priceOptionLabel: "30分钟脚＋60分钟身体",
  },
  {
    id: "long-foot",
    durationMinutes: 90,
    priceCents: 12_000n,
    priceOptionLabel: "60分钟脚＋30分钟身体",
  },
  { id: "hour", durationMinutes: 60, priceCents: 8_000n, priceOptionLabel: null },
];

describe("service price options", () => {
  it("requires an exact option when one duration has several list prices", () => {
    expect(() => chooseServicePriceOption(options, { durationMinutes: 90 })).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: "SERVICE_PRICE_OPTION_AMBIGUOUS" }),
      }),
    );
    expect(chooseServicePriceOption(options, { durationMinutes: 60 }).id).toBe("hour");
    expect(
      chooseServicePriceOption(options, { durationMinutes: 90, optionId: "long-foot" }).id,
    ).toBe("long-foot");
    expect(() =>
      chooseServicePriceOption(options, { durationMinutes: 60, optionId: "long-foot" }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: "SERVICE_PRICE_OPTION_STALE" }),
      }),
    );
  });

  it("uses explicitly stated labels and prices, with payment kept separate", () => {
    expect(
      chooseServicePriceOption(options, {
        durationMinutes: 90,
        evidence: "Combo 90分钟，60分钟脚＋30分钟身体，现金 $110",
      }).id,
    ).toBe("long-foot");
    expect(
      chooseServicePriceOption(options, {
        durationMinutes: 90,
        evidence: "Combo 90 min $110.00, card $120",
      }).id,
    ).toBe("short-foot");
    expect(() =>
      chooseServicePriceOption(options, {
        durationMinutes: 90,
        optionId: "long-foot",
        evidence: "Combo 90分钟，现金 $120",
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: "SERVICE_PRICE_OPTION_AMBIGUOUS" }),
      }),
    );
    expect(() =>
      chooseServicePriceOption(options, {
        durationMinutes: 90,
        evidence: "Combo 90分钟 档位 60分钟脚＋30分钟身体，档价 $110",
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: "SERVICE_PRICE_OPTION_AMBIGUOUS" }),
      }),
    );
    expect(statedServicePrices("档价 $1,200.50，实收 $100")).toEqual([120_050n]);
  });
});
