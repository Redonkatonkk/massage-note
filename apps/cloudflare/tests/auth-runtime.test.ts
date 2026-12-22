import { generateKeyPairSync, scryptSync, verify } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_dev, type Unstable_DevWorker } from "wrangler";

const entry = fileURLToPath(new URL("./fixtures/auth-runtime.mts", import.meta.url));
const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
let runtime: Unstable_DevWorker | undefined;
let directory: string | undefined;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "massage-note-auth-runtime-"));
  const config = join(directory, "wrangler.json");
  await writeFile(
    config,
    JSON.stringify({
      name: "massage-note-auth-fixture",
      main: entry,
      compatibility_date: "2026-12-15",
      durable_objects: { bindings: [{ name: "AUTH_PROCESSOR", class_name: "AuthProcessor" }] },
      migrations: [{ tag: "v1", new_sqlite_classes: ["AuthProcessor"] }],
      send_metrics: false,
    }),
  );
  runtime = await unstable_dev(entry, {
    config,
    local: true,
    persist: false,
    envFiles: [],
    ip: "127.0.0.1",
    logLevel: "error",
    vars: {
      FIREBASE_PROJECT_ID: "massage-note-auth-test",
      FIREBASE_CLIENT_EMAIL: "fixture@massage-note-auth-test.iam.gserviceaccount.com",
      FIREBASE_PRIVATE_KEY: privateKey,
    },
    experimental: {
      disableExperimentalWarning: true,
      disableDevRegistry: true,
      watch: false,
      showInteractiveDevSession: false,
      forceLocal: true,
    },
  });
}, 20_000);

afterAll(async () => {
  await runtime?.stop();
  if (directory) await rm(directory, { recursive: true, force: true });
});

function request(path: string, value: string, digest?: string) {
  return runtime!.fetch(path, {
    method: "POST",
    body: JSON.stringify({ value, ...(digest && { digest }) }),
  });
}

describe("auth processor in workerd", () => {
  it("verifies existing Node scrypt digests and generates compatible digests", async () => {
    const salt = Buffer.alloc(16, 9);
    const value = "test-legacy-pass";
    const encoded = `scrypt-v1$${salt.toString("base64url")}$${scryptSync(value, salt, 64).toString("base64url")}`;
    expect(await (await request("/compare", value, encoded)).json()).toEqual({ valid: true });
    expect(await (await request("/compare", "wrong-match", encoded)).json()).toEqual({
      valid: false,
    });
    const { digest } = (await (await request("/hash", value)).json()) as { digest: string };
    const [, freshSalt, checksum] = digest.split("$");
    expect(checksum).toBe(
      scryptSync(value, Buffer.from(freshSalt!, "base64url"), 64).toString("base64url"),
    );
  });

  it("signs a valid RS256 custom token with the service account key", async () => {
    const response = await request("/custom-token", "fixture-uid");
    const result = (await response.json()) as { customToken?: string; code?: string };
    expect(result.code).toBeUndefined();
    const [header, payload, signature] = result.customToken!.split(".");
    expect(
      verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature!, "base64url"),
      ),
    ).toBe(true);
    expect(JSON.parse(Buffer.from(payload!, "base64url").toString())).toMatchObject({
      uid: "fixture-uid",
      iss: "fixture@massage-note-auth-test.iam.gserviceaccount.com",
    });
  });

  it("rejects an unsigned session cookie instead of treating it as an emulator identity", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
    const claims = Buffer.from(
      JSON.stringify({
        sub: "fixture-uid",
        aud: "massage-note-auth-test",
        iss: "https://session.firebase.google.com/massage-note-auth-test",
      }),
    ).toString("base64url");
    const response = await request("/verify-session", `${header}.${claims}.`);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "INVALID_SESSION" });
  });
});
