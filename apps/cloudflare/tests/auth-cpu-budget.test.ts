import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_startWorker } from "wrangler";
import {
  openInspector,
  requestMilliseconds,
  type Profile,
  type StartedWorker,
} from "./fixtures/cpu-profile.ts";
import {
  TEST_CLIENT_EMAIL,
  TEST_PROJECT_ID,
  rsaKeys,
  sessionClaims,
  signJwt,
} from "./fixtures/firebase-test-keys.ts";

// CPU of the AuthProcessor Durable Object's session check, logout and sign-in on a fresh isolate, the way `cpu-budget.test.ts` measures
// Worker routes (workerd, new isolate per round, V8 CPU profile over the inspector). Google's endpoints are answered
// in-process; waiting for them costs no CPU in production either.
//
//   CLOUDFLARE_CPU_AUTH=1 pnpm exec vitest run --config vitest.cloudflare.config.ts --reporter=default apps/cloudflare/tests/auth-cpu-budget.test.ts
//
// Measure on an otherwise idle machine: other load inflates the samples.
const enabled = Boolean(process.env.CLOUDFLARE_CPU_AUTH);
const budgetMs = Number(process.env.CLOUDFLARE_CPU_BUDGET_MS ?? 8);
const rounds = Number(process.env.CLOUDFLARE_CPU_ROUNDS ?? 5);
const gapMs = 250;
const entry = fileURLToPath(new URL("./fixtures/auth-cpu-entry.mts", import.meta.url));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!enabled)("AuthProcessor session check CPU on a fresh isolate", () => {
  const google = rsaKeys();
  const service = rsaKeys();
  let directory = "";
  let worker: StartedWorker;
  let origin = "";
  let isolate = 0;
  const vars = () => ({
    FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
    FIREBASE_CLIENT_EMAIL: TEST_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY: service.privateKeyPem,
    CPU_AUTH_CERTIFICATE: google.certificate,
    CPU_BUDGET_ISOLATE: String(isolate),
  });
  const bindings = () =>
    Object.fromEntries(
      Object.entries(vars()).map(([name, value]) => [name, { type: "plain_text" as const, value }]),
    );
  const cookie = (uid: string) =>
    signJwt(
      { alg: "RS256", kid: "cpu-key", typ: "JWT" },
      sessionClaims(undefined, uid),
      google.privateKey,
    );
  const idToken = (uid: string) =>
    signJwt(
      { alg: "RS256", kid: "cpu-key", typ: "JWT" },
      {
        ...sessionClaims(undefined, uid),
        iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      },
      google.privateKey,
    );

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "massage-note-auth-cpu-"));
    const config = join(directory, "wrangler.json");
    await writeFile(
      config,
      JSON.stringify({
        name: "massage-note-auth-cpu",
        main: entry,
        compatibility_date: "2026-12-15",
        durable_objects: { bindings: [{ name: "AUTH_PROCESSOR", class_name: "AuthProcessor" }] },
        migrations: [{ tag: "v1", new_sqlite_classes: ["AuthProcessor"] }],
      }),
    );
    worker = await unstable_startWorker({
      config,
      entrypoint: entry,
      bindings: bindings(),
      dev: {
        persist: directory,
        server: { port: 0 },
        inspector: { port: 0 },
        watch: false,
        logLevel: "none",
      },
    });
    await worker.ready;
    origin = (await worker.url).origin;
  }, 180_000);
  afterAll(async () => {
    await worker?.dispose();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  /** Runs the requests in a fresh isolate and returns their statuses and CPU milliseconds. */
  async function measure(requests: { path: string; value: string }[]) {
    isolate += 1;
    await worker.patchConfig({ bindings: bindings() });
    await worker.ready;
    for (
      let attempt = 0;
      (await fetch(`${origin}/__cpu-budget/isolate`).then((response) => response.text())) !==
      String(isolate);
      attempt += 1
    ) {
      if (attempt > 100) throw new Error("The Worker did not reload");
      await pause(100);
    }
    const inspector = await openInspector((await worker.inspectorUrl)!);
    try {
      await inspector.send("Profiler.enable");
      await inspector.send("Profiler.setSamplingInterval", { interval: 50 });
      await inspector.send("Profiler.start");
      const started = performance.now();
      await pause(gapMs * 2);
      const statuses: number[] = [];
      const starts: number[] = [];
      for (const { path, value } of requests) {
        starts.push(performance.now() - started);
        const response = await fetch(`${origin}${path}`, {
          method: "POST",
          body: JSON.stringify({ value }),
        });
        statuses.push(response.status);
        await response.arrayBuffer();
        await pause(gapMs * 2);
      }
      const { profile } = await inspector.send<{ profile: Profile }>("Profiler.stop");
      return { statuses, ms: requestMilliseconds(profile, starts, gapMs) };
    } finally {
      inspector.close();
    }
  }

  it("keeps the first session check, logout and sign-in of an isolate within the budget", async () => {
    const scenarios: Record<string, () => { path: string; value: string }[]> = {
      // A cold check (keys, access token, lookup), another user's check (cached keys and token), a cached session.
      "verify-session": () => {
        const first = cookie("cpu-user-1");
        return [
          { path: "/verify-session", value: first },
          { path: "/verify-session", value: cookie("cpu-user-2") },
          { path: "/verify-session", value: first },
        ];
      },
      "revoke (logout)": () => [{ path: "/revoke", value: cookie("cpu-user-3") }],
      "create-session (sign-in)": () => [{ path: "/create-session", value: idToken("cpu-user-4") }],
      "custom-token (password sign-in)": () => [{ path: "/custom-token", value: "cpu-user-5" }],
    };
    const results: Record<string, { statuses: number[]; runs: number[][] }> = {};
    for (const [name, requests] of Object.entries(scenarios)) {
      const result: { statuses: number[]; runs: number[][] } = (results[name] = {
        statuses: [],
        runs: [],
      });
      for (let round = 0; round < rounds; round += 1) {
        const measured = await measure(requests());
        if (process.env.CPU_DEBUG)
          console.log(
            name,
            measured.statuses.join(","),
            measured.ms.map((ms) => ms.toFixed(2)).join(" "),
          );
        result.statuses.push(...measured.statuses);
        measured.ms.forEach((ms, index) => (result.runs[index] ??= []).push(ms));
      }
    }
    const median = (values: number[]) =>
      [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
    console.table(
      Object.fromEntries(
        Object.entries(results).map(([name, result]) => [
          name,
          {
            status: [...new Set(result.statuses)].join(","),
            ...Object.fromEntries(
              result.runs.map((runs, index) => [
                `#${index + 1} ms`,
                `${median(runs).toFixed(1)} (${Math.min(...runs).toFixed(1)}–${Math.max(...runs).toFixed(1)})`,
              ]),
            ),
          },
        ]),
      ),
    );
    for (const [name, result] of Object.entries(results)) {
      for (const status of result.statuses) expect(status, name).toBe(200);
      result.runs.forEach((runs, index) =>
        expect(median(runs), `${name} request #${index + 1}`).toBeLessThan(budgetMs),
      );
    }
  }, 600_000);
});
