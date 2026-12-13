import { NotFoundException } from "@nestjs/common";
import { Prisma } from "@massage-note/database";
import { PrismaService } from "../database/prisma.service.js";

export async function findBoardStore(
  client: Pick<PrismaService, "store"> | Prisma.TransactionClient,
  storeId: string,
) {
  const store = await client.store.findFirst({
    where: { id: storeId, status: "ACTIVE", deletedAt: null },
    select: {
      id: true,
      timezone: true,
      businessCutoffLocal: true,
      automaticDispatchEnabled: true,
      dispatchRuleId: true,
      nextGiftCardSerialNumber: true,
      cashSettlementEnabled: true,
      cashSettlementCycle: true,
      cashResetWeekday: true,
      cashResetMonthDay: true,
      cashResetAmountCents: true,
      payrollPayoutRules: true,
      version: true,
      weeklyDispatchJson: true,
      weeklyDispatchEffectiveFrom: true,
    },
  });
  if (!store) {
    throw new NotFoundException({
      code: "STORE_NOT_FOUND",
      messageZh: "店铺不存在或已停用",
    });
  }
  return store;
}
