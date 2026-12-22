import { ApiHttpError } from "./api-http.mts";

/**
 * Cloudflare Workers Free allows 50 D1 queries per invocation (one `batch()` is one query). A store chat turn runs
 * several model steps and invokes other routes in-process, so it counts its own queries and stops before the platform
 * limit would abort the invocation half way. `reserved` queries stay available for recording the turn's outcome.
 */
export const freePlanD1Queries = 50;

export class D1QueryBudget {
  used = 0;

  constructor(readonly limit: number) {}

  get remaining() {
    return this.limit - this.used;
  }

  use() {
    if (this.used >= this.limit) {
      throw new ApiHttpError(
        503,
        "AI_QUERY_BUDGET_EXHAUSTED",
        "本轮读取的数据过多，请缩小查询或操作范围",
      );
    }
    this.used++;
  }
}

class CountedStatement {
  constructor(
    readonly inner: D1PreparedStatement,
    private readonly budget: D1QueryBudget,
  ) {}

  bind(...values: unknown[]) {
    return new CountedStatement(this.inner.bind(...values), this.budget);
  }

  async first(column?: string) {
    this.budget.use();
    return column === undefined ? this.inner.first() : this.inner.first(column);
  }

  async run() {
    this.budget.use();
    return this.inner.run();
  }

  async all() {
    this.budget.use();
    return this.inner.all();
  }

  async raw(options?: { columnNames?: boolean }) {
    this.budget.use();
    return options?.columnNames ? this.inner.raw({ columnNames: true }) : this.inner.raw();
  }
}

function unwrap(statement: D1PreparedStatement) {
  return statement instanceof CountedStatement ? statement.inner : statement;
}

/** A D1 binding that counts each statement execution and each batch against `budget`. */
export function countedDatabase(database: D1Database, budget: D1QueryBudget): D1Database {
  const counted = {
    prepare: (query: string) =>
      new CountedStatement(database.prepare(query), budget) as unknown as D1PreparedStatement,
    batch: async <T = unknown,>(statements: D1PreparedStatement[]) => {
      budget.use();
      return database.batch<T>(statements.map(unwrap));
    },
    exec: async (query: string) => {
      budget.use();
      return database.exec(query);
    },
    withSession: () => {
      throw new Error("D1 sessions are not available to store chat actions");
    },
  };
  return counted as unknown as D1Database;
}
