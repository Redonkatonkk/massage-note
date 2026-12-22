import { BadRequestException } from "@nestjs/common";
import type { DispatchSmsSettings } from "@massage-note/contracts";
import type { Prisma, Store } from "@massage-note/database";
import { firstDispatchDate } from "../common/dispatch-sms-time.js";

import { activeDispatchRule } from "./dispatch-rules.js";
import { nextDispatchSmsSettings } from "./dispatch-sms-settings-values.js";

export const dispatchSmsSettingsSelect = {
  enabled: true,
  sendTimeLocal: true,
  phoneE164: true,
} as const;

export async function updateDispatchSmsSettings(
  transaction: Prisma.TransactionClient,
  previousStore: Store,
  store: Store,
  input: DispatchSmsSettings | undefined,
  actor: { userId: string; membershipId: string; requestId: string },
) {
  const rule = activeDispatchRule(store);
  if (input?.enabled && !rule) {
    throw new BadRequestException({
      code: "DISPATCH_SMS_RANKING_DISABLED",
      messageZh: "请先开启每日开门排位，再开启排工短信",
    });
  }
  const timingChanged =
    store.timezone !== previousStore.timezone || rule !== activeDispatchRule(previousStore);
  if (
    input === undefined &&
    !timingChanged &&
    store.automaticDispatchEnabled === previousStore.automaticDispatchEnabled
  )
    return;

  const where = { storeId: store.id };
  const previous = await transaction.dispatchSmsSettings.findUnique({
    where,
    select: dispatchSmsSettingsSelect,
  });
  const next = nextDispatchSmsSettings(previous, input, rule !== null, timingChanged);
  if (!next) return;
  const startOnDate = next.enabled
    ? firstDispatchDate(new Date(), store.timezone, next.sendTimeLocal)
    : null;
  const data = { ...next, startOnDate };
  await transaction.dispatchSmsSettings.upsert({
    where,
    create: { ...where, ...data },
    update: data,
  });
  await transaction.dispatchSmsDelivery.updateMany({
    where: { ...where, status: { in: ["QUEUED", "CLAIMED"] }, dispatchStartedAt: null },
    data: {
      status: "CANCELLED",
      lastErrorCode: "SETTINGS_CHANGED",
      leaseToken: null,
      leaseExpiresAt: null,
    },
  });
  await transaction.auditLog.create({
    data: {
      storeId: store.id,
      actorUserId: actor.userId,
      actorMembershipId: actor.membershipId,
      source: "api",
      action: "dispatch_sms.settings_updated",
      entityType: "store",
      entityId: store.id,
      requestId: actor.requestId,
      afterJson: {
        enabled: next.enabled,
        sendTimeLocal: next.sendTimeLocal,
        recipientChanged: next.phoneE164 !== previous?.phoneE164,
      },
    },
  });
}
