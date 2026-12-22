import { createHash } from "node:crypto";
import {
  dailySnapshotLink,
  deliverySnapshotToken,
  employeeClosingText,
} from "../../api/src/finance/closing-text.ts";
import { isE164Phone } from "../../api/src/finance/delivery-recipient.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  DAILY_SNAPSHOT_TTL_MS,
  dailySnapshotMonthToDateSchema,
  prepareClosingTextSchema,
  publicDailySnapshotSchema,
} from "../../../packages/contracts/src/daily-snapshot.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import {
  agentRead,
  agentWrite,
  authenticateDeliveryAgent,
  DeliveryChanged,
  invalidDeliveryLease,
  jobLease,
} from "./delivery-agent.mts";
import { writeEpoch } from "./identity-d1.mts";
import { readPriorSnapshotEarnings } from "./snapshot-month.mts";
import { assertOneChanged } from "./store-command.mts";

const prepareJob = `WITH job AS (SELECT * FROM employee_closing_deliveries WHERE ${jobLease})
  SELECT d.business_date, d.membership_id, d.locale, d.recipient_phone_e164, d.dispatch_started_at, d.snapshot_json, s.timezone,
    COALESCE(m.closing_delivery_phone_e164, u.phone_e164) AS phone,
    (s.status = 'ACTIVE' AND s.deleted_at IS NULL AND m.store_id = d.store_id AND m.status = 'ACTIVE' AND m.deleted_at IS NULL
      AND m.closing_delivery_enabled = 1 AND (d.closing_id IS NULL OR c.status = 'CLOSED')) AS eligible,
    COALESCE(f.version, 0) AS financial_version, sh.token_hash, sh.expires_at,
    json_array(d.updated_at, d.dispatch_started_at, d.recipient_phone_e164, d.business_date, d.membership_id, d.locale, s.status, s.deleted_at,
      s.timezone, c.status, m.store_id, m.status, m.deleted_at, m.closing_delivery_enabled,
      COALESCE(m.closing_delivery_phone_e164, u.phone_e164)) AS fingerprint
  FROM job d JOIN stores s ON s.id = d.store_id JOIN store_memberships m ON m.id = d.membership_id
  LEFT JOIN users u ON u.id = m.user_id LEFT JOIN business_day_closings c ON c.id = d.closing_id AND c.store_id = d.store_id
  LEFT JOIN store_financial_versions f ON f.store_id = d.store_id
  LEFT JOIN employee_daily_snapshot_shares sh ON sh.delivery_id = d.id`;

interface TextJob {
  business_date: string;
  membership_id: string;
  locale: string;
  recipient_phone_e164: string;
  dispatch_started_at: string | null;
  snapshot_json: string;
  timezone: string;
  phone: string | null;
  eligible: number;
  financial_version: number;
  token_hash: string | null;
  expires_at: string | null;
  fingerprint: string;
}

function linkFor(context: ApiContext, token: string) {
  try {
    const origin = new URL(context.request.url).origin;
    return dailySnapshotLink(token, context.webOrigin ?? origin, origin.startsWith("http://"));
  } catch {
    throw new ApiHttpError(503, "DAILY_SNAPSHOT_ORIGIN_INVALID", "快照网页地址配置无效");
  }
}

export async function prepareClosingJobText(context: ApiContext) {
  const input = validate(prepareClosingTextSchema.safeParse(await readForm(context.request)));
  const id = validate(uuidSchema.safeParse(context.params.deliveryId));
  const { database } = context;
  const agent = await authenticateDeliveryAgent(context);
  const epoch = await writeEpoch(database);
  const token = deliverySnapshotToken(agent.token, id);
  const hash = createHash("sha256").update(token).digest("hex");

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const lease = () => [agent.storeId, id, input.leaseToken, new Date().toISOString()];
    const [selected] = await agentRead<TextJob>(database, agent, [
      database.prepare(prepareJob).bind(...lease()),
    ]);
    const job = selected?.results[0] ?? invalidDeliveryLease();
    if (job.dispatch_started_at)
      throw new ApiHttpError(409, "DISPATCH_ALREADY_STARTED", "已开始发送，请核对送达状态");
    const now = new Date();
    const today = businessDateFor({ startAt: now, timezone: job.timezone });
    const guard = (validateFinance = false) =>
      database
        .prepare(
          `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
      SELECT 1 FROM (${prepareJob}) WHERE fingerprint = ? ${validateFinance ? "AND financial_version = ?" : ""}))`,
        )
        .bind(...lease(), job.fingerprint, ...(validateFinance ? [job.financial_version] : []));
    try {
      if (
        !job.eligible ||
        !isE164Phone(job.phone) ||
        job.phone !== job.recipient_phone_e164 ||
        job.business_date > today
      ) {
        await agentWrite(
          database,
          agent,
          [
            guard(),
            database
              .prepare(
                `UPDATE employee_closing_deliveries SET status = 'CANCELLED', lease_token = NULL, lease_expires_at = NULL,
            last_error_code = 'SNAPSHOT_RECIPIENT_UNAVAILABLE', last_error = '接收资格、号码或营业日已变化，请核对后重新发送', updated_at = ?
            WHERE ${jobLease}`,
              )
              .bind(now.toISOString(), ...lease()),
            assertOneChanged(database),
          ],
          epoch,
        );
        return apiResponse({ authorized: false }, 201);
      }
      const link = linkFor(context, token);
      const stored = JSON.parse(job.snapshot_json) as { monthToDate?: unknown };
      const parsed = publicDailySnapshotSchema.safeParse(stored);
      if (!parsed.success)
        throw new ApiHttpError(
          404,
          "DAILY_SNAPSHOT_UNAVAILABLE",
          "快照链接已过期或不可用，请联系店铺重新发送",
        );
      const snapshot = parsed.data;
      if (
        job.token_hash &&
        (job.token_hash !== hash || !job.expires_at || job.expires_at <= now.toISOString())
      ) {
        throw new ApiHttpError(
          409,
          "DAILY_SNAPSHOT_PREPARE_EXPIRED",
          "此任务原链接无法再次发送，请重新排队补发",
        );
      }
      const savedMonth = dailySnapshotMonthToDateSchema.safeParse(stored.monthToDate);
      const fallback = !job.token_hash && !savedMonth.success;
      const monthToDate = job.token_hash
        ? null
        : savedMonth.success
          ? savedMonth.data
          : (
              await readPriorSnapshotEarnings(database, agent.storeId, job.business_date, [
                job.membership_id,
              ])
            )(job.membership_id, snapshot.employee);
      await agentWrite(
        database,
        agent,
        [
          guard(fallback),
          ...(monthToDate
            ? [
                database
                  .prepare(
                    `INSERT INTO employee_daily_snapshot_shares (delivery_id, token_hash, expires_at, month_to_date_json)
          VALUES (?, ?, ?, ?) ON CONFLICT(delivery_id) DO NOTHING`,
                  )
                  .bind(
                    id,
                    hash,
                    new Date(now.getTime() + DAILY_SNAPSHOT_TTL_MS).toISOString(),
                    JSON.stringify(monthToDate),
                  ),
              ]
            : []),
          database
            .prepare(
              `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
          SELECT 1 FROM employee_daily_snapshot_shares WHERE delivery_id = ? AND token_hash = ? AND expires_at > ?))`,
            )
            .bind(id, hash, new Date().toISOString()),
        ],
        epoch,
      );
      return apiResponse(
        {
          authorized: true,
          text: employeeClosingText(snapshot, job.business_date, job.locale, link),
        },
        201,
      );
    } catch (error) {
      if (!(error instanceof DeliveryChanged)) throw error;
    }
  }
  return invalidDeliveryLease();
}
