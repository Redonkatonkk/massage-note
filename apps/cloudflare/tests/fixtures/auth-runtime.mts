import { AuthProcessor } from "../../src/auth-processor.ts";

export { AuthProcessor };

export default {
  fetch(request: Request, env: { AUTH_PROCESSOR: DurableObjectNamespace }) {
    return env.AUTH_PROCESSOR.getByName("test").fetch(request);
  },
};
