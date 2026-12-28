import { describe, expect, it } from "vitest";
import { activeWorkRecord } from "./work-status";

const record = (
  id: string,
  startAt: string,
  endAt: string | null,
  status: "PENDING_PAYMENT" | "CONFIRMED" | "PLACEHOLDER" = "PENDING_PAYMENT",
) => ({
  id,
  startAt,
  endAt,
  status,
});

describe("今日员工工作状态", () => {
  const now = Date.parse("2026-08-11T16:00:00.000Z");

  it("占位即使没有结束时间也不表示员工正在工作", () => {
    expect(
      activeWorkRecord(
        [record("placeholder", "2026-08-11T15:00:00.000Z", null, "PLACEHOLDER")],
        now,
      ),
    ).toBeNull();
  });

  it("没有覆盖当前时间的记工时为空闲", () => {
    expect(
      activeWorkRecord(
        [
          record("past", "2026-08-11T14:00:00.000Z", "2026-08-11T15:00:00.000Z"),
          record("future", "2026-08-11T17:00:00.000Z", "2026-08-11T18:00:00.000Z"),
        ],
        now,
      ),
    ).toBeNull();
  });

  it("两笔待结账项目同时进行时返回下工最晚的一笔", () => {
    expect(
      activeWorkRecord(
        [
          record("early", "2026-08-11T15:30:00.000Z", "2026-08-11T16:30:00.000Z"),
          record("late", "2026-08-11T15:45:00.000Z", "2026-08-11T17:00:00.000Z"),
        ],
        now,
      )?.id,
    ).toBe("late");
  });

  it("提前付款保留预计下工时间，并在到点后恢复空闲", () => {
    const confirmed = record(
      "confirmed",
      "2026-08-11T15:30:00.000Z",
      "2026-08-11T17:00:00.000Z",
      "CONFIRMED",
    );
    expect(activeWorkRecord([confirmed], now)).toBe(confirmed);
    expect(activeWorkRecord([confirmed], Date.parse(confirmed.endAt!))).toBeNull();
  });

  it("已付款和待结账的记工重叠时，使用最晚的下工时间", () => {
    expect(
      activeWorkRecord(
        [
          record(
            "confirmed-late",
            "2026-08-11T15:30:00.000Z",
            "2026-08-11T18:00:00.000Z",
            "CONFIRMED",
          ),
          record("pending", "2026-08-11T15:45:00.000Z", "2026-08-11T16:30:00.000Z"),
        ],
        now,
      )?.id,
    ).toBe("confirmed-late");
  });

  it("到达下工时间即恢复为空闲，无结束时间则保持进行中", () => {
    expect(
      activeWorkRecord(
        [record("ended", "2026-08-11T15:00:00.000Z", "2026-08-11T16:00:00.000Z")],
        now,
      ),
    ).toBeNull();
    const open = record("open", "2026-08-11T15:00:00.000Z", null, "CONFIRMED");
    expect(activeWorkRecord([open], now)).toBe(open);
    expect(activeWorkRecord([{ ...open, deletedAt: "2026-08-11T15:01:00.000Z" }], now)).toBeNull();
  });
});
