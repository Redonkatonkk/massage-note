import { workBotAvailability } from "../../api/src/work-bot/work-bot-availability.ts";
import {
  formatWorkBotMoney,
  formatWorkBotTime,
  workBotDateRangeFrom,
  WorkBotRequestError,
} from "../../api/src/work-bot/work-bot-values.ts";
import { normalizeDisplayName } from "../../api/src/stores/display-name.ts";
import type { WorkBotParsedIntent } from "../../../packages/contracts/src/work-bot.ts";
import { hasStoreCapability, type StoreRole } from "../../../packages/domain/src/permission.ts";
import { centTotal, readCentTotal } from "./d1-values.mts";
import {
  botError,
  type BotInput,
  type BotReply,
  type BotSession,
  type BotStore,
} from "./work-bot-d1.mts";
import { requireBoundMember } from "./work-bot-members.mts";
import { workBotUpcomingStartMs } from "../../api/src/work-bot/work-bot-start-time.ts";

type Row = Record<string, unknown>;
type QueryIntent = Extract<WorkBotParsedIntent, { kind: "QUERY" }>;
type BoardIntent = Extract<WorkBotParsedIntent, { kind: "BOARD" }>;

export interface BoardMember {
  id: string;
  displayName: string;
  workRecords: { endAt: Date | null }[];
}

/** A work record the current request is about to create, so the reply can show the board as it will be after commit. */
export interface PendingStart {
  membershipId: string;
  displayName: string;
  businessDate: string;
  startAt: Date;
  endAt: Date;
}

const eligibleMember = `m.store_id = ? AND m.status = 'ACTIVE' AND m.deleted_at IS NULL AND m.is_service_provider = 1
  AND (m.user_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id AND u.status = 'ACTIVE'))`;

/** NAS `boardMembers`: visible members of today's board and their ongoing or imminent services. */
export async function boardMembers(
  session: BotSession,
  store: BotStore,
  now: Date,
  pending?: PendingStart,
): Promise<BoardMember[]> {
  const { database } = session;
  const today = session.businessDate(now, store.timezone);
  const instant = now.toISOString();
  // A start announced for the coming hour already takes the employee off the free list.
  const startsBy = new Date(now.getTime() + workBotUpcomingStartMs);
  const lastDate = session.businessDate(startsBy, store.timezone);
  const [members, records, pendingRow] = await database.batch<Row>([
    database
      .prepare(
        `SELECT m.id, m.display_name FROM store_memberships m WHERE ${eligibleMember}
      AND EXISTS (SELECT 1 FROM daily_employee_rows r JOIN daily_boards b ON b.id = r.board_id
        WHERE r.membership_id = m.id AND r.store_id = ? AND r.is_hidden = 0 AND b.store_id = ? AND b.business_date = ?)
      ORDER BY m.display_name, m.id`,
      )
      .bind(store.id, store.id, store.id, today),
    database
      .prepare(
        `SELECT employee_membership_id, end_at FROM work_records
         WHERE store_id = ? AND deleted_at IS NULL AND status IN ('PENDING_PAYMENT', 'CONFIRMED')
           AND end_at > ? AND start_at <= ?
         UNION ALL
         SELECT employee_membership_id, end_at FROM work_records
         WHERE store_id = ? AND deleted_at IS NULL AND status IN ('PENDING_PAYMENT', 'CONFIRMED')
           AND end_at IS NULL AND business_date BETWEEN ? AND ? AND start_at <= ?`,
      )
      .bind(
        store.id,
        instant,
        startsBy.toISOString(),
        store.id,
        today,
        lastDate,
        startsBy.toISOString(),
      ),
    database
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM daily_employee_rows r JOIN daily_boards b ON b.id = r.board_id
        WHERE r.membership_id = m.id AND b.store_id = ? AND b.business_date = ?) AS hasRow
      FROM store_memberships m WHERE ${eligibleMember} AND m.id = ?`,
      )
      .bind(store.id, today, store.id, pending?.membershipId ?? null),
  ]);
  const list: BoardMember[] = members!.results.map((row) => ({
    id: row.id as string,
    displayName: row.display_name as string,
    workRecords: [],
  }));
  const eligible = pendingRow!.results[0];
  if (pending && pending.businessDate === today && eligible && !eligible.hasRow) {
    // The new board row is created in the same batch as the record, exactly as NAS `ensureBoardRow` does.
    list.push({ id: pending.membershipId, displayName: pending.displayName, workRecords: [] });
    list.sort((left, right) =>
      left.displayName < right.displayName
        ? -1
        : left.displayName > right.displayName
          ? 1
          : left.id < right.id
            ? -1
            : left.id > right.id
              ? 1
              : 0,
    );
  }
  const byId = new Map(list.map((member) => [member.id, member]));
  for (const record of records!.results) {
    byId
      .get(record.employee_membership_id as string)
      ?.workRecords.push({ endAt: record.end_at ? new Date(record.end_at as string) : null });
  }
  if (pending && pending.startAt <= startsBy && pending.endAt > now)
    byId.get(pending.membershipId)?.workRecords.push({ endAt: pending.endAt });
  return list;
}

export async function board(
  session: BotSession,
  input: BotInput,
  intent: BoardIntent,
  persist = true,
): Promise<BotReply> {
  const bound = await requireBoundMember(session, input, intent);
  if ("reply" in bound)
    return persist ? session.persist(input, intent, bound.reply, bound.group) : bound.reply;
  const { store } = bound.group;
  const now = session.deviceNow();
  const members = await boardMembers(session, store, now);
  const result = {
    outcome: "WORK_BOARD",
    reply: workBotAvailability(members, now, store.timezone, intent.view, intent.memberName),
  };
  return persist ? session.persist(input, intent, result, bound.group) : result;
}

function queryFilter(
  store: BotStore,
  intent: QueryIntent,
  range: { from: string; to: string },
  target: string | undefined,
) {
  const clauses = ["r.store_id = ?", "r.business_date >= ?", "r.business_date <= ?"];
  const args: unknown[] = [store.id, range.from, range.to];
  if (target) {
    clauses.push("r.employee_membership_id = ?");
    args.push(target);
  }
  if (intent.recordId) {
    clauses.push("r.id = ?");
    args.push(intent.recordId);
  }
  clauses.push(intent.status === "DELETED" ? "r.deleted_at IS NOT NULL" : "r.deleted_at IS NULL");
  if (intent.status && !["ALL", "DELETED"].includes(intent.status)) {
    clauses.push("r.status = ?");
    args.push(intent.status);
  } else clauses.push(intent.status ? "r.status <> 'PLACEHOLDER'" : "r.status = 'CONFIRMED'");
  if (intent.highlightedOnly) clauses.push("r.is_highlighted = 1");
  return { where: clauses.join(" AND "), args };
}

const sums = [
  centTotal("r.discounted_fee_performance_cents", "discounted"),
  centTotal("r.discount_total_cents", "discount"),
  centTotal("r.total_tip_cents", "tip"),
  centTotal("r.actual_service_collected_cents", "collected"),
].join(", ");

export async function queryWork(
  session: BotSession,
  input: BotInput,
  intent: QueryIntent,
  persist = true,
): Promise<BotReply> {
  const bound = await requireBoundMember(session, input, intent);
  if ("reply" in bound)
    return persist ? session.persist(input, intent, bound.reply, bound.group) : bound.reply;
  const { group, binding } = bound;
  if (!binding.verifiedAt) {
    const reply = {
      outcome: "VERIFICATION_REQUIRED",
      reply:
        "请店主或经理在网页「记工机器人 → 微信群绑定」核实此微信身份并开启数据访问，再查询账目。",
    };
    return persist ? session.persist(input, intent, reply, group) : reply;
  }
  const { database } = session;
  const member = (await database
    .prepare("SELECT id, role, display_name FROM store_memberships WHERE id = ?")
    .bind(binding.membershipId)
    .first<Row>())!;
  const store = group.store;
  let range: ReturnType<typeof workBotDateRangeFrom>;
  try {
    range = workBotDateRangeFrom(intent, session.businessDate(new Date(), store.timezone));
  } catch (error) {
    if (error instanceof WorkBotRequestError) throw botError(400, error.response);
    throw error;
  }
  const storeAccess = hasStoreCapability(member.role as StoreRole, "FINANCE_READ_STORE");
  let target = storeAccess ? undefined : (member.id as string);
  if (intent.memberName) {
    const { results } = await database
      .prepare(
        "SELECT id FROM store_memberships WHERE store_id = ? AND display_name_normalized = ?",
      )
      .bind(store.id, normalizeDisplayName(intent.memberName))
      .all<Row>();
    if (results.length !== 1) throw botError(400, "员工姓名不唯一，请使用完整姓名");
    target = results[0]!.id as string;
    if (!storeAccess && target !== member.id) throw botError(403, "普通员工只能查询自己的历史财务");
  }
  const { where, args } = queryFilter(store, intent, range, target);
  const page = intent.page ?? 1,
    size = 20;
  const money = (amount: bigint) => formatWorkBotMoney(amount);
  const grouped = intent.groupBy === "DAY" || intent.groupBy === "EMPLOYEE";
  const groupColumn = intent.groupBy === "DAY" ? "r.business_date" : "r.employee_membership_id";
  const selected = `WITH selected AS (SELECT r.id FROM work_records r WHERE ${where}
    ORDER BY r.business_date, r.start_at, r.id LIMIT ? OFFSET ?)`;
  const [totals, ...rest] = await database.batch<Row>([
    database.prepare(`SELECT ${sums} FROM work_records r WHERE ${where}`).bind(...args),
    ...(grouped
      ? [
          database
            .prepare(
              `SELECT ${groupColumn} AS groupKey, COUNT(*) AS count, ${sums} FROM work_records r WHERE ${where}
        GROUP BY ${groupColumn} ORDER BY ${groupColumn}`,
            )
            .bind(...args),
          database
            .prepare("SELECT id, display_name FROM store_memberships WHERE store_id = ?")
            .bind(store.id),
        ]
      : [
          database
            .prepare(`SELECT COUNT(*) AS count FROM work_records r WHERE ${where}`)
            .bind(...args),
          database
            .prepare(
              `${selected} SELECT r.id, r.business_date, r.start_at, r.is_highlighted, r.status,
        CAST(r.discounted_fee_performance_cents AS TEXT) AS discounted, CAST(r.discount_total_cents AS TEXT) AS discount,
        CAST(r.addon_total_cents AS TEXT) AS addon, CAST(r.actual_service_collected_cents AS TEXT) AS collected,
        CAST(r.total_tip_cents AS TEXT) AS tip, m.display_name, s.short_name
        FROM selected x JOIN work_records r ON r.id = x.id JOIN store_memberships m ON m.id = r.employee_membership_id
        LEFT JOIN work_record_service_snapshots s ON s.work_record_id = r.id ORDER BY r.business_date, r.start_at, r.id`,
            )
            .bind(...args, size, (page - 1) * size),
          database
            .prepare(
              `${selected} SELECT d.work_record_id, d.name FROM work_record_discount_snapshots d JOIN selected x ON x.id = d.work_record_id
        ORDER BY d.position, d.id`,
            )
            .bind(...args, size, (page - 1) * size),
          database
            .prepare(
              `${selected} SELECT a.work_record_id, a.name FROM work_record_addon_snapshots a JOIN selected x ON x.id = a.work_record_id
        ORDER BY a.position, a.id`,
            )
            .bind(...args, size, (page - 1) * size),
        ]),
  ]);
  const total = totals!.results[0] ?? {};
  let lines: string[], count: number;
  if (grouped) {
    const rows = rest[0]!.results;
    const names = new Map(rest[1]!.results.map((row) => [row.id, row.display_name as string]));
    count = rows.length;
    lines = rows
      .slice((page - 1) * size, page * size)
      .map(
        (row) =>
          `${intent.groupBy === "DAY" ? row.groupKey : (names.get(row.groupKey) ?? row.groupKey)}｜${row.count} 笔｜折后大费 ${money(readCentTotal(row, "discounted"))}｜折扣 ${money(readCentTotal(row, "discount"))}｜小费 ${money(readCentTotal(row, "tip"))}`,
      );
  } else {
    count = Number(rest[0]!.results[0]!.count);
    const named = (rows: Row[]) => {
      const map = new Map<unknown, string[]>();
      for (const row of rows)
        map.set(row.work_record_id, [...(map.get(row.work_record_id) ?? []), row.name as string]);
      return map;
    };
    const discounts = named(rest[2]!.results);
    const addons = named(rest[3]!.results);
    const cents = (value: unknown) => (value === null ? 0n : BigInt(value as string));
    lines = rest[1]!.results.map(
      (row) =>
        `${row.business_date} ${formatWorkBotTime(new Date(row.start_at as string), store.timezone)}｜${row.display_name}｜${row.short_name ?? "项目缺失"}${row.is_highlighted ? " ★高亮" : ""}｜${row.status === "CONFIRMED" ? "已付款" : "待付款"}\n折后大费 ${money(cents(row.discounted))}｜折扣 ${money(cents(row.discount))}｜加项 ${money(cents(row.addon))}｜实收 ${row.collected === null ? "未收款" : money(cents(row.collected))}｜小费 ${money(cents(row.tip))}\n折扣项：${discounts.get(row.id)?.join("、") || "无"}；加项：${addons.get(row.id)?.join("、") || "无"}\n编号 ${row.id}`,
    );
  }
  const pages = Math.max(1, Math.ceil(count / size));
  const result = {
    outcome: "WORK_QUERY",
    reply: `${store.name} · ${storeAccess && !intent.memberName ? "全店" : (intent.memberName ?? member.display_name)}\n营业日 ${range.from} 至 ${range.to}（${store.timezone}；${intent.status ?? "CONFIRMED"}）\n${lines.join("\n\n") || "本页没有记录"}\n\n全范围折后大费合计 ${money(readCentTotal(total, "discounted"))}；折扣 ${money(readCentTotal(total, "discount"))}；实收 ${money(readCentTotal(total, "collected"))}；小费 ${money(readCentTotal(total, "tip"))}\n共 ${count} ${intent.groupBy && intent.groupBy !== "RECORD" ? "组" : "笔"}，第 ${page}/${pages} 页${page < pages ? "。更多请重复查询并注明第 " + (page + 1) + " 页。" : "。"}`,
  };
  return persist ? session.persist(input, intent, result, group) : result;
}
