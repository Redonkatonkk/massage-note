import worker from "../../src/worker.ts";
import { warmupReport } from "../../src/startup-warmup.mts";

export {
  ApiRateLimit,
  AuthProcessor,
  ClosingScheduler,
  DispatchScheduler,
  StoreRealtime,
} from "../../src/worker.ts";

/** The production Worker, plus the startup warm-up report of its isolate, for `startup-warmup.test.ts`. */
export default {
  fetch(request: Request, env: never, execution: ExecutionContext) {
    if (new URL(request.url).pathname === "/__startup-warmup")
      return Response.json(warmupReport() ?? { error: "no warm-up ran" });
    return worker.fetch(request, env, execution);
  },
};
