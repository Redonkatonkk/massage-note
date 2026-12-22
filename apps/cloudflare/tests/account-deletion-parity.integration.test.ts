import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { PrismaService } from "../../api/src/database/prisma.service.js";
import { AccountDeletionService } from "../../api/src/users/account-deletion.service.js";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

// DELETE /me on NestJS/PostgreSQL and the Worker/D1 from the same fixture: an owner who is refused and an employee with
// active memberships in two stores, a former one in a third, personal data and an AI conversation.
const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const storeA = randomUUID(),
  storeB = randomUUID(),
  storeC = randomUUID();
const owner = randomUUID(),
  employee = randomUUID();
const ownerA = randomUUID(),
  ownerB = randomUUID(),
  employeeA = randomUUID(),
  employeeB = randomUUID(),
  formerC = randomUUID();
const conversation = randomUUID();
const ownerUid = `parity-${owner}`,
  employeeUid = `parity-${employee}`;
const ownerPhone = `+1557${randomInt(1000000, 9999999)}`,
  employeePhone = `+1558${randomInt(1000000, 9999999)}`;
const codes = [0, 1, 2].map(() => String(randomInt(100000, 999999)));
const stamp = new Date(Date.now() - 86_400_000);
const stores = [
  [storeA, "Parity deletion A"],
  [storeB, "Parity deletion B"],
  [storeC, "Parity deletion C"],
] as const;
const memberships = [
  {
    id: ownerA,
    storeId: storeA,
    userId: owner,
    role: "OWNER",
    displayName: "Owner",
    status: "ACTIVE",
  },
  {
    id: ownerB,
    storeId: storeB,
    userId: owner,
    role: "OWNER",
    displayName: "Owner",
    status: "ACTIVE",
  },
  {
    id: employeeA,
    storeId: storeA,
    userId: employee,
    role: "EMPLOYEE",
    displayName: "Amy",
    status: "ACTIVE",
    closingDeliveryEnabled: true,
    closingDeliveryPhoneE164: "+12025550199",
  },
  {
    id: employeeB,
    storeId: storeB,
    userId: employee,
    role: "MANAGER",
    displayName: "Amy",
    status: "ACTIVE",
  },
  {
    id: formerC,
    storeId: storeC,
    userId: employee,
    role: "EMPLOYEE",
    displayName: "Amy",
    status: "INACTIVE",
  },
] as const;

describe.skipIf(!enabled)("PostgreSQL and D1 account deletion parity", () => {
  afterAll(async () => {
    const storeIds = stores.map(([id]) => id);
    await prisma.aiQueryLog.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.aiConversation.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.aiChangePreview.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.storeDataImportPreview.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.storeJoinRequest.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.auditLog.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.domainOutbox.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.store.updateMany({
      where: { id: { in: storeIds } },
      data: { ownerMembershipId: null },
    });
    await prisma.storeMembership.deleteMany({ where: { storeId: { in: storeIds } } });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, employee] } } });
    await prisma.$disconnect();
  });

  it("refuses an owner and deletes an employee with the same results", async () => {
    // PostgreSQL fixture.
    await prisma.user.createMany({
      data: [
        {
          id: owner,
          firebaseUid: ownerUid,
          phoneE164: ownerPhone,
          firstName: "Owner",
          lastName: "Fixture",
          passwordHash: "scrypt$fixture",
        },
        {
          id: employee,
          firebaseUid: employeeUid,
          phoneE164: employeePhone,
          firstName: "Amy",
          lastName: "Fixture",
          passwordHash: "scrypt$fixture",
        },
      ],
    });
    await prisma.store.createMany({
      data: stores.map(([id, name], index) => ({
        id,
        storeCode: codes[index]!,
        name,
        timezone: "UTC",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 6000,
        status: "ACTIVE" as const,
      })),
    });
    await prisma.storeMembership.createMany({
      data: memberships.map((member) => ({
        ...member,
        displayNameNormalized: member.displayName.toLowerCase(),
      })),
    });
    const expiresAt = new Date(Date.now() + 600_000);
    await prisma.aiChangePreview.create({
      data: {
        storeId: storeA,
        userId: employee,
        operation: "CREATE_WORK_RECORD",
        canonicalPayloadJson: {},
        baseVersionsJson: {},
        warningsJson: [],
        expiresAt,
      },
    });
    await prisma.storeDataImportPreview.create({
      data: {
        storeId: storeA,
        userId: employee,
        checksum: "checksum",
        targetFingerprint: "fingerprint",
        expiresAt,
      },
    });
    await prisma.storeJoinRequest.createMany({
      data: [
        { storeId: storeC, userId: employee, requestedDisplayName: "Amy", status: "PENDING" },
        { storeId: storeC, userId: employee, requestedDisplayName: "Amy", status: "REJECTED" },
      ],
    });
    await prisma.aiConversation.create({
      data: { id: conversation, storeId: storeA, userId: employee, assistantType: "STORE" },
    });
    await prisma.aiQueryLog.create({
      data: {
        conversationId: conversation,
        storeId: storeA,
        userId: employee,
        modelProvider: "openai",
        modelName: "test",
        inputText: "How much today",
        outcome: "ANSWERED",
        latencyMs: 0,
      },
    });

    // D1 fixture with the same rows.
    type Environment = Parameters<typeof worker.fetch>[1];
    const configPath = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
    const platform = await getPlatformProxy<Pick<Environment, "DB">>({
      configPath,
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    try {
      const { DB: db } = platform.env;
      await applyD1Migrations(db);
      const iso = stamp.toISOString();
      await db.batch([
        db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
        db
          .prepare(
            `INSERT INTO users (id, firebase_uid, phone_e164, first_name, last_name, password_hash, updated_at)
          VALUES (?, ?, ?, 'Owner', 'Fixture', 'scrypt$fixture', ?), (?, ?, ?, 'Amy', 'Fixture', 'scrypt$fixture', ?)`,
          )
          .bind(owner, ownerUid, ownerPhone, iso, employee, employeeUid, employeePhone, iso),
        ...stores.map(([id, name], index) =>
          db
            .prepare(
              `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local,
          global_commission_bps, status, updated_at) VALUES (?, ?, ?, 'UTC', '22:00', 6000, 'ACTIVE', ?)`,
            )
            .bind(id, codes[index], name, iso),
        ),
        ...memberships.map((member) =>
          db
            .prepare(
              `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized,
          status, closing_delivery_enabled, closing_delivery_phone_e164, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              member.id,
              member.storeId,
              member.userId,
              member.role,
              member.displayName,
              member.displayName.toLowerCase(),
              member.status,
              "closingDeliveryEnabled" in member ? 1 : 0,
              "closingDeliveryPhoneE164" in member ? member.closingDeliveryPhoneE164 : null,
              iso,
            ),
        ),
        db
          .prepare(
            `INSERT INTO ai_change_previews (id, store_id, user_id, operation, canonical_payload_json, base_versions_json, warnings_json,
          expires_at) VALUES (?, ?, ?, 'CREATE_WORK_RECORD', '{}', '{}', '[]', ?)`,
          )
          .bind(randomUUID(), storeA, employee, expiresAt.toISOString()),
        db
          .prepare(
            `INSERT INTO store_data_import_previews (id, store_id, user_id, checksum, target_fingerprint, expires_at)
          VALUES (?, ?, ?, 'checksum', 'fingerprint', ?)`,
          )
          .bind(randomUUID(), storeA, employee, expiresAt.toISOString()),
        db
          .prepare(
            `INSERT INTO store_join_requests (id, store_id, user_id, requested_display_name, status, updated_at)
          VALUES (?, ?, ?, 'Amy', 'PENDING', ?), (?, ?, ?, 'Amy', 'REJECTED', ?)`,
          )
          .bind(randomUUID(), storeC, employee, iso, randomUUID(), storeC, employee, iso),
        db
          .prepare(
            "INSERT INTO ai_conversations (id, store_id, user_id, assistant_type) VALUES (?, ?, ?, 'STORE')",
          )
          .bind(conversation, storeA, employee),
        db
          .prepare(
            `INSERT INTO ai_query_logs (id, conversation_id, store_id, user_id, input_text, outcome, model_provider, model_name, latency_ms)
          VALUES (?, ?, ?, ?, 'How much today', 'ANSWERED', 'openai', 'test', 0)`,
          )
          .bind(randomUUID(), conversation, storeA, employee),
      ]);
      const deletedUids: string[] = [];
      const env = {
        DB: db,
        RATE_LIMIT: {
          getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
        },
        AUTH_PROCESSOR: {
          getByName: () => ({
            fetch: async (url: string, init: { body: string }) => {
              const { value } = JSON.parse(init.body) as { value: string };
              if (url.endsWith("/delete-user")) {
                deletedUids.push(value);
                return Response.json({ deleted: true, revoked: true });
              }
              return Response.json({ uid: value });
            },
          }),
        },
      } as unknown as Environment;
      const removeOnWorker = (uid: string) =>
        worker.fetch(
          new Request("https://fixture.test/api/v1/me", {
            method: "DELETE",
            headers: {
              "X-Massage-Note-Client": "ios/1.0.0",
              Authorization: `Bearer ${uid}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ confirmation: "DELETE" }),
          }),
          env,
        );
      const firebase = { deleteUser: vi.fn().mockResolvedValue(undefined) };
      const nas = new AccountDeletionService(prisma, firebase as never);

      // The owner is refused on both with the same stores, and nothing changes.
      const ownerUser = await prisma.user.findUniqueOrThrow({ where: { id: owner } });
      const refused = await nas
        .deleteAccount(ownerUser, "parity-owner")
        .catch((error: { status: number; response: object }) => error);
      const workerRefused = await removeOnWorker(ownerUid);
      expect(workerRefused.status).toBe(409);
      expect(refused).toMatchObject({ status: 409 });
      const { requestId: _requestId, ...workerBody } = (await workerRefused.json()) as Record<
        string,
        unknown
      >;
      expect(workerBody).toEqual({ ...(refused as { response: object }).response });
      expect(workerBody).toMatchObject({
        code: "ACCOUNT_OWNS_STORE",
        latestResource: {
          stores: [
            { id: storeA, name: "Parity deletion A", version: 1 },
            { id: storeB, name: "Parity deletion B", version: 1 },
          ],
        },
      });
      expect(
        await prisma.storeMembership.count({ where: { userId: owner, status: "ACTIVE" } }),
      ).toBe(2);

      // The employee is deleted on both.
      const employeeUser = await prisma.user.findUniqueOrThrow({ where: { id: employee } });
      expect(await nas.deleteAccount(employeeUser, "parity-employee")).toEqual({ deleted: true });
      expect(firebase.deleteUser).toHaveBeenCalledWith(employeeUid);
      const deleted = await removeOnWorker(employeeUid);
      expect(deleted.status).toBe(200);
      expect(await deleted.json()).toEqual({ deleted: true });
      expect(deletedUids).toEqual([employeeUid]);

      const pgMembers = await prisma.storeMembership.findMany({
        where: { id: { in: [employeeA, employeeB, formerC] } },
        orderBy: { id: "asc" },
      });
      const d1Members = (
        await db
          .prepare(`SELECT * FROM store_memberships WHERE id IN (?, ?, ?) ORDER BY id`)
          .bind(employeeA, employeeB, formerC)
          .all<Record<string, unknown>>()
      ).results;
      const membershipState = (row: Record<string, unknown>) => ({
        id: row.id,
        userId: row.userId ?? row.user_id ?? null,
        status: row.status,
        version: row.version,
        deletedBy: row.deletedBy ?? row.deleted_by ?? null,
        deleteReason: row.deleteReason ?? row.delete_reason ?? null,
        left: Boolean(row.leftAt ?? row.left_at),
        closingDeliveryEnabled: Boolean(row.closingDeliveryEnabled ?? row.closing_delivery_enabled),
        closingDeliveryPhoneE164:
          row.closingDeliveryPhoneE164 ?? row.closing_delivery_phone_e164 ?? null,
      });
      expect(d1Members.map(membershipState)).toEqual(
        pgMembers.map((row) => membershipState(row as unknown as Record<string, unknown>)),
      );
      expect(
        pgMembers.map((row) => membershipState(row as unknown as Record<string, unknown>)),
      ).toEqual(
        [employeeA, employeeB, formerC].sort().map((id) => ({
          id,
          userId: null,
          status: "INACTIVE",
          version: 2,
          closingDeliveryEnabled: false,
          closingDeliveryPhoneE164: null,
          ...(id === formerC
            ? { deletedBy: null, deleteReason: null, left: false }
            : { deletedBy: employee, deleteReason: "ACCOUNT_DELETED", left: true }),
        })),
      );

      const pgUser = await prisma.user.findUniqueOrThrow({ where: { id: employee } });
      const d1User = await db
        .prepare("SELECT * FROM users WHERE id = ?")
        .bind(employee)
        .first<Record<string, unknown>>();
      const tombstone = {
        firebaseUid: `deleted:${employee}`,
        phoneE164: `deleted:${employee}`,
        firstName: null,
        lastName: null,
        passwordHash: null,
        status: "DISABLED",
      };
      expect({
        firebaseUid: pgUser.firebaseUid,
        phoneE164: pgUser.phoneE164,
        firstName: pgUser.firstName,
        lastName: pgUser.lastName,
        passwordHash: pgUser.passwordHash,
        status: pgUser.status,
      }).toEqual(tombstone);
      expect({
        firebaseUid: d1User!.firebase_uid,
        phoneE164: d1User!.phone_e164,
        firstName: d1User!.first_name,
        lastName: d1User!.last_name,
        passwordHash: d1User!.password_hash,
        status: d1User!.status,
      }).toEqual(tombstone);

      const pgCounts = {
        previews: await prisma.aiChangePreview.count({ where: { userId: employee } }),
        imports: await prisma.storeDataImportPreview.count({ where: { userId: employee } }),
        pending: await prisma.storeJoinRequest.count({
          where: { userId: employee, status: "PENDING" },
        }),
        requests: await prisma.storeJoinRequest.count({ where: { userId: employee } }),
        conversations: await prisma.aiConversation.count({ where: { userId: employee } }),
        logs: await prisma.aiQueryLog.count({ where: { userId: employee } }),
      };
      const d1Counts = await db
        .prepare(
          `SELECT
        (SELECT COUNT(*) FROM ai_change_previews WHERE user_id = ?1) AS previews,
        (SELECT COUNT(*) FROM store_data_import_previews WHERE user_id = ?1) AS imports,
        (SELECT COUNT(*) FROM store_join_requests WHERE user_id = ?1 AND status = 'PENDING') AS pending,
        (SELECT COUNT(*) FROM store_join_requests WHERE user_id = ?1) AS requests,
        (SELECT COUNT(*) FROM ai_conversations WHERE user_id = ?1) AS conversations,
        (SELECT COUNT(*) FROM ai_query_logs WHERE user_id = ?1) AS logs`,
        )
        .bind(employee)
        .first();
      expect(d1Counts).toEqual(pgCounts);
      expect(pgCounts).toEqual({
        previews: 0,
        imports: 0,
        pending: 0,
        requests: 1,
        conversations: 1,
        logs: 1,
      });

      const pgAudits = await prisma.auditLog.findMany({
        where: { storeId: { in: [storeA, storeB, storeC] } },
        orderBy: { storeId: "asc" },
      });
      const d1Audits = (
        await db
          .prepare(`SELECT * FROM audit_logs WHERE store_id IN (?, ?, ?) ORDER BY store_id`)
          .bind(storeA, storeB, storeC)
          .all<Record<string, unknown>>()
      ).results;
      const auditState = (row: Record<string, unknown>) => {
        const json = (value: unknown) =>
          typeof value === "string" ? (JSON.parse(value) as object) : value;
        return {
          storeId: row.storeId ?? row.store_id,
          actorUserId: row.actorUserId ?? row.actor_user_id,
          actorMembershipId: row.actorMembershipId ?? row.actor_membership_id,
          action: row.action,
          entityId: row.entityId ?? row.entity_id,
          reason: row.reason,
          before: json(row.beforeJson ?? row.before_json),
          after: json(row.afterJson ?? row.after_json),
        };
      };
      expect(d1Audits.map(auditState)).toEqual(
        pgAudits.map((row) => auditState(row as unknown as Record<string, unknown>)),
      );
      expect(pgAudits.map((row) => [row.storeId, row.action, row.reason])).toEqual(
        [storeA, storeB]
          .sort()
          .map((storeId) => [storeId, "membership.deactivated", "ACCOUNT_DELETED"]),
      );
    } finally {
      await platform.dispose();
    }
  }, 60_000);
});
