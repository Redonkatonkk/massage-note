import type { TrustedWorkBot } from "./api-http.mts";
import type { WorkBotParsedIntent } from "../../../packages/contracts/src/work-bot.ts";
import { canWriteWorkRecord, type StoreRole } from "../../../packages/domain/src/permission.ts";
import { workBotFingerprint } from "../../api/src/work-bot/work-bot-review.ts";
import {
  bindingColumns,
  botError,
  type BotBinding,
  type BotGroup,
  type BotInput,
  type BotReply,
  type BotReview,
  type BotSession,
  type BotStore,
} from "./work-bot-d1.mts";

/** A planned write: the review summary and the closure that performs it after review or confirmation. */
export type BotStep =
  | { reply: BotReply }
  | {
      review: BotReview;
      /** D1 queries `execute` may use, so a batch that cannot finish within the Workers Free limit is refused before any write. */
      cost: number;
      execute: () => Promise<BotReply>;
    };

export interface ReviewScope {
  storeId: string;
  bindingId: string;
  actorId: string;
  role: StoreRole;
  verifiedAt: string | null;
  historical: boolean;
}

/** The bound sender's account, needed to run work-record routes on their behalf. */
export interface BotActor {
  scope: ReviewScope;
  realRole: StoreRole;
  firebaseUid: string | null;
}

export function reviewOf(summary: string, sensitive: boolean, scope: unknown[]): BotReview {
  return { summary, sensitive, fingerprint: workBotFingerprint([summary, sensitive, ...scope]) };
}

/** NAS `requireBoundMember`; unbound replies are returned for the caller to persist. */
export async function requireBoundMember(
  session: BotSession,
  input: BotInput,
  _intent: WorkBotParsedIntent,
): Promise<{ group: BotGroup; binding: BotBinding } | { reply: BotReply; group: BotGroup | null }> {
  const group = await session.group(input);
  if (!group)
    return {
      reply: { outcome: "GROUP_NOT_BOUND", reply: "请先发送“绑定店铺 6位店铺代码”。" },
      group: null,
    };
  const binding = await session.binding(group.id, input.senderId);
  if (!binding)
    return {
      reply: { outcome: "MEMBER_NOT_BOUND", reply: "请先发送“绑定 你的员工姓名”。" },
      group,
    };
  // Batch children repeat this check for the same sender; one read per request keeps batches within the D1 budget.
  const member = await session.memo(`member:${binding.membershipId}:${group.storeId}`, () =>
    session.database
      .prepare(
        `SELECT 1 FROM store_memberships m
    WHERE m.id = ? AND m.store_id = ? AND m.status = 'ACTIVE' AND m.deleted_at IS NULL
    AND (m.user_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id AND u.status = 'ACTIVE'))`,
      )
      .bind(binding.membershipId, group.storeId)
      .first(),
  );
  if (!member)
    throw botError(403, {
      code: "WORK_BOT_MEMBER_INACTIVE",
      messageZh: "绑定的员工已停用，请联系管理员处理",
    });
  return { group, binding };
}

/**
 * NAS `reviewScope` with `WorkBotAccess`: an unverified WeChat identity acts with employee rights, and the business day must be open.
 */
export function reviewScope(
  session: BotSession,
  store: BotStore,
  binding: BotBinding,
  businessDate: string,
): Promise<BotActor> {
  return session.memo(`scope:${binding.id}:${store.id}:${businessDate}`, () =>
    loadReviewScope(session, store, binding, businessDate),
  );
}

async function loadReviewScope(
  session: BotSession,
  store: BotStore,
  binding: BotBinding,
  businessDate: string,
): Promise<BotActor> {
  const { database } = session;
  const [access, closed] = await database.batch<Record<string, unknown>>([
    database
      .prepare(
        `SELECT ${bindingColumns}, m.id AS memberId, m.store_id AS memberStoreId, m.status AS memberStatus, m.deleted_at AS memberDeletedAt,
        m.role, m.user_id AS userId, u.status AS userStatus, u.firebase_uid AS firebaseUid
      FROM work_bot_member_bindings b JOIN work_bot_group_bindings g ON g.id = b.group_binding_id JOIN stores s ON s.id = g.store_id
      JOIN store_memberships m ON m.id = b.membership_id LEFT JOIN users u ON u.id = m.user_id
      WHERE b.id = ? AND g.store_id = ? AND s.status = 'ACTIVE' AND s.deleted_at IS NULL`,
      )
      .bind(binding.id, store.id),
    database
      .prepare(
        "SELECT 1 FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED' LIMIT 1",
      )
      .bind(store.id, businessDate),
  ]);
  const row = access!.results[0];
  if (
    !row ||
    row.memberId !== binding.membershipId ||
    row.memberStoreId !== store.id ||
    row.memberStatus !== "ACTIVE" ||
    row.memberDeletedAt
  ) {
    throw botError(403, "微信绑定已失效，请重新绑定");
  }
  if (row.userId && row.userStatus !== "ACTIVE") throw botError(403, "绑定账号已停用");
  const role = (row.verifiedAt ? row.role : "EMPLOYEE") as StoreRole;
  const historical = businessDate !== session.businessDate(session.deviceNow(), store.timezone);
  if (!canWriteWorkRecord({ role, isCurrentBusinessDay: !historical, isDayClosed: false })) {
    throw botError(403, "普通员工只能操作当前营业日记工；历史修改需核实经理或店主身份");
  }
  if (closed!.results.length)
    throw botError(409, {
      code: "BUSINESS_DAY_CLOSED",
      messageZh: "该营业日已经日结，请先到网页取消日结",
    });
  return {
    scope: {
      storeId: store.id,
      bindingId: binding.id,
      actorId: row.memberId as string,
      role,
      verifiedAt: binding.verifiedAt,
      historical,
    },
    realRole: row.role as StoreRole,
    firebaseUid: (row.firebaseUid as string | null) ?? null,
  };
}

/**
 * The identity work-record routes act as: the bound member under NAS `WorkBotAccess` rules, with or without a login
 * account. The routes recheck the binding, the member and the role ceiling inside their own transaction.
 */
export function boundMemberIdentity(actor: BotActor): TrustedWorkBot {
  return {
    bindingId: actor.scope.bindingId,
    membershipId: actor.scope.actorId,
    storeId: actor.scope.storeId,
  };
}
