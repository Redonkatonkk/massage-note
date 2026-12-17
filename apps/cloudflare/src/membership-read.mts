import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { ApiHttpError, apiResponse, validate, type ApiContext } from "./api-http.mts";
import { camelize, serializeMembership } from "./d1-values.mts";
import { activeMembershipRequired, confirmStoreScope, requireStoreCapability } from "./store-scope.mts";

interface MemberUserRow extends Record<string, unknown> {
  userProfileId: string | null;
  firstName: string | null;
  lastName: string | null;
  phoneE164: string | null;
}

const profileProjection = "u.id AS userProfileId, u.first_name AS firstName, u.last_name AS lastName, u.phone_e164 AS phoneE164";

function attachUser(
  { userProfileId, firstName, lastName, phoneE164, ...row }: MemberUserRow,
  serialize: (row: Record<string, unknown>) => Record<string, unknown>,
) {
  return { ...serialize(row), user: userProfileId ? { id: userProfileId, firstName, lastName, phoneE164 } : null };
}

export async function listMembers(context: ApiContext) {
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const { database } = context;
  const [permission, members] = await database.batch<MemberUserRow>([
    confirmStoreScope(database, scope),
    database.prepare(`SELECT m.*, ${profileProjection} FROM store_memberships m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.store_id = ? ORDER BY CASE m.status WHEN 'ACTIVE' THEN 0 WHEN 'INACTIVE' THEN 1 ELSE 2 END, m.joined_at, m.id`).bind(scope.storeId),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  return apiResponse(members!.results.map(row => attachUser(row, serializeMembership)), 200);
}

export async function listJoinRequests(context: ApiContext) {
  const scope = await requireStoreCapability(context, "MEMBERSHIP_MANAGE");
  const { database } = context;
  const [permission, requests] = await database.batch<MemberUserRow>([
    confirmStoreScope(database, scope),
    database.prepare(`SELECT r.*, ${profileProjection} FROM store_join_requests r JOIN users u ON u.id = r.user_id
      WHERE r.store_id = ? AND r.status = 'PENDING' ORDER BY r.created_at, r.id`).bind(scope.storeId),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  return apiResponse(requests!.results.map(row => attachUser(row, camelize)), 200);
}

export async function listMemberCommissions(context: ApiContext) {
  const membershipId = validate(uuidSchema.safeParse(context.params.membershipId));
  const scope = await requireStoreCapability(context, "CATALOG_MANAGE");
  const { database } = context;
  const [permission, member, defaults, items] = await database.batch<Record<string, unknown>>([
    confirmStoreScope(database, scope),
    database.prepare("SELECT * FROM store_memberships WHERE store_id = ? AND id = ?").bind(scope.storeId, membershipId),
    database.prepare(`SELECT * FROM employee_default_commissions WHERE store_id = ? AND membership_id = ?
      ORDER BY effective_from DESC, id`).bind(scope.storeId, membershipId),
    database.prepare(`SELECT * FROM employee_item_commissions WHERE store_id = ? AND membership_id = ?
      ORDER BY CASE item_type WHEN 'SERVICE' THEN 0 ELSE 1 END, item_id, effective_from DESC, id`).bind(scope.storeId, membershipId),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const membership = member?.results[0];
  if (!membership) throw new ApiHttpError(404, "MEMBERSHIP_NOT_FOUND", "没有找到该店铺成员");
  return apiResponse({
    membership: serializeMembership(membership),
    defaultHistory: defaults!.results.map(camelize),
    itemHistory: items!.results.map(camelize),
  }, 200);
}
