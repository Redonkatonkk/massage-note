import worker from "../../src/worker.ts";

export {
  ApiRateLimit,
  AuthProcessor,
  ClosingScheduler,
  DispatchScheduler,
  StoreRealtime,
} from "../../src/worker.ts";

type Env = Parameters<typeof worker.fetch>[1];

/**
 * The production Worker with the session check and rate limiter answered in-process, for `cpu-budget.test.ts`: both
 * are Durable Object calls whose CPU is billed to the Durable Object, not to the Worker request being measured.
 */
export default {
  fetch(
    request: Request,
    env: Env & { CPU_BUDGET_UID: string; CPU_BUDGET_ISOLATE?: string },
    execution: ExecutionContext,
  ) {
    // Lets the test see that a reload has reached the runtime, without running any Worker code.
    if (request.url.endsWith("/__cpu-budget/isolate"))
      return new Response(env.CPU_BUDGET_ISOLATE ?? "");
    const uid = env.CPU_BUDGET_UID;
    return worker.fetch(
      request,
      {
        ...env,
        RATE_LIMIT: {
          getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
        },
        AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
        REALTIME: undefined,
      } as unknown as Env,
      execution,
    );
  },
} satisfies ExportedHandler<Env & { CPU_BUDGET_UID: string; CPU_BUDGET_ISOLATE?: string }>;
