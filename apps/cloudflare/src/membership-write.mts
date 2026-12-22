import { normalizeDisplayName } from "../../api/src/stores/display-name.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  createEmployeeSchema,
  deactivateMembershipSchema,
  restoreMembershipSchema,
  updateMembershipSchema,
} from "../../../packages/contracts/src/store.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import { serializeMembership } from "./d1-values.mts";
import { epochFrom, epochStatement } from "./identity-d1.mts";
import {
  guardMembershipStorePolicy,
  isActiveMember,
  memberById,
  memberStorePolicy,
  membershipNotFound,
  membershipSnapshot,
  ownerTransferRequired,
  requireEmploymentType,
  rethrowDisplayNameConflict,
  updateMembershipFields,
  type MembershipRow,
  type MembershipStorePolicy,
} from "./membership-d1.mts";
import { writeAsStoreMember } from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
  type StoreScope,
} from "./store-scope.mts";

function membershipConflict(member: MembershipRow): never {
  throw new ApiHttpError(
    409,
    "MEMBERSHIP_VERSION_CONFLICT",
    "成员资料已被其他人修改，请刷新后重试",
    undefined,
    serializeMembership(member),
  );
}

/**
 * The member, the store policy and the member's phone in one batch. With `withEpoch` the write epoch is read in the same
 * batch (one transaction, no later than the domain reads it protects); `epoch()` raises 503 UPDATE_FENCED only when the
 * caller asks for it, at the point the separate `writeEpoch` read used to throw.
 */
async function readMembershipState(
  context: ApiContext,
  scope: StoreScope,
  id: string,
  withEpoch = false,
) {
  const { database } = context;
  const [permission, members, policies, phone, epochRows] = await database.batch<
    Record<string, unknown>
  >([
    confirmStoreScope(database, scope),
    database.prepare(memberById).bind(scope.storeId, id),
    database.prepare(memberStorePolicy).bind(scope.storeId),
    database
      .prepare(
        `SELECT u.phone_e164 FROM store_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.store_id = ? AND m.id = ?`,
      )
      .bind(scope.storeId, id),
    ...(withEpoch ? [epochStatement(database)] : []),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const member = members?.results[0] as MembershipRow | undefined;
  if (!member) membershipNotFound();
  return {
    member,
    policy: policies!.results[0] as MembershipStorePolicy,
    phone: phone?.results[0]?.phone_e164,
    epoch: () => epochFrom(epochRows!),
  };
}

// Like NAS, read the body first, then parse the store ID, member ID and body before the service checks capability.
export async function createEmployee(context: ApiContext) {
  const body = await readForm(context.request);
  validate(uuidSchema.safeParse(context.params.storeId));
  const input = validate(createEmployeeSchema.safeParse(body));
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const { database } = context;
  const id = crypto.randomUUID();
  const name = normalizeDisplayName(input.name);
  const now = new Date().toISOString();
  const candidate = {
    id,
    user_id: null,
    role: "EMPLOYEE",
    display_name: input.name,
    is_service_provider: 1,
    status: "ACTIVE",
    version: 1,
    employment_type: input.employmentType ?? null,
    default_commission_bps: null,
    daily_settlement_enabled: Number(input.dailySettlementEnabled ?? false),
    closing_delivery_enabled: 0,
    closing_delivery_phone_e164: null,
    closing_image_locale: null,
  };
  const audit = auditMutation(context, scope, {
    action: "membership.created_unclaimed",
    entityType: "store_membership",
    entityId: id,
    businessDate: null,
    now,
    before: null,
    after: membershipSnapshot(candidate),
  });
  // The write epoch is read once, together with the first store policy read; the retry re-reads only the policy.
  let epoch: number | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const policyRead = database.prepare(memberStorePolicy).bind(scope.storeId);
    let store: MembershipStorePolicy | undefined;
    if (epoch === undefined) {
      const [epochRows, policies] = await database.batch<Record<string, unknown>>([
        epochStatement(database),
        policyRead,
      ]);
      epoch = epochFrom(epochRows!);
      store = policies!.results[0] as MembershipStorePolicy | undefined;
    } else {
      store = (await policyRead.first<MembershipStorePolicy>()) ?? undefined;
    }
    if (!store) activeMembershipRequired();
    requireEmploymentType(context, store, {
      active: true,
      provider: true,
      employmentType: candidate.employment_type,
    });
    try {
      const result = await writeAsStoreMember<Record<string, unknown>>(database, scope, epoch, [
        guardMembershipStorePolicy(database, store),
        database
          .prepare(
            `INSERT INTO store_memberships (id, store_id, role, display_name, display_name_normalized,
          employment_type, daily_settlement_enabled, joined_at, created_at, updated_at) VALUES (?, ?, 'EMPLOYEE', ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            scope.storeId,
            input.name,
            name,
            candidate.employment_type,
            candidate.daily_settlement_enabled,
            now,
            now,
            now,
          ),
        ...audit.statements,
        database.prepare(memberById).bind(scope.storeId, id),
      ]);
      if (result) return apiResponse(serializeMembership(result.at(-1)!.results[0]!), 201);
    } catch (error) {
      rethrowDisplayNameConflict(error);
    }
  }
  throw new ApiHttpError(409, "STORE_VERSION_CONFLICT", "店铺设置已被其他人修改，请刷新后重试");
}

type MembershipChange = {
  changes: Partial<MembershipRow>;
  reason?: string;
  guard?: D1PreparedStatement[];
};

function membershipParams(context: ApiContext) {
  validate(uuidSchema.safeParse(context.params.storeId));
  return validate(uuidSchema.safeParse(context.params.membershipId));
}

async function changeMembership(
  context: ApiContext,
  id: string,
  action: string,
  version: number,
  status: number,
  prepare: (
    state: Awaited<ReturnType<typeof readMembershipState>>,
    now: string,
    scope: StoreScope,
  ) => MembershipChange,
) {
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const { database } = context;
  const now = new Date().toISOString();
  for (let attempt = 0; attempt < 2; attempt++) {
    const state = await readMembershipState(context, scope, id, true);
    const { member } = state;
    const { changes, reason, guard = [] } = prepare(state, now, scope);
    if (member.version !== version) membershipConflict(member);
    const epoch = state.epoch();
    const after = { ...member, ...changes, version: version + 1 };
    const audit = auditMutation(context, scope, {
      action,
      entityType: "store_membership",
      entityId: id,
      businessDate: null,
      now,
      before: membershipSnapshot(member),
      after: membershipSnapshot(after),
      ...(reason !== undefined && { reason }),
    });
    try {
      const result = await writeAsStoreMember<Record<string, unknown>>(database, scope, epoch, [
        ...guard,
        ...updateMembershipFields(database, scope, member, changes, now),
        ...audit.statements,
        database.prepare(memberById).bind(scope.storeId, id),
      ]);
      if (result) return apiResponse(serializeMembership(result.at(-1)!.results[0]!), status);
    } catch (error) {
      rethrowDisplayNameConflict(error);
    }
  }
  membershipConflict((await readMembershipState(context, scope, id)).member);
}

export async function updateMember(context: ApiContext) {
  const body = await readForm(context.request);
  const id = membershipParams(context);
  const input = validate(updateMembershipSchema.safeParse(body));
  return changeMembership(
    context,
    id,
    "membership.updated",
    input.version,
    200,
    ({ member, policy, phone }) => {
      if (member.role === "OWNER" && input.role !== undefined) ownerTransferRequired();
      const closingDeliveryEnabled =
        input.closingDeliveryEnabled ?? Boolean(member.closing_delivery_enabled);
      const deliveryPhone =
        input.closingDeliveryPhoneE164 === undefined
          ? member.closing_delivery_phone_e164
          : input.closingDeliveryPhoneE164;
      if (closingDeliveryEnabled && !deliveryPhone && !phone) {
        throw new ApiHttpError(
          409,
          "CLOSING_DELIVERY_PHONE_REQUIRED",
          "此成员没有注册手机号，请先填写短信接收号码，再开启接收个人日结短信",
        );
      }
      const provider = input.isServiceProvider ?? Boolean(member.is_service_provider);
      const employment =
        input.employmentType === undefined ? member.employment_type : input.employmentType;
      requireEmploymentType(context, policy, {
        active: isActiveMember(member),
        provider,
        employmentType: employment,
      });
      const changes = {
        ...(input.displayName !== undefined && {
          display_name: input.displayName,
          display_name_normalized: normalizeDisplayName(input.displayName),
        }),
        ...(input.role !== undefined && { role: input.role }),
        ...(input.isServiceProvider !== undefined && { is_service_provider: Number(provider) }),
        ...(input.employmentType !== undefined && { employment_type: employment }),
        ...(input.defaultCommissionBps !== undefined && {
          default_commission_bps: input.defaultCommissionBps,
        }),
        ...(input.dailySettlementEnabled !== undefined && {
          daily_settlement_enabled: Number(input.dailySettlementEnabled),
        }),
        ...(input.closingDeliveryEnabled !== undefined && {
          closing_delivery_enabled: Number(closingDeliveryEnabled),
        }),
        ...(input.closingDeliveryPhoneE164 !== undefined && {
          closing_delivery_phone_e164: deliveryPhone,
        }),
        ...(input.closingImageLocale !== undefined && {
          closing_image_locale: input.closingImageLocale,
        }),
      };
      const guard = [guardMembershipStorePolicy(context.database, policy)];
      if (closingDeliveryEnabled && !deliveryPhone) {
        guard.push(
          context.database
            .prepare(
              `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
        SELECT 1 FROM users WHERE id = ? AND phone_e164 IS NOT NULL AND length(phone_e164) > 0))`,
            )
            .bind(member.user_id),
        );
      }
      return { changes, guard };
    },
  );
}

export async function deactivateMember(context: ApiContext) {
  const body = await readForm(context.request);
  const id = membershipParams(context);
  const input = validate(deactivateMembershipSchema.safeParse(body));
  return changeMembership(
    context,
    id,
    "membership.deactivated",
    input.version,
    200,
    ({ member }, now, scope) => {
      if (member.role === "OWNER") ownerTransferRequired();
      if (!isActiveMember(member)) {
        throw new ApiHttpError(
          409,
          "MEMBERSHIP_NOT_ACTIVE",
          "该成员已经不在职",
          undefined,
          serializeMembership(member),
        );
      }
      return {
        changes: {
          status: "INACTIVE",
          left_at: now,
          deleted_by: scope.actorId,
          delete_reason: input.reason,
        },
        reason: input.reason,
      };
    },
  );
}

export async function restoreMember(context: ApiContext) {
  const body = await readForm(context.request);
  const id = membershipParams(context);
  const input = validate(restoreMembershipSchema.safeParse(body));
  return changeMembership(
    context,
    id,
    "membership.restored",
    input.version,
    201,
    ({ member, policy }, now) => {
      if (member.role === "OWNER") ownerTransferRequired();
      if (isActiveMember(member)) {
        throw new ApiHttpError(
          409,
          "MEMBERSHIP_ALREADY_ACTIVE",
          "该成员已经在职",
          undefined,
          serializeMembership(member),
        );
      }
      const name = input.displayName ?? member.display_name;
      const provider = input.isServiceProvider ?? Boolean(member.is_service_provider);
      const employment =
        input.employmentType === undefined ? member.employment_type : input.employmentType;
      requireEmploymentType(context, policy, {
        active: true,
        provider,
        employmentType: employment,
      });
      return {
        changes: {
          role: input.role ?? member.role,
          display_name: name,
          display_name_normalized: normalizeDisplayName(name),
          status: "ACTIVE",
          is_service_provider: Number(provider),
          employment_type: employment,
          joined_at: now,
          left_at: null,
          deleted_at: null,
          deleted_by: null,
          delete_reason: null,
        },
        guard: [guardMembershipStorePolicy(context.database, policy)],
      };
    },
  );
}
