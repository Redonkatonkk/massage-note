import { describe, expect, it } from "vitest";
import {
  addonInputSchema,
  confirmPaymentSchema,
  saveWorkRecordSchema,
  createWorkRecordSchema,
  createDetailedWorkRecordSchema,
  updateWorkRecordSchema,
} from "../src/index.js";

describe("付款确认契约", () => {
  it("礼物卡可以按任意用户名记录，数字用户名保持文本，仍须填写金额", () => {
    const input = {
      version: 1,
      giftCardIsOnline: true,
      giftCardSerialNumber: " 001001 ",
      giftCardServiceCents: 1000,
    };
    expect(confirmPaymentSchema.parse(input)).toMatchObject({
      giftCardIsOnline: true,
      giftCardSerialNumber: "001001",
    });
    expect(confirmPaymentSchema.safeParse({ ...input, giftCardSerialNumber: null }).success).toBe(
      false,
    );
    expect(confirmPaymentSchema.safeParse({ ...input, giftCardServiceCents: 0 }).success).toBe(
      false,
    );
  });
  it.each([
    ["0012", false],
    ["1001", false],
    ["123", true],
    ["10000", true],
    ["001001", true],
    ["alice", true],
  ])("付款 %s 自动识别，忽略相反的旧模式", (identifier, online) => {
    expect(
      confirmPaymentSchema.parse({
        version: 1,
        giftCardSerialNumber: ` ${identifier} `,
        giftCardIsOnline: !online,
        giftCardServiceCents: 1000,
      }),
    ).toMatchObject({ giftCardSerialNumber: identifier, giftCardIsOnline: online });
  });
  it("每组填写一项后把另一项补为 0", () => {
    expect(
      confirmPaymentSchema.parse({
        version: 1,
        cashServiceCents: 10_000,
        cardTipCents: 2_000,
      }),
    ).toEqual({
      version: 1,
      cashServiceCents: 10_000,
      cardServiceCents: 0,
      giftCardSerialNumber: null,
      giftCardServiceCents: 0,
      cashTipCents: 0,
      cardTipCents: 2_000,
      giftCardTipCents: 0,
    });
  });

  it("明确输入 0 是有效值", () => {
    expect(
      confirmPaymentSchema.safeParse({
        version: 1,
        cashServiceCents: 0,
        cashTipCents: 0,
      }).success,
    ).toBe(true);
  });

  it("普通现金或刷卡付款接受客户端显式传入空礼物卡序列号", () => {
    expect(
      confirmPaymentSchema.parse({
        version: 2,
        cashServiceCents: 8_000,
        giftCardSerialNumber: null,
        giftCardServiceCents: 0,
        giftCardTipCents: 0,
      }),
    ).toEqual({
      version: 2,
      cashServiceCents: 8_000,
      cardServiceCents: 0,
      giftCardSerialNumber: null,
      giftCardServiceCents: 0,
      cashTipCents: 0,
      cardTipCents: 0,
      giftCardTipCents: 0,
    });
  });

  it("小费可以全部留空并按 0 处理，但大费不能全部留空", () => {
    expect(
      confirmPaymentSchema.parse({
        version: 1,
        cardServiceCents: 10_000,
      }),
    ).toEqual({
      version: 1,
      cashServiceCents: 0,
      cardServiceCents: 10_000,
      giftCardSerialNumber: null,
      giftCardServiceCents: 0,
      cashTipCents: 0,
      cardTipCents: 0,
      giftCardTipCents: 0,
    });

    const result = confirmPaymentSchema.safeParse({ version: 1 });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toHaveLength(1);
      expect(result.error.issues[0]?.path).toEqual(["cashServiceCents"]);
    }
  });

  it("礼物卡付款必须同时提供序列号和大费或小费金额", () => {
    expect(
      confirmPaymentSchema.parse({
        version: 1,
        giftCardSerialNumber: "GC-2026-001",
        giftCardServiceCents: 8_000,
        giftCardTipCents: 2_000,
      }),
    ).toEqual({
      version: 1,
      cashServiceCents: 0,
      cardServiceCents: 0,
      giftCardSerialNumber: "GC-2026-001",
      giftCardIsOnline: true,
      giftCardServiceCents: 8_000,
      cashTipCents: 0,
      cardTipCents: 0,
      giftCardTipCents: 2_000,
    });
    expect(
      confirmPaymentSchema.safeParse({
        version: 1,
        giftCardServiceCents: 8_000,
      }).success,
    ).toBe(false);
    expect(
      confirmPaymentSchema.safeParse({
        version: 1,
        giftCardSerialNumber: "GC-EMPTY",
        giftCardServiceCents: 0,
      }).success,
    ).toBe(false);
  });
});

describe("记工项目来源契约", () => {
  const membershipId = "56d4a93a-5a73-49df-93c2-704ae844faa4";
  const itemId = "115e9be0-c76e-4d8d-bcec-55618c74450e";

  it("不算排工作为独立可选布尔字段创建、更新和取消", () => {
    const input = {
      employeeMembershipId: membershipId,
      startAt: "2026-10-09T14:00:00-04:00",
      serviceItemId: itemId,
      isDispatchExcluded: true,
    };
    expect(createWorkRecordSchema.parse(input)).toEqual(input);
    expect(createWorkRecordSchema.parse({ ...input, isHighlighted: false }).isHighlighted).toBe(
      false,
    );
    expect(updateWorkRecordSchema.parse({ version: 2, isDispatchExcluded: false })).toEqual({
      version: 2,
      isDispatchExcluded: false,
    });
    expect(updateWorkRecordSchema.parse({ version: 2 })).not.toHaveProperty("isDispatchExcluded");
    expect(createWorkRecordSchema.safeParse({ ...input, isDispatchExcluded: "true" }).success).toBe(
      false,
    );
    expect(updateWorkRecordSchema.safeParse({ version: 2, isDispatchExcluded: 1 }).success).toBe(
      false,
    );
  });
  it("占位只接收员工和占位时间，其他记录要求项目或时长", () => {
    const input = {
      employeeMembershipId: membershipId,
      startAt: "2026-10-06T14:00:00-04:00",
      isPlaceholder: true,
    };
    expect(createWorkRecordSchema.parse(input)).toEqual(input);
    expect(createWorkRecordSchema.safeParse({ ...input, isPlaceholder: false }).success).toBe(
      false,
    );
    expect(
      createWorkRecordSchema.safeParse({ ...input, isPlaceholder: false, serviceItemId: itemId })
        .success,
    ).toBe(true);
  });

  it("只记时长不关联任何项目，保留标记并拒绝混用项目", () => {
    const input = {
      employeeMembershipId: membershipId,
      startAt: "2026-10-26T14:00:00-04:00",
      durationMinutes: 120,
      isHighlighted: true,
      isDispatchExcluded: true,
    };
    expect(createWorkRecordSchema.parse(input)).toEqual(input);
    for (const durationMinutes of [0, -1, 721, 1.5])
      expect(createWorkRecordSchema.safeParse({ ...input, durationMinutes }).success).toBe(false);
    for (const extra of [
      { serviceItemId: itemId },
      { serviceDurationMinutes: 60 },
      { customService: { name: "项目", shortName: "项", amountCents: 0, durationMinutes: 60 } },
      { isPlaceholder: true },
    ]) {
      expect(createWorkRecordSchema.safeParse({ ...input, ...extra }).success).toBe(false);
    }
  });

  it.each([
    { serviceItemId: itemId },
    { serviceDurationMinutes: 60 },
    { durationMinutes: 60 },
    { customService: { name: "自定义", shortName: "自定", amountCents: 0, durationMinutes: 60 } },
    { isHighlighted: true },
    { isHighlighted: false },
    { isHighlighted: undefined },
    { isDispatchExcluded: true },
    { isDispatchExcluded: false },
    { isDispatchExcluded: undefined },
    { note: "跳过" },
    { amountCents: 0 },
  ])("占位拒绝附带业务字段 %j", (extra) => {
    expect(
      createWorkRecordSchema.safeParse({
        employeeMembershipId: membershipId,
        startAt: "2026-10-06T14:00:00-04:00",
        isPlaceholder: true,
        ...extra,
      }).success,
    ).toBe(false);
  });

  it("自定义主要项目只接收自定义内容，不伪装成预设项目", () => {
    expect(
      createWorkRecordSchema.safeParse({
        employeeMembershipId: membershipId,
        startAt: "2026-08-04T14:00:00-04:00",
        customService: {
          name: "自定义 75 分钟",
          shortName: "75分",
          amountCents: 12_000,
          durationMinutes: 75,
        },
      }).success,
    ).toBe(true);
  });

  it("快速记工和详情修改都接受高亮标记", () => {
    expect(
      createWorkRecordSchema.parse({
        employeeMembershipId: membershipId,
        startAt: "2026-08-04T14:00:00-04:00",
        serviceItemId: itemId,
        isHighlighted: true,
      }).isHighlighted,
    ).toBe(true);
    expect(updateWorkRecordSchema.parse({ version: 2, isHighlighted: false })).toEqual({
      version: 2,
      isHighlighted: false,
    });
  });

  it("快速记工拒绝已经废弃的逐工派工字段", () => {
    expect(
      createWorkRecordSchema.safeParse({
        employeeMembershipId: membershipId,
        startAt: "2026-08-04T14:00:00-04:00",
        serviceItemId: itemId,
        dispatchIntentId: "5d83e0da-ec7c-405d-950f-08ea1768f505",
      }).success,
    ).toBe(false);
  });

  it("修改主要项目时不能同时选择预设和自定义项目", () => {
    expect(
      updateWorkRecordSchema.safeParse({
        version: 1,
        serviceItemId: itemId,
        serviceDurationMinutes: 60,
        customService: {
          name: "自定义",
          shortName: "自定",
          amountCents: 10_000,
          durationMinutes: 60,
        },
      }).success,
    ).toBe(false);
  });

  it("详情修改接受单笔提成与人工结算标记", () => {
    expect(
      updateWorkRecordSchema.parse({
        version: 2,
        mainServiceCommissionBps: 6_500,
        tipSettledManualFlag: true,
        largeFeeSettledManualFlag: false,
      }),
    ).toEqual({
      version: 2,
      mainServiceCommissionBps: 6_500,
      tipSettledManualFlag: true,
      largeFeeSettledManualFlag: false,
    });
  });

  it("详情修改可为单笔记工停用自动折扣", () => {
    expect(
      updateWorkRecordSchema.parse({
        version: 3,
        automaticDiscountSuppressed: true,
      }),
    ).toEqual({
      version: 3,
      automaticDiscountSuppressed: true,
    });
  });

  it("预设加项必须带项目编号，自定义加项不能带项目编号", () => {
    expect(
      addonInputSchema.safeParse({
        isCustom: false,
        name: "热石",
        shortName: "热石",
        amountCents: 2_000,
      }).success,
    ).toBe(false);
    expect(
      addonInputSchema.safeParse({
        sourceItemId: itemId,
        isCustom: true,
        name: "自定义热石",
        shortName: "热石",
        amountCents: 2_000,
      }).success,
    ).toBe(false);
  });
});

it("详情和付款原子保存必须引用同一版本", () => {
  expect(
    saveWorkRecordSchema.safeParse({
      details: { version: 1, note: "test" },
      payment: { version: 2, cashServiceCents: 100 },
    }).success,
  ).toBe(false);
  expect(
    saveWorkRecordSchema.safeParse({
      details: { version: 1, note: "test" },
      payment: { version: 1, cashServiceCents: 100 },
    }).success,
  ).toBe(true);
});

describe("百分比折扣契约", () => {
  const discount = { isCustom: true, name: "比例优惠", amountCents: 0 };
  it("保留比例并兼容旧金额请求", () => {
    expect(
      updateWorkRecordSchema.parse({ version: 1, discounts: [{ ...discount, rateBps: 1250 }] })
        .discounts?.[0]?.rateBps,
    ).toBe(1250);
    expect(updateWorkRecordSchema.safeParse({ version: 1, discounts: [discount] }).success).toBe(
      true,
    );
  });
  it.each([-1, 10001, 1.5])("拒绝无效比例 %s", (rateBps) => {
    expect(
      updateWorkRecordSchema.safeParse({ version: 1, discounts: [{ ...discount, rateBps }] })
        .success,
    ).toBe(false);
  });
});

describe("详细记工新建契约", () => {
  const create = {
    employeeMembershipId: "56d4a93a-5a73-49df-93c2-704ae844faa4",
    startAt: "2026-10-26T14:00:00-04:00",
    serviceItemId: "115e9be0-c76e-4d8d-bcec-55618c74450e",
    serviceDurationMinutes: 60,
  };
  it("接收完整详情和可选付款，初始版本必须为 1", () => {
    expect(
      createDetailedWorkRecordSchema.safeParse({ create, details: { version: 1, note: "待付款" } })
        .success,
    ).toBe(true);
    expect(
      createDetailedWorkRecordSchema.parse({
        create,
        details: { version: 1 },
        payment: { version: 1, cashServiceCents: 0 },
      }).payment,
    ).toMatchObject({ cashServiceCents: 0, cardServiceCents: 0, cashTipCents: 0, cardTipCents: 0 });
    expect(
      createDetailedWorkRecordSchema.safeParse({ create, details: { version: 2 } }).success,
    ).toBe(false);
    expect(
      createDetailedWorkRecordSchema.safeParse({
        create,
        details: { version: 1 },
        payment: { version: 2, cashServiceCents: 60 },
      }).success,
    ).toBe(false);
  });
  it("零实收允许未选项目和时长，有实收和占位仍拒绝", () => {
    const unassigned = {
      employeeMembershipId: create.employeeMembershipId,
      startAt: create.startAt,
      durationMinutes: null,
    };
    expect(
      createDetailedWorkRecordSchema.safeParse({ create: unassigned, details: { version: 1 } })
        .success,
    ).toBe(true);
    expect(
      createDetailedWorkRecordSchema.safeParse({
        create: unassigned,
        details: { version: 1 },
        payment: { version: 1, cashServiceCents: 0 },
      }).success,
    ).toBe(true);
    expect(
      createDetailedWorkRecordSchema.safeParse({
        create: { ...unassigned, durationMinutes: 60 },
        details: { version: 1 },
      }).success,
    ).toBe(true);
    expect(
      createDetailedWorkRecordSchema.safeParse({
        create: unassigned,
        details: { version: 1 },
        payment: { version: 1, cashServiceCents: 100 },
      }).success,
    ).toBe(false);
    expect(
      createDetailedWorkRecordSchema.safeParse({
        create: unassigned,
        details: { version: 1 },
        payment: { version: 1, giftCardServiceCents: 100, giftCardSerialNumber: "gift" },
      }).success,
    ).toBe(false);
    expect(
      createDetailedWorkRecordSchema.safeParse({
        create: {
          employeeMembershipId: create.employeeMembershipId,
          startAt: create.startAt,
          isPlaceholder: true,
        },
        details: { version: 1 },
      }).success,
    ).toBe(false);
    expect(
      createDetailedWorkRecordSchema.safeParse({
        create,
        details: { version: 1 },
        payment: { version: 1, cashServiceCents: -1 },
      }).success,
    ).toBe(false);
  });
});

describe("optional customer classification", () => {
  const create = {
    employeeMembershipId: "10000000-0000-4000-8000-000000000001",
    startAt: "2026-11-10T15:00:00.000Z",
    durationMinutes: 60,
  };
  it.each(["NEW", "RETURNING", null, undefined])(
    "accepts customerType %s in create and update",
    (customerType) => {
      expect(createWorkRecordSchema.parse({ ...create, customerType }).customerType).toBe(
        customerType,
      );
      expect(updateWorkRecordSchema.parse({ version: 1, customerType }).customerType).toBe(
        customerType,
      );
    },
  );
  it.each(["MALE", "FEMALE", null, undefined])(
    "accepts customerGender %s in create and update",
    (customerGender) => {
      expect(createWorkRecordSchema.parse({ ...create, customerGender }).customerGender).toBe(
        customerGender,
      );
      expect(updateWorkRecordSchema.parse({ version: 1, customerGender }).customerGender).toBe(
        customerGender,
      );
    },
  );
  it("rejects invalid classifications and any classification field on placeholders", () => {
    expect(updateWorkRecordSchema.safeParse({ version: 1, customerType: "OLD" }).success).toBe(
      false,
    );
    expect(updateWorkRecordSchema.safeParse({ version: 1, customerGender: "OTHER" }).success).toBe(
      false,
    );
    for (const classification of [
      { customerType: "NEW" },
      { customerType: "RETURNING" },
      { customerType: null },
      { customerGender: "MALE" },
      { customerGender: "FEMALE" },
      { customerGender: null },
    ]) {
      expect(
        createWorkRecordSchema.safeParse({
          employeeMembershipId: create.employeeMembershipId,
          startAt: create.startAt,
          isPlaceholder: true,
          ...classification,
        }).success,
      ).toBe(false);
    }
  });
});
