import { dateAtUtc } from "../common/utc-date.js";
import { isDeepStrictEqual } from "node:util";
import { Prisma, type Store } from "@massage-note/database";
import { activeDispatchRule } from "../stores/dispatch-rules.js";
import { fullTimePartTimeDispatchRule, rankingExplanationSchema } from "@massage-note/contracts";
import { dispatchRankingContext } from "./dispatch-ranking-context.js";
import { scheduledMembershipIds } from "./weekly-dispatch.js";
import { activeAuditWhere } from "../common/active-audit.js";

export async function prepareWeeklyDispatch(
  transaction: Prisma.TransactionClient,
  currentStore: Pick<
    Store,
    | "id"
    | "weeklyDispatchEffectiveFrom"
    | "weeklyDispatchJson"
    | "automaticDispatchEnabled"
    | "dispatchRuleId"
  >,
  businessDate: string,
  currentDate: string,
  actor: { userId: string; membershipId: string | null },
  requestId: string,
) {
  const storeId = currentStore.id;
  const effectiveFrom = currentStore.weeklyDispatchEffectiveFrom?.toISOString().slice(0, 10);
  if (!effectiveFrom || businessDate < effectiveFrom) return { applied: false, rankingReady: null };
  const closings = await transaction.businessDayClosing.findFirst({
    where: { storeId, businessDate: dateAtUtc(businessDate), status: "CLOSED" },
    select: { id: true },
  });
  if (closings) {
    return { applied: false, rankingReady: null };
  }
  // Daily manual removals override the recurring template. A later manual
  // addition clears the override; template applications never do.
  const activeHistory = await activeAuditWhere(transaction, storeId);
  const manualChanges = await transaction.auditLog.findMany({
    where: {
      storeId,
      businessDate: dateAtUtc(businessDate),
      AND: activeHistory,
      action: { in: ["board.row_removed", "board.row_added"] },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { action: true, beforeJson: true, afterJson: true },
  });
  const seenMembershipIds = new Set<string>();
  const excludedMembershipIds = new Set<string>();
  for (const change of manualChanges) {
    const snapshot = (
      change.action === "board.row_removed" ? change.beforeJson : change.afterJson
    ) as { membershipId?: string } | null;
    const membershipId = snapshot?.membershipId;
    if (!membershipId || seenMembershipIds.has(membershipId)) continue;
    seenMembershipIds.add(membershipId);
    if (change.action === "board.row_removed") excludedMembershipIds.add(membershipId);
  }
  const ids = scheduledMembershipIds(currentStore, businessDate).filter(
    (id) => !excludedMembershipIds.has(id),
  );
  const board = await transaction.dailyBoard.upsert({
    where: { storeId_businessDate: { storeId, businessDate: dateAtUtc(businessDate) } },
    create: { storeId, businessDate: dateAtUtc(businessDate) },
    update: {},
  });
  await transaction.$queryRaw`SELECT id FROM daily_boards WHERE id = ${board.id}::uuid FOR UPDATE`;
  const fresh = await transaction.dailyBoard.findUniqueOrThrow({
    where: { id: board.id },
    include: { rows: true },
  });
  const isFuture = businessDate > currentDate;
  if (fresh.weeklyDispatchAppliedAt && !isFuture) return { applied: false, rankingReady: null };
  // Remember which rows were introduced by the template; manual additions remain independent.
  const previousApplication =
    isFuture && fresh.weeklyDispatchAppliedAt
      ? await transaction.auditLog.findFirst({
          where: {
            storeId,
            entityId: board.id,
            action: "board.weekly_dispatch_applied",
            AND: activeHistory,
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { afterJson: true },
        })
      : null;
  const previousData = previousApplication?.afterJson as {
    overwritten?: boolean;
    managedMembershipIds?: string[];
    addedMembershipIds?: string[];
  } | null;
  if (previousData?.overwritten) return { applied: false, rankingReady: !fresh.rankingPending };
  const previousManaged =
    previousData?.managedMembershipIds ?? previousData?.addedMembershipIds ?? [];
  const selected = await transaction.storeMembership.findMany({
    where: { id: { in: ids }, storeId, status: "ACTIVE", deletedAt: null, isServiceProvider: true },
    select: { id: true, displayName: true, employmentType: true },
  });
  const selectedIds = new Set(selected.map((item) => item.id));
  const removedMembershipIds: string[] = [];
  for (const row of fresh.rows) {
    if (
      !previousManaged.includes(row.membershipId) ||
      selectedIds.has(row.membershipId) ||
      (seenMembershipIds.has(row.membershipId) && !excludedMembershipIds.has(row.membershipId))
    )
      continue;
    const [records, shifts] = await Promise.all([
      transaction.workRecord.count({
        where: {
          storeId,
          businessDate: dateAtUtc(businessDate),
          employeeMembershipId: row.membershipId,
        },
      }),
      transaction.shift.count({
        where: { storeId, businessDate: dateAtUtc(businessDate), membershipId: row.membershipId },
      }),
    ]);
    if (records || shifts) continue;
    await transaction.dailyEmployeeRow.delete({ where: { id: row.id } });
    removedMembershipIds.push(row.membershipId);
  }
  const preserveCurrentRows = !isFuture && fresh.rows.length > 0;
  const missingIds = (preserveCurrentRows ? [] : ids).filter(
    (id) => selectedIds.has(id) && !fresh.rows.some((row) => row.membershipId === id),
  );
  const managedMembershipIds = [
    ...new Set([
      ...previousManaged.filter((id) => selectedIds.has(id) && !seenMembershipIds.has(id)),
      ...missingIds,
    ]),
  ];
  if (missingIds.length) {
    const max = await transaction.dailyEmployeeRow.aggregate({
      where: { boardId: board.id },
      _max: { position: true },
    });
    let position = max._max.position ?? new Prisma.Decimal(0);
    for (const membershipId of missingIds) {
      position = position.plus(1);
      await transaction.dailyEmployeeRow.create({
        data: { boardId: board.id, storeId, membershipId, position, addedBy: actor.userId },
      });
    }
  }
  const rows = await transaction.dailyEmployeeRow.findMany({
    where: { boardId: board.id },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    include: { membership: { select: { displayName: true, employmentType: true } } },
  });
  const visible = rows.filter((row) => !row.isHidden);
  let explanation: Prisma.InputJsonValue | undefined;
  let fullTimeOrder: string[] | undefined;
  let rankedAt: Date | undefined;
  const rule = activeDispatchRule(currentStore);
  const preserveManualOrder =
    isFuture &&
    rule !== null &&
    (await hasManualDispatchOrder(transaction, storeId, board.id, activeHistory));
  let rankingReady = visible.length === 0 || (preserveManualOrder && !fresh.rankingPending);
  if (
    !fresh.rankingPending &&
    !preserveCurrentRows &&
    !preserveManualOrder &&
    rule &&
    visible.length &&
    (rule !== fullTimePartTimeDispatchRule || visible.every((row) => row.membership.employmentType))
  ) {
    const { explanation: snapshot } = await dispatchRankingContext(
      transaction,
      storeId,
      businessDate,
      rule,
      visible,
    );
    if (snapshot) {
      rankingReady = true;
      const order = snapshot.entries.map((entry) => entry.membershipId);
      const hidden = rows.filter((row) => row.isHidden).map((row) => row.membershipId);
      const completeOrder = [...order, ...hidden];
      const previousExplanation = rankingExplanationSchema.safeParse(fresh.rankingExplanation).data;
      const previousSnapshot = previousExplanation && {
        ...previousExplanation,
        ruleId: previousExplanation.ruleId ?? fullTimePartTimeDispatchRule,
      };
      if (
        !isDeepStrictEqual(previousSnapshot, {
          ...snapshot,
          generatedAt: previousSnapshot?.generatedAt,
        }) ||
        completeOrder.some((id, index) => id !== rows[index]?.membershipId) ||
        (snapshot.schemaVersion === 3 &&
          !isDeepStrictEqual(fresh.fullTimeOrder, snapshot.fullTimeOrder))
      ) {
        for (const [index, id] of completeOrder.entries()) {
          const row = rows.find((item) => item.membershipId === id)!;
          await transaction.dailyEmployeeRow.update({
            where: { id: row.id },
            data: { position: new Prisma.Decimal(index + 1), version: { increment: 1 } },
          });
        }
        rankedAt = new Date();
        explanation = { ...snapshot, generatedAt: rankedAt.toISOString() };
        if (snapshot.schemaVersion === 3) fullTimeOrder = snapshot.fullTimeOrder;
      }
    }
  }
  if (
    fresh.weeklyDispatchAppliedAt &&
    !missingIds.length &&
    !removedMembershipIds.length &&
    !rankedAt &&
    JSON.stringify(previousManaged) === JSON.stringify(managedMembershipIds)
  )
    return { applied: false, rankingReady };
  const updateData: Prisma.DailyBoardUpdateInput = {
    weeklyDispatchAppliedAt: new Date(),
    version: { increment: 1 },
  };
  if (rankedAt && explanation) {
    updateData.rankedAt = rankedAt;
    updateData.rankingExplanation = explanation;
    if (fullTimeOrder) updateData.fullTimeOrder = fullTimeOrder;
  }
  const updated = await transaction.dailyBoard.update({
    where: { id: board.id },
    data: updateData,
  });
  await transaction.auditLog.create({
    data: {
      storeId,
      actorUserId: actor.membershipId ? actor.userId : null,
      actorMembershipId: actor.membershipId,
      source: actor.membershipId ? "api" : "scheduler",
      action: "board.weekly_dispatch_applied",
      entityType: "daily_board",
      entityId: board.id,
      businessDate: dateAtUtc(businessDate),
      afterJson: {
        addedMembershipIds: missingIds,
        removedMembershipIds,
        managedMembershipIds,
        rankedAt: rankedAt?.toISOString() ?? null,
        version: updated.version,
      },
      requestId,
    },
  });
  await transaction.domainOutbox.create({
    data: {
      storeId,
      topic: "board.weekly_dispatch_applied",
      aggregateType: "daily_board",
      aggregateId: board.id,
      payloadJson: {
        businessDate,
        addedMembershipIds: missingIds,
        removedMembershipIds,
        version: updated.version,
      },
    },
  });
  return { applied: true, addedCount: missingIds.length, ranked: !!rankedAt, rankingReady };
}

export async function hasManualDispatchOrder(
  transaction: Prisma.TransactionClient,
  storeId: string,
  boardId: string,
  activeHistory?: Prisma.AuditLogWhereInput,
) {
  let preserveManualOrder = false;
  const orderChanges = await transaction.auditLog.findMany({
    where: {
      storeId,
      entityType: "daily_board",
      entityId: boardId,
      AND: activeHistory ?? (await activeAuditWhere(transaction, storeId)),
      action: { in: ["board.rows_reordered", "board.rows_ranked"] },
    },
    select: { action: true, afterJson: true },
  });
  // Day locks serialize board versions; timestamps can share a millisecond.
  // Explicit regeneration resumes automatic order updates, while roster
  // synchronization alone must not undo a later manual move.
  let latestOrderVersion = 0;
  for (const change of orderChanges) {
    const version = (change.afterJson as { version?: number } | null)?.version;
    if (typeof version === "number" && version > latestOrderVersion) {
      latestOrderVersion = version;
      preserveManualOrder = change.action === "board.rows_reordered";
    }
  }
  return preserveManualOrder;
}
