import { createCashAdjustmentSchema } from "../../../packages/contracts/src/board.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import { assertOneChanged, executeStoreCommand } from "./store-command.mts";
import { requireStoreCapability } from "./store-scope.mts";

export async function createCashAdjustment(context: ApiContext) {
  const scope = await requireStoreCapability(context, "CASH_SETTLEMENT_MANAGE");
  const input = validate(createCashAdjustmentSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  return executeStoreCommand(
    context,
    scope,
    "cash-adjustments",
    input,
    201,
    async (now) => {
      const store = await database
        .prepare("SELECT version, timezone, cash_settlement_enabled FROM stores WHERE id = ?")
        .bind(scope.storeId)
        .first<{ version: number; timezone: string; cash_settlement_enabled: number }>();
      const businessDate = businessDateFor({
        startAt: now,
        timezone: store?.timezone ?? scope.timezone,
      });
      if (input.businessDate !== businessDate)
        throw new ApiHttpError(
          409,
          "CASH_ADJUSTMENT_DATE_CHANGED",
          "现金变动只能记入店铺当前营业日，请刷新后重试",
        );
      if (!store?.cash_settlement_enabled)
        throw new ApiHttpError(409, "CASH_SETTLEMENT_DISABLED", "请先开启店内现金结算");
      const id = crypto.randomUUID();
      const body = { id, businessDate, amountCents: input.amountCents, note: input.note || null };
      const audit = auditMutation(context, scope, {
        action: "cash_adjustment.created",
        entityType: "cash_adjustment",
        entityId: id,
        businessDate,
        now,
        before: null,
        after: body,
      });
      return {
        versionScope: `cash-adjustment:${id}`,
        expectedVersion: 0,
        body,
        statements: [
          database
            .prepare(
              `INSERT INTO cash_adjustments (id, store_id, business_date, amount_cents, note, created_at)
            SELECT ?, id, ?, ?, ?, ? FROM stores WHERE id = ? AND version = ? AND cash_settlement_enabled = 1`,
            )
            .bind(id, businessDate, body.amountCents, body.note, now, scope.storeId, store.version),
          assertOneChanged(database),
          ...audit.statements,
        ],
      };
    },
    () => {
      throw new ApiHttpError(409, "STORE_VERSION_CONFLICT", "店铺设置已经变化，请刷新后重试");
    },
  );
}
