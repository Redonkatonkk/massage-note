import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { ApiHttpError, apiResponse, validate, type ApiContext } from "./api-http.mts";
import { camelize, serializeMembership } from "./d1-values.mts";
import { readInStoreScope, storeRevisionHeaders } from "./store-scope.mts";

interface MemberUserRow extends Record<string, unknown> {
  userProfileId: string | null;
  firstName: string | null;
  lastName: string | null;
  phoneE164: string | null;
}

const profileProjection =
  "u.id AS userProfileId, u.first_name AS firstName, u.last_name AS lastName, u.phone_e164 AS phoneE164";

function attachUser(
  { userProfileId, firstName, lastName, phoneE164, ...row }: MemberUserRow,
  serialize: (row: Record<string, unknown>) => Record<string, unknown>,
) {
  return {
    ...serialize(row),
    user: userProfileId ? { id: userProfileId, firstName, lastName, phoneE164 } : null,
  };
}

// Each list reads the scope and its rows in one D1 batch (one round trip after the session check); the rows are
// returned only after the membership and capability checks pass. The member list also reads the store's realtime
// revision in that batch for `X-Massage-Store-Revision`.
export async function listMembers(context: ApiContext) {
  const { database } = context;
  const {
    results: [members],
    revision,
  } = await readInStoreScope(
    context,
    { capability: "MEMBERSHIP_MANAGE", revision: true },
    ({ storeId }) => [
      database
        .prepare(
          `SELECT m.*, ${profileProjection} FROM store_memberships m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.store_id = ? ORDER BY CASE m.status WHEN 'ACTIVE' THEN 0 WHEN 'INACTIVE' THEN 1 ELSE 2 END, m.joined_at, m.id`,
        )
        .bind(storeId),
    ],
  );
  return apiResponse(
    (members!.results as MemberUserRow[]).map((row) => attachUser(row, serializeMembership)),
    200,
    storeRevisionHeaders(revision),
  );
}

export async function listJoinRequests(context: ApiContext) {
  const { database } = context;
  const {
    results: [requests],
  } = await readInStoreScope(context, { capability: "MEMBERSHIP_MANAGE" }, ({ storeId }) => [
    database
      .prepare(
        `SELECT r.*, ${profileProjection} FROM store_join_requests r JOIN users u ON u.id = r.user_id
      WHERE r.store_id = ? AND r.status = 'PENDING' ORDER BY r.created_at, r.id`,
      )
      .bind(storeId),
  ]);
  return apiResponse(
    (requests!.results as MemberUserRow[]).map((row) => attachUser(row, camelize)),
    200,
  );
}

export async function listMemberCommissions(context: ApiContext) {
  // The member ID is validated before the scope, as before.
  const membershipId = validate(uuidSchema.safeParse(context.params.membershipId));
  const { database } = context;
  const {
    results: [member, defaults, items],
  } = await readInStoreScope(context, { capability: "CATALOG_MANAGE" }, ({ storeId }) => [
    database
      .prepare("SELECT * FROM store_memberships WHERE store_id = ? AND id = ?")
      .bind(storeId, membershipId),
    database
      .prepare(
        `SELECT * FROM employee_default_commissions WHERE store_id = ? AND membership_id = ?
      ORDER BY effective_from DESC, id`,
      )
      .bind(storeId, membershipId),
    database
      .prepare(
        `SELECT * FROM employee_item_commissions WHERE store_id = ? AND membership_id = ?
      ORDER BY CASE item_type WHEN 'SERVICE' THEN 0 ELSE 1 END, item_id, effective_from DESC, id`,
      )
      .bind(storeId, membershipId),
  ]);
  const membership = member?.results[0];
  if (!membership) throw new ApiHttpError(404, "MEMBERSHIP_NOT_FOUND", "没有找到该店铺成员");
  return apiResponse(
    {
      membership: serializeMembership(membership),
      defaultHistory: defaults!.results.map(camelize),
      itemHistory: items!.results.map(camelize),
    },
    200,
  );
}
