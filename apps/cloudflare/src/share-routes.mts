import { createHash } from "node:crypto";
import { employeeSettlementShareTokenSchema } from "../../../packages/contracts/src/employee-settlement.ts";
import { apiResponse, ApiHttpError, validate, type ApiContext } from "./api-http.mts";

export async function readEmployeeSettlementShare(context: ApiContext) {
  const token = validate(employeeSettlementShareTokenSchema.safeParse(context.params.token));
  const hash = createHash("sha256").update(token).digest("hex");
  const row = await context.database
    .prepare(
      `
    SELECT sh.snapshot_json AS snapshot, sh.created_at AS createdAt, sh.expires_at AS expiresAt
    FROM employee_settlement_shares sh JOIN stores s ON s.id = sh.store_id
    WHERE sh.token_hash = ? AND sh.expires_at > ? AND s.status = 'ACTIVE' AND s.deleted_at IS NULL
  `,
    )
    .bind(hash, new Date().toISOString())
    .first<{ snapshot: string; createdAt: string; expiresAt: string }>();
  if (!row)
    throw new ApiHttpError(
      404,
      "SETTLEMENT_SHARE_UNAVAILABLE",
      "分享链接已过期或不存在，请联系发送人重新生成",
    );
  return apiResponse({ ...row, snapshot: JSON.parse(row.snapshot) }, 200);
}
