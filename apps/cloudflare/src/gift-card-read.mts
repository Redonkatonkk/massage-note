import { giftCardLedger } from "../../api/src/gift-cards/gift-card-ledger.ts";
import { hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, apiResponse, type ApiContext } from "./api-http.mts";
import { camelize, moneyProjection, prismaDate, restoreMoneyColumns } from "./d1-values.mts";
import { activeMembershipRequired, confirmStoreScope, currentStoreScope } from "./store-scope.mts";

export const giftCardMoney = [
  "cash_cents",
  "card_cents",
  "amount_cents",
  "face_value_cents",
  "discount_threshold_cents",
  "discount_cents",
];
export const giftCardProjection = `g.*, ${moneyProjection("g", giftCardMoney)}, m.display_name AS operatorName,
  m.role AS operatorRole, m.status AS operatorStatus`;
export const giftCardJoin =
  "FROM gift_card_sales g JOIN store_memberships m ON m.id = g.operator_membership_id AND m.store_id = g.store_id";

export function giftCardImage({
  operatorName: _name,
  operatorRole: _role,
  operatorStatus: _status,
  ...row
}: Record<string, unknown>) {
  return { ...restoreMoneyColumns(row), is_online: Boolean(row.is_online) };
}

export function serializeGiftSale(row: Record<string, unknown>) {
  const values = giftCardImage(row) as Record<string, unknown>;
  return {
    ...camelize({ ...values, business_date: prismaDate(values.business_date as string) }),
    operator: {
      id: row.operator_membership_id,
      displayName: row.operatorName,
      role: row.operatorRole,
      status: row.operatorStatus,
    },
    serialNumber: values.serial_number as string,
    isOnline: Boolean(values.is_online),
    cashCents: values.cash_cents as bigint,
    cardCents: values.card_cents as bigint,
    amountCents: values.amount_cents as bigint,
  };
}

export function assertGiftCardRestore(role: Parameters<typeof hasStoreCapability>[0]) {
  if (!hasStoreCapability(role, "WORK_RECORD_WRITE_HISTORY")) {
    throw new ApiHttpError(
      403,
      "GIFT_CARD_SALE_RESTORE_FORBIDDEN",
      "只有店长或经理可以查看和恢复已删除礼物卡销售记录",
    );
  }
}

export async function listDeletedGiftCards(context: ApiContext) {
  const scope = await currentStoreScope(context);
  assertGiftCardRestore(scope.role);
  const { database } = context;
  const [access, sales] = await database.batch<Record<string, unknown>>([
    confirmStoreScope(database, scope),
    database
      .prepare(
        `SELECT ${giftCardProjection} ${giftCardJoin}
      WHERE g.store_id = ? AND g.deleted_at IS NOT NULL ORDER BY g.deleted_at DESC, g.created_at DESC, g.id DESC LIMIT 100`,
      )
      .bind(scope.storeId),
  ]);
  if (!access?.results.length) activeMembershipRequired();
  return apiResponse(sales!.results.map(serializeGiftSale), 200);
}

export async function listGiftCards(context: ApiContext) {
  const scope = await currentStoreScope(context);
  if (!hasStoreCapability(scope.role, "FINANCE_READ_STORE")) {
    throw new ApiHttpError(
      403,
      "GIFT_CARD_LEDGER_FORBIDDEN",
      "只有店长或经理可以查看全店礼物卡台账",
    );
  }
  const { database } = context;
  const [access, store, sales, records] = await database.batch<Record<string, unknown>>([
    confirmStoreScope(database, scope),
    database
      .prepare("SELECT gift_card_next_serial_number AS serial FROM stores WHERE id = ?")
      .bind(scope.storeId),
    database
      .prepare(
        `SELECT ${giftCardProjection} ${giftCardJoin}
      WHERE g.store_id = ? AND g.deleted_at IS NULL ORDER BY g.business_date, g.created_at, g.id`,
      )
      .bind(scope.storeId),
    database
      .prepare(
        `SELECT r.id, r.business_date, r.start_at, r.store_timezone_snapshot,
      r.gift_card_serial_number, r.gift_card_is_online, p.gift_card_used_at,
      ${moneyProjection("r", ["gift_card_service_cents", "gift_card_tip_cents"])},
      m.id AS employeeId, m.display_name AS displayName
      FROM work_records r JOIN store_memberships m ON m.id = r.employee_membership_id AND m.store_id = r.store_id
      LEFT JOIN payment_breakdowns p ON p.work_record_id = r.id
      WHERE r.store_id = ? AND r.deleted_at IS NULL AND r.status = 'CONFIRMED' AND r.gift_card_serial_number IS NOT NULL
      ORDER BY r.business_date, r.start_at, r.id`,
      )
      .bind(scope.storeId),
  ]);
  if (!access?.results.length) activeMembershipRequired();
  const usage = records!.results.map((row) => {
    const raw = restoreMoneyColumns(row);
    return {
      id: raw.id as string,
      businessDate: prismaDate(raw.business_date as string)!,
      startAt: raw.start_at as string,
      usedAt: raw.gift_card_used_at as string | null,
      storeTimezoneSnapshot: raw.store_timezone_snapshot as string,
      giftCardSerialNumber: raw.gift_card_serial_number as string,
      giftCardIsOnline: Boolean(raw.gift_card_is_online),
      giftCardServiceCents: raw.gift_card_service_cents as bigint | null,
      giftCardTipCents: raw.gift_card_tip_cents as bigint | null,
      employee: { id: raw.employeeId as string, displayName: raw.displayName as string },
    };
  });
  return apiResponse(
    giftCardLedger(
      store!.results[0]!.serial as number,
      sales!.results.map(serializeGiftSale),
      usage,
    ),
    200,
  );
}
