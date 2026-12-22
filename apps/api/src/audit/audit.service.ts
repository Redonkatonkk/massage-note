import { dateAtUtc } from "../common/utc-date.js";
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { User } from "@massage-note/database";
import type { AuditLogQuery } from "@massage-note/contracts";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";

const unavailableReason = "操作历史已停止撤销，请在对应业务页面修正";

function previousUndoKey(row: { id: string; undoTransaction: { transactionId: string } | null }) {
  return row.undoTransaction?.transactionId ?? `legacy:${row.id}`;
}

@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
  ) {}

  async undo(actor: User, storeId: string, auditLogId: string) {
    await this.access.requireCapability(actor.id, storeId, "AUDIT_READ_STORE");
    const audit = await this.prisma.auditLog.findFirst({
      where: { id: auditLogId, storeId },
      include: { undoTransaction: true },
    });
    if (!audit)
      throw new NotFoundException({ code: "AUDIT_NOT_FOUND", messageZh: "找不到这条操作记录" });
    const completed = await this.prisma.auditUndo.findUnique({
      where: { storeId_transactionId: { storeId, transactionId: previousUndoKey(audit) } },
    });
    if (completed) return { undone: true, undoAuditLogId: completed.undoAuditLogId };
    throw new ConflictException({ code: "AUDIT_UNDO_UNAVAILABLE", messageZh: unavailableReason });
  }

  async list(actor: User, storeId: string, query: AuditLogQuery) {
    await this.access.requireCapability(actor.id, storeId, "AUDIT_READ_STORE");
    const dateFrom = query.dateFrom ? dateAtUtc(query.dateFrom) : undefined;
    const dateTo = query.dateTo ? dateAtUtc(query.dateTo) : undefined;
    const rows = await this.prisma.auditLog.findMany({
      where: {
        storeId,
        ...(query.dateFrom || query.dateTo
          ? {
              businessDate: {
                ...(dateFrom ? { gte: dateFrom } : {}),
                ...(dateTo ? { lte: dateTo } : {}),
              },
            }
          : {}),
        ...(query.action ? { action: query.action } : {}),
        ...(query.entityType ? { entityType: query.entityType } : {}),
        ...(query.actorMembershipId ? { actorMembershipId: query.actorMembershipId } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { undoTransaction: true },
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const actorIds = [
      ...new Set(page.flatMap((row) => (row.actorMembershipId ? [row.actorMembershipId] : []))),
    ];
    const memberships = actorIds.length
      ? await this.prisma.storeMembership.findMany({
          where: { storeId, id: { in: actorIds } },
          select: { id: true, displayName: true, role: true },
        })
      : [];
    const actorById = new Map(memberships.map((membership) => [membership.id, membership]));
    const transactionIds = [...new Set(page.map(previousUndoKey))];
    const undos = transactionIds.length
      ? await this.prisma.auditUndo.findMany({
          where: { storeId, transactionId: { in: transactionIds } },
          select: { transactionId: true },
        })
      : [];
    const undone = new Set(undos.map((row) => row.transactionId));
    const items = page.map((row) => {
      const { undoTransaction: _undoTransaction, ...entry } = row;
      const wasUndone = undone.has(previousUndoKey(row));
      return {
        ...entry,
        undo: { available: false, undone: wasUndone, reason: wasUndone ? null : unavailableReason },
        actor:
          row.actorSnapshotJson &&
          typeof row.actorSnapshotJson === "object" &&
          !Array.isArray(row.actorSnapshotJson) &&
          typeof row.actorSnapshotJson.displayName === "string"
            ? row.actorSnapshotJson
            : row.actorMembershipId
              ? (actorById.get(row.actorMembershipId) ?? null)
              : null,
      };
    });
    return { items, nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
  }
}
