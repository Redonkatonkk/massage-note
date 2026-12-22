import { AuthProcessor } from "../../src/auth-processor.ts";

export { AuthProcessor };

interface Env {
  AUTH_PROCESSOR: DurableObjectNamespace;
  CPU_AUTH_CERTIFICATE: string;
  CPU_BUDGET_ISOLATE?: string;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_CLIENT_EMAIL: string;
  FIREBASE_PRIVATE_KEY: string;
}

/**
 * The AuthProcessor Durable Object for `auth-cpu-budget.test.ts`, with Google's key, token, user and session-cookie
 * endpoints answered in-process (waiting for them costs no CPU) so a test key can sign the cookies and ID tokens.
 */
let certificate = "";
const googleFetch = globalThis.fetch;
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (
    url === "https://www.googleapis.com/identitytoolkit/v3/relyingparty/publicKeys" ||
    url ===
      "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
  ) {
    return Response.json(
      { "cpu-key": certificate },
      { headers: { "Cache-Control": "public, max-age=21600" } },
    );
  }
  if (url === "https://oauth2.googleapis.com/token")
    return Response.json({ access_token: "cpu-access-token", expires_in: 3599 });
  if (url.endsWith("/accounts:lookup")) {
    const { localId } = JSON.parse(String(init?.body)) as { localId: string[] };
    return Response.json({ users: [{ localId: localId[0], validSince: "1700000000" }] });
  }
  if (url.endsWith(":createSessionCookie"))
    return Response.json({ sessionCookie: "cpu-session-cookie" });
  if (url.endsWith("/accounts:update"))
    return Response.json({
      localId: (JSON.parse(String(init?.body)) as { localId: string }).localId,
    });
  return googleFetch(input, init);
};

export default {
  async fetch(request: Request, env: Env) {
    // Lets the test see that a reload has reached the runtime, without running any measured code.
    if (request.url.endsWith("/__cpu-budget/isolate"))
      return new Response(env.CPU_BUDGET_ISOLATE ?? "");
    certificate = env.CPU_AUTH_CERTIFICATE;
    return env.AUTH_PROCESSOR.getByName("auth-cpu").fetch(request);
  },
} satisfies ExportedHandler<Env>;
