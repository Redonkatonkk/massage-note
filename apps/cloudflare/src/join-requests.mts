import { normalizeDisplayName } from "../../api/src/stores/display-name.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  approveJoinRequestSchema,
  createJoinRequestSchema,
  rejectJoinRequestSchema,
} from "../../../packages/contracts/src/store.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, indexAuditEvent } from "./audit-d1.mts";
import { camelize, serializeMembership } from "./d1-values.mts";
import {
  type D1User,
  currentUser,
  epochFrom,
  epochPrecondition,
  epochStatement,
  verifiedIdentity,
} from "./identity-d1.mts";
import {
  guardMembershipStorePolicy,
  memberStorePolicy,
  membershipSnapshot,
  ownerTransferRequired,
  requireEmploymentType,
  rethrowDisplayNameConflict,
  type MembershipRow,
  type MembershipStorePolicy,
} from "./membership-d1.mts";
import { assertOneChanged, writeAsStoreMember } from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
  type StoreScope,
} from "./store-scope.mts";

type Row = Record<string, unknown>;
type JoinRequest = Row & {
  id: string;
  user_id: string;
  status: string;
  version: number;
  requested_display_name: string;
};
const activeStore = "status = 'ACTIVE' AND deleted_at IS NULL";
const membershipQuery = "SELECT * FROM store_memberships WHERE store_id = ? AND user_id = ?";
const pendingQuery =
  "SELECT * FROM store_join_requests WHERE store_id = ? AND user_id = ? AND status = 'PENDING'";
const requestQuery = "SELECT * FROM store_join_requests WHERE store_id = ? AND id = ?";
const unclaimedQuery = `SELECT * FROM store_memberships WHERE store_id = ? AND user_id IS NULL AND ${activeStore} AND display_name_normalized = ?`;

function condition(database: D1Database, expression: string, ...args: unknown[]) {
  return database
    .prepare(`INSERT INTO command_preconditions (kind, ok) VALUES ('version', ${expression})`)
    .bind(...args);
}

function joinRequestConflict(request: JoinRequest | undefined): never {
  if (!request) throw new ApiHttpError(404, "JOIN_REQUEST_NOT_FOUND", "没有找到该加入申请");
  throw new ApiHttpError(
    409,
    "JOIN_REQUEST_VERSION_CONFLICT",
    "该加入申请已被其他人处理，请刷新后重试",
    undefined,
    camelize(request),
  );
}

function isCurrentMember(member: MembershipRow | undefined) {
  return member?.status === "ACTIVE" && member.deleted_at === null;
}

function requireSameMember(
  database: D1Database,
  storeId: string,
  actorId: string,
  member: MembershipRow | undefined,
) {
  return member
    ? condition(
        database,
        "EXISTS (SELECT 1 FROM store_memberships WHERE store_id = ? AND user_id = ? AND id = ? AND version = ?)",
        storeId,
        actorId,
        member.id,
        member.version,
      )
    : condition(
        database,
        "NOT EXISTS (SELECT 1 FROM store_memberships WHERE store_id = ? AND user_id = ?)",
        storeId,
        actorId,
      );
}

function applicantAudit(
  context: ApiContext,
  actor: D1User,
  storeId: string,
  entity: string,
  id: string,
  name: string,
  now: string,
  member?: MembershipRow,
) {
  const { database } = context;
  const auditId = crypto.randomUUID();
  const membership = member
    ? {
        id: member.id,
        userId: null,
        role: member.role,
        displayName: member.display_name,
        status: member.status,
        version: member.version,
      }
    : null;
  const auditName = member ? "membership.account_claimed" : "membership.join_requested";
  const after = member
    ? { ...membership, userId: actor.id, version: member.version + 1 }
    : { requestedDisplayName: name };
  return [
    database
      .prepare(
        `INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type,
      entity_id, before_json, after_json, request_id, actor_snapshot_json, created_at) VALUES (?, ?, ?, ?, 'api', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        auditId,
        storeId,
        actor.id,
        member?.id ?? null,
        auditName,
        entity,
        id,
        membership && JSON.stringify(membership),
        JSON.stringify(after),
        context.requestId,
        member ? JSON.stringify({ id, displayName: member.display_name, role: member.role }) : null,
        now,
      ),
    ...indexAuditEvent(database, auditId, auditId),
  ];
}

export async function requestToJoin(context: ApiContext) {
  const identity = await verifiedIdentity(context);
  const storeId = validate(uuidSchema.safeParse(context.params.storeId));
  const { displayName } = validate(
    createJoinRequestSchema.safeParse(await readForm(context.request)),
  );
  const { database } = context;
  let originalMember = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    const actor = await currentUser(context, identity);
    const registeredName = actor.firstName?.trim() ? normalizeDisplayName(actor.firstName) : null;
    // The write epoch is read in the same batch as the domain reads; it is judged only where a write starts.
    const [stores, members, pending, unclaimed, epochRows] = await database.batch<Row>([
      database.prepare(memberStorePolicy).bind(storeId),
      database.prepare(membershipQuery).bind(storeId, actor.id),
      database.prepare(pendingQuery).bind(storeId, actor.id),
      database.prepare(unclaimedQuery).bind(storeId, registeredName),
      epochStatement(database),
    ]);
    if (!stores?.results.length)
      throw new ApiHttpError(404, "STORE_NOT_FOUND", "店铺不存在或已停用");
    const member = members?.results[0] as MembershipRow | undefined;
    if (attempt === 0) originalMember = Boolean(member);
    if (isCurrentMember(member)) {
      if (!originalMember && attempt > 0)
        return apiResponse({ autoMatched: true, membership: serializeMembership(member!) }, 201);
      throw new ApiHttpError(409, "ALREADY_STORE_MEMBER", "你已经是这家店的成员");
    }
    const candidate = member ? undefined : (unclaimed?.results[0] as MembershipRow | undefined);
    const previous = pending?.results[0];
    if (previous && !candidate)
      return apiResponse({ ...camelize(previous), autoMatched: false }, 201);
    const epoch = epochFrom(epochRows!);
    const now = new Date().toISOString();
    const id = candidate?.id ?? crypto.randomUUID();
    const common = [
      epochPrecondition(database, epoch),
      condition(database, "EXISTS (" + memberStorePolicy + ")", storeId),
      condition(
        database,
        `EXISTS (SELECT 1 FROM users WHERE id = ? AND firebase_uid = ? AND status = 'ACTIVE' AND first_name IS ?)`,
        actor.id,
        actor.firebaseUid,
        actor.firstName,
      ),
      requireSameMember(database, storeId, actor.id, member),
    ];
    const writes = candidate
      ? [
          database
            .prepare(
              `UPDATE store_memberships SET user_id = ?, version = version + 1, updated_at = ?
        WHERE store_id = ? AND id = ? AND user_id IS NULL AND ${activeStore} AND version = ? AND display_name_normalized = ?`,
            )
            .bind(actor.id, now, storeId, id, candidate.version, registeredName),
          assertOneChanged(database),
          database
            .prepare(
              `UPDATE store_join_requests SET status = 'APPROVED', reviewed_at = ?, review_note = '同名员工账号已自动匹配',
        version = version + 1, updated_at = ? WHERE store_id = ? AND user_id = ? AND status = 'PENDING'`,
            )
            .bind(now, now, storeId, actor.id),
          ...applicantAudit(
            context,
            actor,
            storeId,
            "store_membership",
            id,
            displayName,
            now,
            candidate,
          ),
          database
            .prepare("SELECT * FROM store_memberships WHERE store_id = ? AND id = ?")
            .bind(storeId, id),
        ]
      : [
          ...(member
            ? []
            : [
                condition(database, "NOT EXISTS (" + unclaimedQuery + ")", storeId, registeredName),
              ]),
          database
            .prepare(
              `INSERT INTO store_join_requests (id, store_id, user_id, requested_display_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (store_id, user_id) WHERE status = 'PENDING' DO NOTHING`,
            )
            .bind(id, storeId, actor.id, displayName, now, now),
          assertOneChanged(database),
          ...applicantAudit(context, actor, storeId, "store_join_request", id, displayName, now),
          database.prepare(requestQuery).bind(storeId, id),
        ];
    try {
      const result = (await database.batch<Row>([...common, ...writes])).at(-1)!.results[0]!;
      return apiResponse(
        candidate
          ? { autoMatched: true, membership: serializeMembership(result) }
          : { ...camelize(result), autoMatched: false },
        201,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("MASSAGE_NOTE_WRITE_FENCED"))
        throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
      if (!message.includes("MASSAGE_NOTE_VERSION_CHANGED")) throw error;
    }
  }
  throw new ApiHttpError(
    409,
    "JOIN_REQUEST_VERSION_CONFLICT",
    "该加入申请已被其他人处理，请刷新后重试",
  );
}

/**
 * The request, the store policy and the applicant's membership in one batch. With `withEpoch` the write epoch joins the
 * batch; `epoch()` raises 503 UPDATE_FENCED only when called, after the status and version checks, as before.
 */
async function readReview(context: ApiContext, scope: StoreScope, id: string, withEpoch = false) {
  const { database } = context;
  const [permission, requests, stores, members, epochRows] = await database.batch<Row>([
    confirmStoreScope(database, scope),
    database.prepare(requestQuery).bind(scope.storeId, id),
    database.prepare(memberStorePolicy).bind(scope.storeId),
    database
      .prepare(
        `SELECT m.* FROM store_memberships m JOIN store_join_requests r ON r.store_id = m.store_id AND r.user_id = m.user_id
      WHERE r.store_id = ? AND r.id = ?`,
      )
      .bind(scope.storeId, id),
    ...(withEpoch ? [epochStatement(database)] : []),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const request = requests?.results[0] as JoinRequest | undefined;
  if (!request) joinRequestConflict(undefined);
  return {
    request,
    store: stores!.results[0] as MembershipStorePolicy,
    member: members?.results[0] as MembershipRow | undefined,
    epoch: () => epochFrom(epochRows!),
  };
}

export const approveJoinRequest = (context: ApiContext) => reviewJoinRequest(context, true);
export const rejectJoinRequest = (context: ApiContext) => reviewJoinRequest(context, false);

async function reviewJoinRequest(context: ApiContext, approve: boolean) {
  const body = await readForm(context.request);
  const input = approve ? validate(approveJoinRequestSchema.safeParse(body)) : null;
  const rejection = approve ? null : validate(rejectJoinRequestSchema.safeParse(body));
  const version = input?.version ?? rejection!.version;
  const id = validate(uuidSchema.safeParse(context.params.joinRequestId));
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const { database } = context;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { request, store, member, epoch: readEpoch } = await readReview(context, scope, id, true);
    if (request.status !== "PENDING" || request.version !== version) joinRequestConflict(request);
    const now = new Date().toISOString();
    const epoch = readEpoch();
    const status = input ? "APPROVED" : "REJECTED";
    const note = rejection?.reviewNote ?? null;
    const change = [
      database
        .prepare(
          `UPDATE store_join_requests SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?,
        version = version + 1, updated_at = ? WHERE store_id = ? AND id = ? AND status = 'PENDING' AND version = ?`,
        )
        .bind(status, scope.id, now, note, now, scope.storeId, id, version),
      assertOneChanged(database),
    ];
    if (!input) {
      const audit = auditMutation(context, scope, {
        action: "membership.join_rejected",
        entityType: "store_join_request",
        entityId: id,
        businessDate: null,
        now,
        before: null,
        after: { status, reviewNote: note, version: version + 1 },
      });
      const result = await writeAsStoreMember<Row>(database, scope, epoch, [
        ...change,
        ...audit.statements,
        database.prepare(requestQuery).bind(scope.storeId, id),
      ]);
      if (result) return apiResponse(camelize(result.at(-1)!.results[0]!), 201);
      continue;
    }
    if (member?.role === "OWNER") ownerTransferRequired();
    const employment = input.employmentType ?? member?.employment_type ?? null;
    requireEmploymentType(context, store, {
      active: true,
      provider: input.isServiceProvider,
      employmentType: employment,
    });
    const memberId = member?.id ?? crypto.randomUUID();
    const displayName = request.requested_display_name;
    const normalizedName = normalizeDisplayName(displayName);
    const next = {
      ...member,
      id: memberId,
      user_id: request.user_id,
      display_name: displayName,
      role: input.role,
      status: "ACTIVE",
      version: (member?.version ?? 0) + 1,
      deleted_at: null,
      is_service_provider: Number(input.isServiceProvider),
      employment_type: employment,
      default_commission_bps: member?.default_commission_bps ?? null,
      closing_delivery_phone_e164: member?.closing_delivery_phone_e164 ?? null,
      closing_image_locale: member?.closing_image_locale ?? null,
    };
    const audit = auditMutation(context, scope, {
      action: member ? "membership.join_approved_and_restored" : "membership.join_approved",
      entityType: "store_membership",
      entityId: memberId,
      businessDate: null,
      now,
      before: member ? membershipSnapshot(member) : null,
      after: membershipSnapshot(next),
    });
    try {
      const result = await writeAsStoreMember<Row>(database, scope, epoch, [
        guardMembershipStorePolicy(database, store),
        requireSameMember(database, scope.storeId, request.user_id, member),
        ...change,
        member
          ? database
              .prepare(
                `UPDATE store_memberships SET role = ?, display_name = ?, display_name_normalized = ?, is_service_provider = ?,
            employment_type = ?, status = 'ACTIVE', joined_at = ?, left_at = NULL, deleted_at = NULL, deleted_by = NULL, delete_reason = NULL,
            version = version + 1, updated_at = ? WHERE store_id = ? AND id = ? AND version = ? AND role <> 'OWNER'`,
              )
              .bind(
                input.role,
                displayName,
                normalizedName,
                Number(input.isServiceProvider),
                employment,
                now,
                now,
                scope.storeId,
                memberId,
                member.version,
              )
          : database
              .prepare(
                `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, is_service_provider,
            employment_type, joined_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .bind(
                memberId,
                scope.storeId,
                request.user_id,
                input.role,
                displayName,
                normalizedName,
                Number(input.isServiceProvider),
                employment,
                now,
                now,
                now,
              ),
        assertOneChanged(database),
        ...audit.statements,
        database.prepare(requestQuery).bind(scope.storeId, id),
        database
          .prepare("SELECT * FROM store_memberships WHERE store_id = ? AND id = ?")
          .bind(scope.storeId, memberId),
      ]);
      if (result)
        return apiResponse(
          {
            joinRequest: camelize(result.at(-2)!.results[0]!),
            membership: serializeMembership(result.at(-1)!.results[0]!),
          },
          201,
        );
    } catch (error) {
      rethrowDisplayNameConflict(error);
    }
  }
  joinRequestConflict((await readReview(context, scope, id)).request);
}
