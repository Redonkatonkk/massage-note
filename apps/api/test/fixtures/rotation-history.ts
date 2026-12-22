// Long, seeded store histories for checking that the bounded rotation history reads give the same ranking as the
// whole history. Both backends insert the same fixture: the Worker into D1, the NAS API into PostgreSQL.

export type EmploymentType = "FULL_TIME" | "PART_TIME";
export interface FixtureMember {
  id: string;
  name: string;
  type: EmploymentType;
  joinedAt: string;
  status: "ACTIVE" | "INACTIVE";
  /** Belongs to another store; the Worker leaves its rows out, Prisma keeps them. */
  foreign?: true;
}
export interface FixtureRow {
  id: string;
  membershipId: string;
  position: number;
  hidden: boolean;
  createdAt: string;
}
export interface FixtureBoard {
  id: string;
  date: string;
  /** JSON values; `undefined` is SQL NULL. */
  override?: unknown;
  order?: unknown;
  explanation?: unknown;
  rows: FixtureRow[];
}
export interface FixtureLeave {
  id: string;
  date: string;
  membershipId: string;
  action: "board.row_removed" | "board.row_hidden";
  /** none, undone directly, undone through its transaction, or marked undone in its own after JSON. */
  undo: "none" | "direct" | "transaction" | "flag";
}
export interface RotationFixture {
  members: FixtureMember[];
  boards: FixtureBoard[];
  leaves: FixtureLeave[];
  first: string;
  last: string;
}

export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/**
 * A store's history over `days` days from `first`: anchors (valid and malformed), closed days (empty or only hidden
 * rows), missing days, v3, older, first-to-last and invalid explanations, queue snapshots, staff joining and leaving,
 * hidden rows, short and long full-time leave with undone leave, and a leave that never returns.
 */
export function rotationFixture(
  seed: number,
  { days = 300, first = "2025-01-01" } = {},
): RotationFixture {
  const random = seededRandom(seed);
  const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)]!;
  const shuffle = <T>(items: T[]) => {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [copy[index], copy[other]] = [copy[other]!, copy[index]!];
    }
    return copy;
  };
  const uuid = () => {
    const hex = Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16));
    hex[12] = "4";
    hex[16] = "89ab"[Math.floor(random() * 4)]!;
    const text = hex.join("");
    return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
  };
  const last = addDays(first, days - 1);
  const member = (
    name: string,
    type: EmploymentType,
    joinDay = 0,
    extra: Partial<FixtureMember> = {},
  ): FixtureMember => ({
    id: uuid(),
    name,
    type,
    joinedAt: `${addDays(first, joinDay)}T00:00:00.000Z`,
    status: "ACTIVE",
    ...extra,
  });
  const members = [
    member("F1", "FULL_TIME"),
    member("F2", "FULL_TIME"),
    member("F3", "FULL_TIME"),
    member("F4", "FULL_TIME"),
    member("F5", "FULL_TIME", Math.floor(days * 0.4)),
    member("F6", "FULL_TIME", 0, { status: "INACTIVE" }),
    member("P1", "PART_TIME"),
    member("P2", "PART_TIME"),
    member("P3", "PART_TIME", Math.floor(days * 0.6)),
    member("X1", "FULL_TIME", 0, { foreign: true }),
  ];
  const byName = (name: string) => members.find((item) => item.name === name)!;
  // F6 goes on leave and never comes back; F4 takes a long leave and returns near the end.
  const departure = Math.floor(days * 0.5);
  const away = new Map<string, number>([[byName("F4").id, Math.floor(days * 0.3)]]);
  const awayUntil = new Map<string, number>([[byName("F4").id, days - 6]]);
  const boards: FixtureBoard[] = [];
  const leaves: FixtureLeave[] = [];
  const leave = (date: string, membershipId: string) => {
    const roll = random();
    leaves.push({
      id: uuid(),
      date,
      membershipId,
      action: random() < 0.7 ? "board.row_removed" : "board.row_hidden",
      undo: roll < 0.08 ? "direct" : roll < 0.12 ? "transaction" : roll < 0.16 ? "flag" : "none",
    });
  };
  for (let day = 0; day < days; day++) {
    const date = addDays(first, day);
    const own = members.filter(
      (item) =>
        !item.foreign &&
        item.joinedAt.slice(0, 10) <= date &&
        !(item.name === "F6" && day >= departure),
    );
    const fullTime = own.filter((item) => item.type === "FULL_TIME");
    for (const item of fullTime) {
      if (away.get(item.id) === day) leave(date, item.id);
      else if (!awayUntil.has(item.id) && item.name !== "F6" && random() < 0.006) {
        away.set(item.id, day);
        awayUntil.set(item.id, day + 20 + Math.floor(random() * 50));
        leave(date, item.id);
      }
    }
    if (day === departure) leave(date, byName("F6").id);
    const absent = (item: FixtureMember) =>
      (away.get(item.id) ?? Infinity) <= day && day < (awayUntil.get(item.id) ?? -Infinity);
    for (const [id, until] of awayUntil)
      if (until === day) {
        away.delete(id);
        awayUntil.delete(id);
      }
    // Missing days block the walk; a leave recorded on one has no board to count on.
    if (day > 0 && day < days - 3 && random() < 0.015) {
      if (random() < 0.4) leave(date, pick(fullTime).id);
      continue;
    }
    const closed = random() < 0.08;
    const attending = closed
      ? []
      : shuffle(
          own.filter((item) => !absent(item) && random() < (item.type === "FULL_TIME" ? 0.8 : 0.5)),
        );
    const hidden = own.filter(
      (item) => !attending.includes(item) && random() < (closed ? 0.3 : 0.1),
    );
    const foreign = !closed && random() < 0.05 ? [byName("X1")] : [];
    const created = `${date}T09:00:00.000Z`;
    const rows: FixtureRow[] = [...attending, ...foreign, ...hidden].map((item, index) => ({
      id: uuid(),
      membershipId: item.id,
      position: random() < 0.1 && index > 0 ? index : index + 1,
      hidden: hidden.includes(item),
      createdAt: created,
    }));
    const visible = attending;
    for (const item of fullTime) {
      if (!visible.includes(item) && !absent(item) && random() < 0.08) leave(date, item.id);
      else if (visible.includes(item) && random() < 0.02) leave(date, item.id); // Restored the same day.
    }
    const queue = () =>
      shuffle(
        fullTime
          .filter((item) => item.status === "ACTIVE" || day < departure)
          .map((item) => item.id),
      );
    const anchorRoll = random();
    const override =
      anchorRoll < 0.035
        ? queue()
        : anchorRoll < 0.04
          ? [...queue(), uuid()]
          : anchorRoll < 0.045
            ? queue().slice(1)
            : anchorRoll < 0.05
              ? pick<unknown>([
                  [fullTime[0]!.id, fullTime[0]!.id],
                  [1, 2],
                  "order",
                  {},
                  null,
                  ["x", 3],
                ])
              : undefined;
    const entry = (item: FixtureMember, index: number) => ({
      membershipId: item.id,
      displayName: item.name,
      employmentType:
        random() < 0.1 ? (item.type === "FULL_TIME" ? "PART_TIME" : "FULL_TIME") : item.type,
      lastPosition: null,
      lastBusinessDate: null,
      generatedPosition: index + 1,
      ties: [],
    });
    const explanationRoll = random();
    const explanation =
      !visible.length && random() < 0.7
        ? undefined
        : explanationRoll < 0.6
          ? {
              schemaVersion: 3,
              generatedAt: created,
              fullTimeOrder: queue(),
              entries: [...visible, ...foreign].map(entry),
            }
          : explanationRoll < 0.7
            ? {
                schemaVersion: pick([1, 2]),
                generatedAt: created,
                entries: [...visible, ...foreign].map(entry),
              }
            : explanationRoll < 0.75
              ? { schemaVersion: 3, entries: "broken" }
              : explanationRoll < 0.8
                ? {
                    ruleId: "FIRST_TO_LAST_ROTATION",
                    schemaVersion: 5,
                    generatedAt: created,
                    referenceHead: null,
                    entries: visible.map((item, index) => ({
                      membershipId: item.id,
                      displayName: item.name,
                      lastPosition: null,
                      lastBusinessDate: null,
                      generatedPosition: index + 1,
                    })),
                  }
                : undefined;
    const order = random() < 0.5 ? queue() : random() < 0.1 ? "not an order" : undefined;
    boards.push({
      id: uuid(),
      date,
      rows,
      ...(override !== undefined && { override }),
      ...(order !== undefined && { order }),
      ...(explanation !== undefined && { explanation }),
    });
  }
  return { members, boards, leaves, first, last };
}
