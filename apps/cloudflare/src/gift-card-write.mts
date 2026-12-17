import { normalizeGiftCardSerial } from "../../api/src/gift-cards/gift-card-ledger.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { createGiftCardSaleSchema, deleteGiftCardSaleSchema, isGiftCardUsername, restoreGiftCardSaleSchema, updateGiftCardSaleSchema } from "../../../packages/contracts/src/gift-card.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { multiplyByBps } from "../../../packages/domain/src/money.ts";
import { canWriteWorkRecord } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import { requireOpenDay } from "./board-d1.mts";
import { assertGiftCardRestore, giftCardImage, giftCardJoin, giftCardProjection, serializeGiftSale } from "./gift-card-read.mts";
import { assertOneChanged, executeStoreCommand } from "./store-command.mts";
import { activeMembershipRequired, confirmStoreScope, currentStoreScope, type StoreScope } from "./store-scope.mts";

interface Sale extends Record<string, unknown> {
  id: string;
  store_id: string;
  business_date: string;
  serial_number: string;
  serial_number_normalized: string;
  is_online: boolean;
  face_value_cents: bigint;
  cash_cents: bigint;
  card_cents: bigint;
  amount_cents: bigint;
  discount_threshold_cents: bigint;
  discount_rate_bps: number;
  discount_cents: bigint;
  operator_membership_id: string;
  version: number;
  deleted_at: string | null;
  delete_reason: string | null;
}

interface Operator extends Record<string, unknown> {
  operatorName: string;
  operatorRole: string;
  operatorStatus: string;
}

const currentSale = `SELECT ${giftCardProjection} ${giftCardJoin} WHERE g.store_id = ? AND g.id = ?`;
const activeOperator = `SELECT display_name AS operatorName, role AS operatorRole, status AS operatorStatus
  FROM store_memberships WHERE store_id = ? AND id = ? AND status = 'ACTIVE' AND deleted_at IS NULL`;
const numberedSale = "SELECT 1 FROM gift_card_sales WHERE store_id = ? AND serial_number_normalized = ? AND is_online = 0 LIMIT 1";

function closed(): never {
  throw new ApiHttpError(409, "BUSINESS_DAY_CLOSED", "该营业日已经日结，请先取消日结再修改礼物卡记录");
}

function missing(): never {
  throw new ApiHttpError(404, "GIFT_CARD_SALE_NOT_FOUND", "没有找到这条礼物卡销售记录");
}

function duplicate(): never {
  throw new ApiHttpError(409, "GIFT_CARD_SERIAL_DUPLICATE", "这张礼物卡序列号已经登记过，请核对后再试");
}

async function writable(context: ApiContext, scope: StoreScope, date: string) {
  const { database } = context;
  const closing = await database.prepare(`SELECT id FROM business_day_closings
    WHERE store_id = ? AND business_date = ? AND status = 'CLOSED' LIMIT 1`).bind(scope.storeId, date).first();
  if (closing) closed();
  const today = businessDateFor({ startAt: context.deviceTime?.now ?? new Date(), timezone: context.deviceTime?.timezone ?? scope.timezone });
  if (!canWriteWorkRecord({ role: scope.role, isCurrentBusinessDay: today === date, isDayClosed: false })) {
    throw new ApiHttpError(409, "GIFT_CARD_SALE_WRITE_FORBIDDEN", "普通员工只能修改当前营业日的礼物卡记录");
  }
}

async function operator(context: ApiContext, scope: StoreScope, id: string) {
  const row = await context.database.prepare(activeOperator).bind(scope.storeId, id).first<Operator>();
  if (!row) throw new ApiHttpError(400, "GIFT_CARD_OPERATOR_INVALID", "请选择该店的在职员工作为操作人");
  return row;
}

function guardOperator(database: D1Database, storeId: string, memberId: string, before: Operator) {
  return database.prepare(`INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
    SELECT 1 FROM store_memberships WHERE store_id = ? AND id = ? AND status = 'ACTIVE'
      AND deleted_at IS NULL AND display_name = ? AND role = ?))`).bind(storeId, memberId, before.operatorName, before.operatorRole);
}

function guardedSerial(database: D1Database, storeId: string, serial: string) {
  return database.prepare(`INSERT INTO command_preconditions (kind, ok) VALUES ('version', NOT EXISTS (${numberedSale}))`).bind(storeId, serial);
}

function serialCounter(database: D1Database, storeId: string, serial: string, now: string) {
  const value = Number(serial);
  return database.prepare(`UPDATE stores SET gift_card_next_serial_number = ?, updated_at = ?
    WHERE id = ? AND gift_card_next_serial_number <= ? AND ? <= 9999`).bind(value + 1, now, storeId, value, value);
}

function salePricing(face: bigint, cash: bigint, card: bigint, threshold: bigint, rate: number) {
  if (face <= 0n) throw new ApiHttpError(400, "GIFT_CARD_FACE_VALUE_REQUIRED", "礼物卡总金额必须大于 0");
  const total = cash + card;
  if (total <= 0n) throw new ApiHttpError(400, "GIFT_CARD_PAYMENT_REQUIRED", "礼物卡付款总额必须大于 0");
  const discount = rate > 0 && threshold > 0n && face >= threshold ? multiplyByBps(face, rate) : 0n;
  return { face_value_cents: face, cash_cents: cash, card_cents: card, amount_cents: total, discount_cents: discount };
}

function saleSnapshot(row: Sale) {
  const { serialNumber, isOnline, cashCents, cardCents, amountCents } = serializeGiftSale(row);
  return { serialNumber, isOnline, faceValueCents: row.face_value_cents, discountThresholdCents: row.discount_threshold_cents,
    discountRateBps: row.discount_rate_bps, discountCents: row.discount_cents, cashCents, cardCents, amountCents,
    operatorMembershipId: row.operator_membership_id, version: row.version };
}

function bindValues(values: Record<string, unknown>) {
  return Object.values(values).map(value => typeof value === "bigint" ? value.toString() : typeof value === "boolean" ? Number(value) : value);
}

async function mapUnique<T>(result: Promise<T>): Promise<T> {
  try {
    return await result;
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed: gift_card_sales.store_id, gift_card_sales.serial_number_normalized")) duplicate();
    throw error;
  }
}

class SerialChanged extends Error {}

export async function createGiftCardSale(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const parsed = validate(createGiftCardSaleSchema.safeParse(await readForm(context.request)));
  const input = { ...parsed, serialNumber: parsed.serialNumber?.trim(), isOnline: isGiftCardUsername(parsed.serialNumber) };
  const { database } = context;
  const { businessDate: date, operatorMembershipId } = input;
  const id = crypto.randomUUID();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let serial = input.serialNumber;
    try {
      return await mapUnique(executeStoreCommand(context, scope, "gift-card-sales", input, 201, async now => {
        await writable(context, scope, date);
        const member = await operator(context, scope, operatorMembershipId);
        const config = await database.prepare(`SELECT gift_card_next_serial_number AS counter, gift_card_auto_discount_enabled AS enabled,
          CAST(gift_card_auto_discount_threshold_cents AS TEXT) AS threshold, gift_card_auto_discount_bps AS rate
          FROM stores WHERE id = ?`).bind(scope.storeId).first<{ counter: number; enabled: number; threshold: string; rate: number }>();
        if (!config) activeMembershipRequired();
        if (!serial) {
          // D1 binds a JavaScript number as REAL, and CAST(1000.0 AS TEXT) is '1000.0', which never matches a stored serial.
          // Casting the counter to INTEGER keeps the skip over taken serials, as NAS did.
          const found = await database.prepare(`WITH RECURSIVE serial(n) AS (
            SELECT CAST(? AS INTEGER) UNION ALL SELECT n + 1 FROM serial
            WHERE n < 9999 AND EXISTS (SELECT 1 FROM gift_card_sales
              WHERE store_id = ? AND serial_number_normalized = CAST(n AS TEXT) AND is_online = 0)
          ) SELECT MAX(n) AS n FROM serial`).bind(config.counter, scope.storeId).first<number>("n");
          if (!found || found > 9999 || await database.prepare(numberedSale).bind(scope.storeId, String(found)).first()) {
            throw new ApiHttpError(409, "GIFT_CARD_SERIAL_EXHAUSTED", "四位自动序列号已用完，请填写未使用的四位序列号或用户名");
          }
          serial = String(found);
        }
        const online = isGiftCardUsername(serial);
        const normalized = normalizeGiftCardSerial(serial);
        if (!online && await database.prepare(numberedSale).bind(scope.storeId, normalized).first()) {
          if (!input.serialNumber) throw new SerialChanged();
          duplicate();
        }
        const cash = BigInt(input.cashCents);
        const card = BigInt(input.cardCents);
        const configured = input.faceValueCents !== undefined && config.enabled;
        const threshold = configured ? BigInt(config.threshold) : 0n;
        const rate = configured ? config.rate : 0;
        const sale: Sale = {
          id, store_id: scope.storeId, business_date: date, serial_number: serial, serial_number_normalized: normalized, is_online: online,
          ...salePricing(BigInt(input.faceValueCents ?? cash + card), cash, card, threshold, rate),
          discount_threshold_cents: threshold, discount_rate_bps: rate, operator_membership_id: operatorMembershipId, version: 1,
          deleted_at: null, deleted_by: null, delete_reason: null, created_at: now, updated_at: now, created_by: scope.actorId, updated_by: scope.actorId,
        };
        const audit = auditMutation(context, scope, { action: "gift_card.sale_created", entityType: "gift_card_sale", entityId: id,
          businessDate: date, now, before: null, after: saleSnapshot(sale) });
        const columns = Object.keys(sale);
        return { versionScope: `gift-card-sale:${id}`, body: serializeGiftSale({ ...sale, ...member }), statements: [
          requireOpenDay(database, scope.storeId, date),
          guardOperator(database, scope.storeId, operatorMembershipId, member),
          database.prepare(`INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (SELECT 1 FROM stores WHERE id = ?
            AND gift_card_auto_discount_enabled = ? AND CAST(gift_card_auto_discount_threshold_cents AS TEXT) = ? AND gift_card_auto_discount_bps = ?
            AND (? OR gift_card_next_serial_number = ?)))`).bind(scope.storeId, config.enabled, config.threshold, config.rate, Number(input.serialNumber !== undefined), config.counter),
          ...(!online ? [guardedSerial(database, scope.storeId, normalized), serialCounter(database, scope.storeId, serial, now)] : []),
          database.prepare(`INSERT INTO gift_card_sales (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).bind(...bindValues(sale)),
          auditRowChange(database, scope.storeId, audit.transactionId, "gift_card_sales", id, null, sale),
          ...audit.statements,
        ] };
      }, async code => {
        if (code === "CLOSING_CHANGED") closed();
        if (!input.serialNumber) throw new SerialChanged();
        if (!input.isOnline && await database.prepare(numberedSale).bind(scope.storeId, normalizeGiftCardSerial(input.serialNumber)).first()) duplicate();
        throw new ApiHttpError(409, "GIFT_CARD_SALE_VERSION_CONFLICT", "礼物卡设置或操作人已变化，请刷新后重试");
      }));
    } catch (error) {
      if (!(error instanceof SerialChanged)) throw error;
    }
  }
  throw new ApiHttpError(409, "GIFT_CARD_SALE_VERSION_CONFLICT", "礼物卡设置或操作人已变化，请刷新后重试");
}

type SaleAction = "update" | "delete" | "restore";

async function changeGiftCardSale(context: ApiContext, action: SaleAction) {
  const scope = await currentStoreScope(context);
  if (action === "restore") assertGiftCardRestore(scope.role);
  const id = validate(uuidSchema.safeParse(context.params.saleId));
  const body = await readForm(context.request);
  const edit = action === "update" ? { ...validate(updateGiftCardSaleSchema.safeParse(body)), isOnline: undefined } : null;
  const remove = action === "delete" ? validate(deleteGiftCardSaleSchema.safeParse(body)) : null;
  const input = edit ?? remove ?? validate(restoreGiftCardSaleSchema.safeParse(body));
  const route = `gift-card-sales/:saleId${action === "update" ? "" : `/${action}`}`;
  const { database } = context;
  const reportConflict = async (): Promise<never> => {
    const [permission, rows] = await database.batch<Record<string, unknown>>([
      confirmStoreScope(database, scope), database.prepare(currentSale).bind(scope.storeId, id),
    ]);
    if (!permission?.results.length) activeMembershipRequired();
    const latest = rows?.results[0];
    if (!latest) missing();
    throw new ApiHttpError(409, "GIFT_CARD_SALE_VERSION_CONFLICT", "礼物卡记录已被其他设备修改，请刷新后重试", undefined, serializeGiftSale(latest));
  };
  let selectedSerial: string | null = null;
  return mapUnique(executeStoreCommand(context, scope, route, { saleId: id, input }, 200, async now => {
    const raw = await database.prepare(currentSale).bind(scope.storeId, id).first<Record<string, unknown>>();
    if (!raw || Boolean(raw.deleted_at) !== (action === "restore")) missing();
    const current = giftCardImage(raw) as Sale;
    await writable(context, scope, current.business_date);
    const memberId = edit?.operatorMembershipId ?? current.operator_membership_id;
    const member = edit ? await operator(context, scope, memberId)
      : { operatorName: raw.operatorName, operatorRole: raw.operatorRole, operatorStatus: raw.operatorStatus };
    const serial = edit?.serialNumber ?? current.serial_number;
    const online = edit ? isGiftCardUsername(serial) : current.is_online;
    const normalized = edit ? normalizeGiftCardSerial(serial) : current.serial_number_normalized;
    selectedSerial = edit && !online && (current.is_online || normalized !== normalizeGiftCardSerial(current.serial_number)) ? normalized : null;
    if (selectedSerial && await database.prepare(numberedSale).bind(scope.storeId, selectedSerial).first()) duplicate();
    const patch = {
      ...(edit ? {
        ...salePricing(BigInt(edit.faceValueCents ?? current.face_value_cents), BigInt(edit.cashCents ?? current.cash_cents),
          BigInt(edit.cardCents ?? current.card_cents), current.discount_threshold_cents, current.discount_rate_bps),
        serial_number: serial, serial_number_normalized: normalized, is_online: online, operator_membership_id: memberId,
      } : { deleted_at: remove ? now : null, deleted_by: remove ? scope.actorId : null, delete_reason: remove?.reason ?? null }),
      updated_at: now, updated_by: scope.actorId, version: current.version + 1,
    };
    if (current.version !== input.version) return reportConflict();
    const sale = { ...current, ...patch };
    const audit = auditMutation(context, scope, {
      action: `gift_card.sale_${action === "delete" ? "deleted" : action === "restore" ? "restored" : "updated"}`,
      entityType: "gift_card_sale", entityId: id, businessDate: current.business_date, now,
      before: { ...saleSnapshot(current), ...(action === "restore" && { deletedAt: current.deleted_at, deleteReason: current.delete_reason }) },
      after: { ...saleSnapshot(sale), ...(!edit && { deletedAt: sale.deleted_at, deleteReason: sale.delete_reason }) },
      ...(remove?.reason && { reason: remove.reason }),
    });
    return { versionScope: `gift-card-sale:${id}`, body: serializeGiftSale({ ...sale, ...member }), statements: [
      requireOpenDay(database, scope.storeId, current.business_date),
      ...(edit ? [guardOperator(database, scope.storeId, memberId, member as Operator)] : []),
      ...(selectedSerial ? [guardedSerial(database, scope.storeId, selectedSerial), serialCounter(database, scope.storeId, serial, now)] : []),
      database.prepare(`UPDATE gift_card_sales SET ${Object.keys(patch).map(column => `${column} = ?`).join(", ")}
        WHERE id = ? AND store_id = ? AND version = ? AND deleted_at ${action === "restore" ? "IS NOT NULL" : "IS NULL"}`)
        .bind(...bindValues(patch), id, scope.storeId, input.version),
      assertOneChanged(database),
      auditRowChange(database, scope.storeId, audit.transactionId, "gift_card_sales", id, current, sale),
      ...audit.statements,
    ] };
  }, async code => {
    if (code === "CLOSING_CHANGED") closed();
    if (selectedSerial && await database.prepare(numberedSale).bind(scope.storeId, selectedSerial).first()) duplicate();
    return reportConflict();
  }, action === "restore" ? 201 : 200));
}

export const updateGiftCardSale = (context: ApiContext) => changeGiftCardSale(context, "update");
export const deleteGiftCardSale = (context: ApiContext) => changeGiftCardSale(context, "delete");
export const restoreGiftCardSale = (context: ApiContext) => changeGiftCardSale(context, "restore");
