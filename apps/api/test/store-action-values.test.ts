import { describe, expect, it } from "vitest";
import { routineStoreAction, type StoreActionCommand } from "../src/ai/store-action-values.js";

const today = "2026-12-17";
const clock =
  (recordBusinessDate = today) =>
  () => ({ today, dateOf: (date: Date) => date.toISOString().slice(0, 10), recordBusinessDate });
const start = `${today}T15:00:00.000Z`;
const member = "00000000-0000-4000-8000-000000000001";
const command = (action: string, data: Record<string, unknown>): StoreActionCommand => ({
  action,
  params: {},
  data,
});

describe("AI 店铺助手直接写入", () => {
  it("自定义金额、加项、折扣和提成必须出自用户原话，否则走预览", () => {
    const custom = command("work_create", {
      employeeMembershipId: member,
      startAt: start,
      customService: { name: "按摩", amountCents: 8000, durationMinutes: 60 },
    });
    expect(routineStoreAction(custom, "帮张三记一单按摩 60 分钟 80 元", clock())).toBe(true);
    expect(routineStoreAction(custom, "帮张三记一单自定义按摩", clock())).toBe(false);

    const detailed = (details: Record<string, unknown>) =>
      command("work_create_detailed", {
        create: { employeeMembershipId: member, startAt: start, serviceItemId: member },
        details: { version: 1, ...details },
      });
    expect(
      routineStoreAction(
        detailed({
          addons: [{ isCustom: false, sourceItemId: member, name: "热石", amountCents: 2000 }],
        }),
        "记一单足疗加热石",
        clock(),
      ),
    ).toBe(false);
    expect(
      routineStoreAction(
        detailed({
          addons: [{ isCustom: false, sourceItemId: member, name: "热石", amountCents: 2000 }],
        }),
        "记一单足疗加热石 20",
        clock(),
      ),
    ).toBe(true);
    expect(
      routineStoreAction(
        detailed({ discounts: [{ isCustom: true, name: "熟客", amountCents: 0, rateBps: 2000 }] }),
        "记一单足疗打八折",
        clock(),
      ),
    ).toBe(true);
    expect(
      routineStoreAction(
        detailed({ discounts: [{ isCustom: true, name: "熟客", amountCents: 0, rateBps: 1500 }] }),
        "记一单足疗打八折",
        clock(),
      ),
    ).toBe(false);
    expect(
      routineStoreAction(detailed({ mainServiceCommissionBps: 7000 }), "记一单足疗", clock()),
    ).toBe(false);
    expect(
      routineStoreAction(
        detailed({ mainServiceCommissionBps: 7000 }),
        "记一单足疗，提成 70%",
        clock(),
      ),
    ).toBe(true);
  });

  it("改记工归属员工和保存整张周排班都先预览", () => {
    expect(
      routineStoreAction(
        command("work_update", { version: 2, note: "熟客" }),
        "把这单备注改成熟客",
        clock(),
      ),
    ).toBe(true);
    expect(
      routineStoreAction(
        command("work_update", { version: 2, employeeMembershipId: member }),
        "把这单改成小王",
        clock(),
      ),
    ).toBe(false);
    expect(
      routineStoreAction(
        command("schedule_save_weekly_dispatch", { days: [] }),
        "把周三排班改一下",
        clock(),
      ),
    ).toBe(false);
    expect(routineStoreAction(command("schedule_clock_in", {}), "小王上班打卡", clock())).toBe(
      true,
    );
  });
});
