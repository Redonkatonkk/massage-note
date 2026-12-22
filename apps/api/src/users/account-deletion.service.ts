import { ConflictException, Injectable, Logger } from "@nestjs/common";
import type { User } from "@massage-note/database";
import { FirebaseAdminService } from "../auth/firebase-admin.service.js";
import { PrismaService } from "../database/prisma.service.js";
import { membershipSnapshot } from "../stores/memberships.service.js";

export const accountDeletedReason = "ACCOUNT_DELETED";

function accountChanged(): never {
  throw new ConflictException({
    code: "ACCOUNT_CHANGED",
    messageZh: "账号资料已被修改，请刷新后重试",
  });
}

/**
 * `DELETE /me`, as the Worker's `deleteAccount` does it: removes the login identity and personal data while every store
 * keeps its history. One transaction deactivates each active membership (one `membership.deactivated` audit per store),
 * unlinks every membership from the account, deletes the account's AI previews, data import previews and pending join
 * requests, and turns the `users` row into a tombstone that frees the phone number and Firebase uid. AI conversations and
 * their query logs stay, as on D1 where `ai_query_logs` is immutable. The Firebase account is revoked and deleted after
 * the commit; a failure there is only logged.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly firebase: FirebaseAdminService,
  ) {}

  async deleteAccount(user: User, requestId: string): Promise<{ deleted: true }> {
    // Realtime: each audit adds its store.changed outbox event (audit_log_domain_event), which wakes open pages.
    await this.prisma.$transaction(async (transaction) => {
      const stores = await transaction.store.findMany({
        where: {
          status: "ACTIVE",
          deletedAt: null,
          memberships: { some: { userId: user.id, role: "OWNER", status: "ACTIVE" } },
        },
        select: { id: true, name: true, version: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      });
      if (stores.length) {
        throw new ConflictException({
          code: "ACCOUNT_OWNS_STORE",
          messageZh: "你还是店主，请先转移店主或删除店铺",
          latestResource: { stores },
        });
      }
      const now = new Date();
      const memberships = await transaction.storeMembership.findMany({
        where: { userId: user.id, status: "ACTIVE" },
        orderBy: [{ storeId: "asc" }, { id: "asc" }],
      });
      for (const member of memberships) {
        const changed = await transaction.storeMembership.updateMany({
          where: { id: member.id, userId: user.id, status: "ACTIVE", version: member.version },
          data: {
            status: "INACTIVE",
            leftAt: now,
            deletedBy: user.id,
            deleteReason: accountDeletedReason,
            userId: null,
            closingDeliveryEnabled: false,
            closingDeliveryPhoneE164: null,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) accountChanged();
        const updated = await transaction.storeMembership.findUniqueOrThrow({
          where: { id: member.id },
        });
        await transaction.auditLog.create({
          data: {
            storeId: member.storeId,
            actorUserId: user.id,
            actorMembershipId: member.id,
            source: "api",
            action: "membership.deactivated",
            entityType: "store_membership",
            entityId: member.id,
            beforeJson: membershipSnapshot(member),
            afterJson: membershipSnapshot(updated),
            reason: accountDeletedReason,
            requestId,
          },
        });
      }
      await transaction.storeMembership.updateMany({
        where: { userId: user.id },
        data: {
          userId: null,
          closingDeliveryEnabled: false,
          closingDeliveryPhoneE164: null,
          version: { increment: 1 },
        },
      });
      await transaction.aiChangePreview.deleteMany({ where: { userId: user.id } });
      await transaction.storeDataImportPreview.deleteMany({ where: { userId: user.id } });
      await transaction.storeJoinRequest.deleteMany({
        where: { userId: user.id, status: "PENDING" },
      });
      const tombstone = `deleted:${user.id}`;
      const removed = await transaction.user.updateMany({
        where: { id: user.id, firebaseUid: user.firebaseUid, status: "ACTIVE" },
        data: {
          firebaseUid: tombstone,
          phoneE164: tombstone,
          firstName: null,
          lastName: null,
          passwordHash: null,
          status: "DISABLED",
        },
      });
      if (removed.count !== 1) accountChanged();
    });
    try {
      await this.firebase.deleteUser(user.firebaseUid);
    } catch (error) {
      // Never the phone number or uid: the request ID finds the request, and the database no longer holds the account.
      this.logger.warn(
        `Firebase account deletion failed after DELETE /me, request ${requestId}: ${error instanceof Error ? error.name : "unknown"}`,
      );
    }
    return { deleted: true };
  }
}
