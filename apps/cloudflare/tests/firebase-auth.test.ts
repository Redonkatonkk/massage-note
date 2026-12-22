import { X509Certificate, createPublicKey, createVerify } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isFirebaseCredentialRejection } from "../../api/src/auth/firebase-errors.ts";
import { AuthProcessor } from "../src/auth-processor.ts";
import {
  certificateSpki,
  createCustomToken,
  createSessionCookie,
  resetFirebaseAuthCaches,
  revokeRefreshTokens,
  verifyFirebaseJwt,
  verifyIdToken,
  verifySessionCookie,
  type FirebaseJwtKind,
  type ServiceAccount,
} from "../src/firebase-auth.mts";
import {
  TEST_CLIENT_EMAIL,
  TEST_PROJECT_ID,
  rsaKeys,
  sessionClaims,
  signJwt,
} from "./fixtures/firebase-test-keys.ts";

const google = rsaKeys();
const rotated = rsaKeys();
const stranger = rsaKeys();
const serviceKey = rsaKeys();
const certificates = { "key-1": google.certificate, "key-2": rotated.certificate };
const account: ServiceAccount = {
  projectId: TEST_PROJECT_ID,
  clientEmail: TEST_CLIENT_EMAIL,
  privateKey: serviceKey.privateKeyPem,
};
const NOW = 1_800_000_000;

// firebase-admin's own verifiers and custom-token generator, with the key download replaced by the test certificates,
// decide what the old code did. Their module paths are internal, so they are loaded by file name.
const requireFromApi = createRequire(new URL("../../api/package.json", import.meta.url));
const adminLib = dirname(requireFromApi.resolve("firebase-admin"));
const requireAdmin = createRequire(join(adminLib, "index.js"));
type SdkVerifier = {
  verifyJWT(token: string): Promise<{ uid: string }>;
  signatureVerifier: unknown;
};
const { createSessionCookieVerifier, createIdTokenVerifier } = requireAdmin(
  "./auth/token-verifier.js",
) as {
  createSessionCookieVerifier(app: object): SdkVerifier;
  createIdTokenVerifier(app: object): SdkVerifier;
};
const { FirebaseTokenGenerator } = requireAdmin("./auth/token-generator.js") as {
  FirebaseTokenGenerator: new (signer: unknown) => {
    createCustomToken(uid: string): Promise<string>;
  };
};
const { ServiceAccountSigner } = requireAdmin("./utils/crypto-signer.js") as {
  ServiceAccountSigner: new (credential: object) => unknown;
};
const { PublicKeySignatureVerifier } = requireAdmin("./utils/jwt.js") as {
  PublicKeySignatureVerifier: new (fetcher: {
    fetchPublicKeys(): Promise<Record<string, string>>;
  }) => unknown;
};
const sdkVerifiers: Record<FirebaseJwtKind, SdkVerifier> = {
  session: createSessionCookieVerifier({ options: { projectId: TEST_PROJECT_ID } }),
  id: createIdTokenVerifier({ options: { projectId: TEST_PROJECT_ID } }),
};
for (const verifier of Object.values(sdkVerifiers))
  verifier.signatureVerifier = new PublicKeySignatureVerifier({
    fetchPublicKeys: async () => certificates,
  });
const sdk = sdkVerifiers.session;
const sdkTokens = new FirebaseTokenGenerator(
  new ServiceAccountSigner({
    privateKey: serviceKey.privateKeyPem,
    clientEmail: TEST_CLIENT_EMAIL,
  }),
);

interface GoogleState {
  users: { localId: string; disabled?: boolean; validSince?: string | null }[];
  calls: { url: string; init?: RequestInit }[];
  certificateStatus: number;
  lookupStatuses: number[];
  tokenStatus: number;
  /** Google's answer to `:createSessionCookie` when it is not a session. */
  exchangeError: { status: number; message: string } | undefined;
  maxAge: number | undefined;
}
let state: GoogleState;

function fakeGoogle(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  const href = String(url instanceof Request ? url.url : url);
  state.calls.push({ url: href, ...(init && { init }) });
  if (
    href === "https://www.googleapis.com/identitytoolkit/v3/relyingparty/publicKeys" ||
    href ===
      "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
  ) {
    if (state.certificateStatus !== 200)
      return Promise.resolve(
        Response.json({ error: "backend" }, { status: state.certificateStatus }),
      );
    return Promise.resolve(
      Response.json(certificates, {
        headers:
          state.maxAge === undefined
            ? {}
            : { "Cache-Control": `public, max-age=${state.maxAge}, must-revalidate` },
      }),
    );
  }
  if (href === "https://oauth2.googleapis.com/token") {
    if (state.tokenStatus !== 200)
      return Promise.resolve(
        Response.json({ error: "invalid_grant" }, { status: state.tokenStatus }),
      );
    return Promise.resolve(
      Response.json({ access_token: "test-access-token", expires_in: 3599, token_type: "Bearer" }),
    );
  }
  if (
    href === `https://identitytoolkit.googleapis.com/v1/projects/${TEST_PROJECT_ID}/accounts:lookup`
  ) {
    const status = state.lookupStatuses.shift() ?? 200;
    if (status !== 200)
      return Promise.resolve(
        Response.json({ error: { code: status, message: "UNAVAILABLE" } }, { status }),
      );
    const { localId } = JSON.parse(String(init?.body)) as { localId: string[] };
    const users = state.users.filter((user) => localId.includes(user.localId));
    return Promise.resolve(
      Response.json(
        users.length
          ? { kind: "identitytoolkit#GetAccountInfoResponse", users }
          : { kind: "identitytoolkit#GetAccountInfoResponse" },
      ),
    );
  }
  if (
    href ===
    `https://identitytoolkit.googleapis.com/v1/projects/${TEST_PROJECT_ID}:createSessionCookie`
  ) {
    if (state.exchangeError) {
      const { status, message } = state.exchangeError;
      return Promise.resolve(Response.json({ error: { code: status, message } }, { status }));
    }
    const { idToken, validDuration } = JSON.parse(String(init?.body)) as {
      idToken: string;
      validDuration: number;
    };
    return Promise.resolve(
      Response.json({ sessionCookie: `session-for-${idToken.length}-${validDuration}` }),
    );
  }
  if (
    href === `https://identitytoolkit.googleapis.com/v1/projects/${TEST_PROJECT_ID}/accounts:update`
  ) {
    const { localId } = JSON.parse(String(init?.body)) as { localId: string };
    return Promise.resolve(
      Response.json({ kind: "identitytoolkit#SetAccountInfoResponse", localId }),
    );
  }
  if (
    href === `https://identitytoolkit.googleapis.com/v1/projects/${TEST_PROJECT_ID}/accounts:delete`
  ) {
    const { localId } = JSON.parse(String(init?.body)) as { localId: string };
    if (!state.users.some((user) => user.localId === localId))
      return Promise.resolve(
        Response.json({ error: { code: 400, message: "USER_NOT_FOUND" } }, { status: 400 }),
      );
    state.users = state.users.filter((user) => user.localId !== localId);
    return Promise.resolve(Response.json({ kind: "identitytoolkit#DeleteAccountResponse" }));
  }
  return Promise.reject(new Error(`Unexpected request to ${href}`));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
  resetFirebaseAuthCaches();
  state = {
    users: [{ localId: "firebase-user-1" }],
    calls: [],
    certificateStatus: 200,
    lookupStatuses: [],
    tokenStatus: 200,
    exchangeError: undefined,
    maxAge: 21_600,
  };
  vi.stubGlobal("fetch", vi.fn(fakeGoogle));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const header = { alg: "RS256", kid: "key-1", typ: "JWT" };
const claims = sessionClaims(NOW);
const valid = signJwt(header, claims, google.privateKey);

/** Tokens the SDK must accept or reject; each is compared with the SDK below. */
const cases: Record<string, string> = {
  valid: valid,
  "valid, second key": signJwt({ ...header, kid: "key-2" }, claims, rotated.privateKey),
  "no exp claim": signJwt(header, { ...claims, exp: undefined }, google.privateKey),
  "expires next second": signJwt(header, { ...claims, exp: NOW + 1 }, google.privateKey),
  "expires this second": signJwt(header, { ...claims, exp: NOW }, google.privateKey),
  expired: signJwt(header, { ...claims, exp: NOW - 1 }, google.privateKey),
  "exp as text": signJwt(header, { ...claims, exp: String(NOW + 100) }, google.privateKey),
  "not before now": signJwt(header, { ...claims, nbf: NOW }, google.privateKey),
  "not before later": signJwt(header, { ...claims, nbf: NOW + 1 }, google.privateKey),
  "nbf as text": signJwt(header, { ...claims, nbf: String(NOW - 1) }, google.privateKey),
  "wrong audience": signJwt(header, { ...claims, aud: "another-project" }, google.privateKey),
  "audience list": signJwt(header, { ...claims, aud: [TEST_PROJECT_ID] }, google.privateKey),
  "ID-token issuer": signJwt(
    header,
    { ...claims, iss: `https://securetoken.google.com/${TEST_PROJECT_ID}` },
    google.privateKey,
  ),
  "no subject": signJwt(header, { ...claims, sub: undefined }, google.privateKey),
  "empty subject": signJwt(header, { ...claims, sub: "" }, google.privateKey),
  "numeric subject": signJwt(header, { ...claims, sub: 42 }, google.privateKey),
  "128-character subject": signJwt(header, { ...claims, sub: "u".repeat(128) }, google.privateKey),
  "129-character subject": signJwt(header, { ...claims, sub: "u".repeat(129) }, google.privateKey),
  "no kid": signJwt({ alg: "RS256", typ: "JWT" }, claims, google.privateKey),
  "empty kid tries every key": signJwt({ ...header, kid: "" }, claims, rotated.privateKey),
  "empty kid, unknown signer": signJwt({ ...header, kid: "" }, claims, stranger.privateKey),
  "unknown kid": signJwt({ ...header, kid: "key-9" }, claims, google.privateKey),
  "inherited kid": signJwt({ ...header, kid: "toString" }, claims, google.privateKey),
  "kid of the other key": signJwt({ ...header, kid: "key-2" }, claims, google.privateKey),
  "signed by someone else": signJwt(header, claims, stranger.privateKey),
  HS256: signJwt({ ...header, alg: "HS256" }, claims, google.privateKey),
  "RS512 header": signJwt({ ...header, alg: "RS512" }, claims, google.privateKey),
  "alg none": signJwt({ ...header, alg: "none" }, claims, undefined),
  "empty signature": signJwt(header, claims, undefined),
  "tampered payload": `${valid.split(".")[0]}.${Buffer.from(JSON.stringify({ ...claims, sub: "someone-else" })).toString("base64url")}.${valid.split(".")[2]}`,
  "truncated signature": valid.slice(0, -4),
  "padded base64 signature": `${valid}==`,
  "two parts": valid.split(".").slice(0, 2).join("."),
  "four parts": `${valid}.extra`,
  "payload not JSON": `${valid.split(".")[0]}.${Buffer.from("not json").toString("base64url")}.${valid.split(".")[2]}`,
  "payload is an array": signJwt(header, [claims], google.privateKey),
  "header not JSON": `${Buffer.from("{").toString("base64url")}.${valid.split(".").slice(1).join(".")}`,
  empty: "",
};

/** The same token as an ID token: Google's ID-token issuer instead of the session-cookie issuer, re-signed by its signer. */
const asIdToken = (token: string) => {
  const [encodedHeader, encodedPayload, signature] = token.split(".");
  const decode = (part: string | undefined) => {
    try {
      return JSON.parse(Buffer.from(part ?? "", "base64url").toString()) as unknown;
    } catch {
      return undefined;
    }
  };
  const header = decode(encodedHeader);
  const payload = decode(encodedPayload);
  if (
    signature === undefined ||
    !header ||
    typeof header !== "object" ||
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    (payload as { iss?: unknown }).iss !== claims.iss
  )
    return token;
  const idClaims = { ...payload, iss: `https://securetoken.google.com/${TEST_PROJECT_ID}` };
  // RS256 signatures are deterministic, so re-signing with each key finds the signer; a forged signature stays forged.
  const signer = [google, rotated, stranger].find(
    (keys) => signJwt(header, payload, keys.privateKey) === token,
  );
  return signer
    ? signJwt(header, idClaims, signer.privateKey)
    : `${encodedHeader}.${Buffer.from(JSON.stringify(idClaims)).toString("base64url")}.${signature}`;
};

describe.each(["session", "id"] as const)("%s JWT checks match firebase-admin 13.10", (kind) => {
  for (const [name, sessionToken] of Object.entries(cases)) {
    it(name, async () => {
      // As an ID token, the "ID-token issuer" case becomes a session cookie offered in place of an ID token.
      const token =
        kind === "session"
          ? sessionToken
          : name === "ID-token issuer"
            ? valid
            : asIdToken(sessionToken);
      const expected = await sdkVerifiers[kind].verifyJWT(token).then(
        (decoded) => ({ accepted: true as const, uid: decoded.uid }),
        (error: { code?: string }) => ({ accepted: false as const, code: error.code }),
      );
      const actual = await verifyFirebaseJwt(token, TEST_PROJECT_ID, kind).then(
        (decoded) => ({ accepted: true as const, uid: decoded.uid }),
        (error: { code?: string }) => ({ accepted: false as const, code: error.code }),
      );
      // The SDK throws a bare SyntaxError (no code, so it used to answer 503) for a "typ": "JWT" token whose payload is
      // not JSON; such a token is forged, and the replacement rejects it like any other malformed token.
      if (name === "payload not JSON")
        expect(expected).toEqual({ accepted: false, code: undefined });
      else expect(actual).toEqual(expected);
      if (!actual.accepted) expect(isFirebaseCredentialRejection(actual)).toBe(true);
    });
  }

  it("covers both outcomes", async () => {
    const tokens = Object.entries(cases).map(([name, token]) =>
      kind === "session" ? token : name === "ID-token issuer" ? valid : asIdToken(token),
    );
    const outcomes = await Promise.all(
      tokens.map((token) =>
        sdkVerifiers[kind].verifyJWT(token).then(
          () => true,
          () => false,
        ),
      ),
    );
    expect(outcomes.filter(Boolean).length).toBeGreaterThanOrEqual(6);
    expect(outcomes.filter((accepted) => !accepted).length).toBeGreaterThanOrEqual(20);
  });
});

describe("session cookie revocation and user checks", () => {
  it("returns the SDK's decoded claims for an active user", async () => {
    const decoded = await verifySessionCookie(valid, account);
    expect(decoded).toMatchObject({
      uid: "firebase-user-1",
      sub: "firebase-user-1",
      phone_number: "+15555550100",
      auth_time: NOW - 600,
      exp: claims.exp,
    });
    expect(decoded).toEqual({ ...(await sdk.verifyJWT(valid)) });
  });

  it("rejects a disabled, unknown or revoked user and accepts a session signed in the second tokens became valid", async () => {
    state.users = [{ localId: "firebase-user-1", disabled: true }];
    await expect(verifySessionCookie(valid, account)).rejects.toMatchObject({
      code: "auth/user-disabled",
    });
    state.users = [];
    await expect(verifySessionCookie(valid, account)).rejects.toMatchObject({
      code: "auth/user-not-found",
    });
    state.users = [{ localId: "firebase-user-1", validSince: String(NOW - 599) }];
    await expect(verifySessionCookie(valid, account)).rejects.toMatchObject({
      code: "auth/session-cookie-revoked",
    });
    state.users = [{ localId: "firebase-user-1", validSince: String(NOW - 600) }];
    await expect(verifySessionCookie(valid, account)).resolves.toMatchObject({
      uid: "firebase-user-1",
    });
    state.users = [{ localId: "firebase-user-1", validSince: null }];
    await expect(verifySessionCookie(valid, account)).resolves.toMatchObject({
      uid: "firebase-user-1",
    });
    // The SDK compares auth_time * 1000, so a session without auth_time is never treated as revoked.
    state.users = [{ localId: "firebase-user-1", validSince: String(NOW) }];
    await expect(
      verifySessionCookie(
        signJwt(header, { ...claims, auth_time: undefined }, google.privateKey),
        account,
      ),
    ).resolves.toMatchObject({ uid: "firebase-user-1" });
  });

  it("asks Google for the user with a service-account access token from a correctly signed assertion", async () => {
    await verifySessionCookie(valid, account);
    const tokenCall = state.calls.find(
      (call) => call.url === "https://oauth2.googleapis.com/token",
    )!;
    const form = new URLSearchParams(String(tokenCall.init!.body));
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [encodedHeader, encodedPayload, signature] = form.get("assertion")!.split(".");
    expect(
      createVerify("RSA-SHA256")
        .update(`${encodedHeader}.${encodedPayload}`)
        .verify(serviceKey.publicKey, Buffer.from(signature!, "base64url")),
    ).toBe(true);
    expect(JSON.parse(Buffer.from(encodedHeader!, "base64url").toString())).toEqual({
      alg: "RS256",
      typ: "JWT",
    });
    expect(JSON.parse(Buffer.from(encodedPayload!, "base64url").toString())).toEqual({
      iss: TEST_CLIENT_EMAIL,
      aud: "https://oauth2.googleapis.com/token",
      iat: NOW,
      exp: NOW + 3600,
      scope: expect.stringContaining("https://www.googleapis.com/auth/identitytoolkit"),
    });
    const lookup = state.calls.find((call) => call.url.endsWith("/accounts:lookup"))!;
    expect(new Headers(lookup.init!.headers).get("Authorization")).toBe("Bearer test-access-token");
    expect(JSON.parse(String(lookup.init!.body))).toEqual({ localId: ["firebase-user-1"] });
  });

  it("downloads keys and the access token once per isolate and refreshes them when they expire", async () => {
    await verifySessionCookie(valid, account);
    await verifySessionCookie(
      signJwt({ ...header, kid: "key-2" }, claims, rotated.privateKey),
      account,
    );
    const count = (suffix: string) =>
      state.calls.filter((call) => call.url.endsWith(suffix)).length;
    expect([count("/publicKeys"), count("/token"), count("/accounts:lookup")]).toEqual([1, 1, 2]);
    vi.setSystemTime((NOW + 3600) * 1000);
    await verifySessionCookie(
      signJwt(header, sessionClaims(NOW + 3600), google.privateKey),
      account,
    );
    expect([count("/publicKeys"), count("/token")]).toEqual([1, 2]);
    vi.setSystemTime((NOW + 21_600) * 1000);
    await verifySessionCookie(
      signJwt(header, sessionClaims(NOW + 21_600), google.privateKey),
      account,
    );
    expect(count("/publicKeys")).toBe(2);
  });

  it("refetches keys every time when Google sends no max-age, as the SDK does", async () => {
    state.maxAge = undefined;
    await verifySessionCookie(valid, account);
    await verifySessionCookie(valid, account);
    expect(state.calls.filter((call) => call.url.endsWith("/publicKeys"))).toHaveLength(2);
  });

  it("treats Google being unreachable as an outage, never as a rejected session", async () => {
    state.certificateStatus = 500;
    const outage = (await verifySessionCookie(valid, account).catch((error) => error)) as Error;
    expect(isFirebaseCredentialRejection(outage)).toBe(false);
    state.certificateStatus = 200;
    state.tokenStatus = 400;
    expect(
      isFirebaseCredentialRejection(
        await verifySessionCookie(valid, account).catch((error) => error),
      ),
    ).toBe(false);
    state.tokenStatus = 200;
    state.lookupStatuses = [500];
    expect(
      isFirebaseCredentialRejection(
        await verifySessionCookie(valid, account).catch((error) => error),
      ),
    ).toBe(false);
    state.lookupStatuses = [503];
    await expect(verifySessionCookie(valid, account)).resolves.toMatchObject({
      uid: "firebase-user-1",
    });
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Network connection lost"));
    resetFirebaseAuthCaches();
    expect(
      isFirebaseCredentialRejection(
        await verifySessionCookie(valid, account).catch((error) => error),
      ),
    ).toBe(false);
  });

  it("revokes refresh tokens as the SDK does", async () => {
    await revokeRefreshTokens("firebase-user-1", account);
    const update = state.calls.find((call) => call.url.endsWith("/accounts:update"))!;
    expect(JSON.parse(String(update.init!.body))).toEqual({
      localId: "firebase-user-1",
      validSince: NOW,
    });
  });

  it("reads the public key out of an X.509 certificate", () => {
    const certificate = new X509Certificate(google.certificate);
    const der = Buffer.from(google.certificate.replace(/-----[^-]+-----|\s/g, ""), "base64");
    const spki = certificateSpki(new Uint8Array(der));
    expect(
      createPublicKey({ key: Buffer.from(spki), format: "der", type: "spki" }).equals(
        certificate.publicKey,
      ),
    ).toBe(true);
    expect(() => certificateSpki(new Uint8Array(der.subarray(0, 40)))).toThrow();
  });
});

describe("sign-in", () => {
  const idToken = asIdToken(valid);

  it("verifies the ID token with the revocation check and the ID-token error codes", async () => {
    await expect(verifyIdToken(idToken, account)).resolves.toEqual({
      ...(await sdkVerifiers.id.verifyJWT(idToken)),
    });
    await expect(verifyIdToken(valid, account)).rejects.toMatchObject({
      code: "auth/argument-error",
    });
    state.users = [{ localId: "firebase-user-1", validSince: String(NOW) }];
    await expect(verifyIdToken(idToken, account)).rejects.toMatchObject({
      code: "auth/id-token-revoked",
    });
    expect(
      state.calls.some(
        (call) =>
          call.url ===
          "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com",
      ),
    ).toBe(true);
  });

  it("exchanges the ID token for a two-week session cookie and refuses lifetimes Firebase does not accept", async () => {
    await expect(createSessionCookie(idToken, 14 * 24 * 3600 * 1000, account)).resolves.toBe(
      `session-for-${idToken.length}-1209600`,
    );
    const exchange = state.calls.find((call) => call.url.endsWith(":createSessionCookie"))!;
    expect(JSON.parse(String(exchange.init!.body))).toEqual({ idToken, validDuration: 1_209_600 });
    expect(new Headers(exchange.init!.headers).get("Authorization")).toBe(
      "Bearer test-access-token",
    );
    await expect(
      createSessionCookie(idToken, 14 * 24 * 3600 * 1000 + 1000, account),
    ).rejects.toMatchObject({ code: "auth/invalid-session-cookie-duration" });
    await expect(createSessionCookie(idToken, 299_999, account)).rejects.toMatchObject({
      code: "auth/invalid-session-cookie-duration",
    });
    await expect(createSessionCookie("", 300_000, account)).rejects.toMatchObject({
      code: "auth/invalid-id-token",
    });
  });

  it("signs the same custom token as firebase-admin", async () => {
    for (const uid of ["fixture-uid", "用户-1", "u".repeat(128)]) {
      expect(await createCustomToken(uid, account)).toBe(await sdkTokens.createCustomToken(uid));
    }
    for (const uid of ["", "u".repeat(129)]) {
      await expect(createCustomToken(uid, account)).rejects.toMatchObject({
        code: "auth/argument-error",
      });
      // The SDK throws these synchronously; the old route caught both kinds the same way.
      await expect(
        Promise.resolve().then(() => sdkTokens.createCustomToken(uid)),
      ).rejects.toMatchObject({ code: "auth/argument-error" });
    }
    expect(state.calls).toHaveLength(0);
  });
});

describe("auth processor session routes", () => {
  const processor = () =>
    new AuthProcessor({} as DurableObjectState, {
      FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
      FIREBASE_CLIENT_EMAIL: TEST_CLIENT_EMAIL,
      FIREBASE_PRIVATE_KEY: serviceKey.privateKeyPem.replace(/\n/g, "\\n"),
    });
  const call = (target: AuthProcessor, path: string, value: string) =>
    target.fetch(
      new Request(`https://auth.internal${path}`, {
        method: "POST",
        body: JSON.stringify({ value }),
      }),
    );

  it("answers a valid session with its identity, a rejected one with 401 and an outage with 503", async () => {
    const auth = processor();
    const ok = await call(auth, "/verify-session", valid);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      uid: "firebase-user-1",
      phone: "+15555550100",
      authTime: NOW - 600,
      expiresAt: claims.exp,
    });
    const expired = await call(auth, "/verify-session", cases.expired!);
    expect([expired.status, ((await expired.json()) as { code: string }).code]).toEqual([
      401,
      "INVALID_SESSION",
    ]);
    state.lookupStatuses = [500];
    const outage = await call(
      auth,
      "/verify-session",
      signJwt(header, { ...claims, iat: NOW - 1 }, google.privateKey),
    );
    expect([outage.status, ((await outage.json()) as { code: string }).code]).toEqual([
      503,
      "AUTH_UNAVAILABLE",
    ]);
  });

  it("revokes the session's user and drops its cached verification", async () => {
    const auth = processor();
    expect((await call(auth, "/verify-session", valid)).status).toBe(200);
    const revoked = await call(auth, "/revoke", valid);
    expect(revoked.status).toBe(200);
    expect(state.calls.filter((call) => call.url.endsWith("/accounts:update"))).toHaveLength(1);
    state.users = [{ localId: "firebase-user-1", validSince: String(NOW) }];
    expect((await call(auth, "/verify-session", valid)).status).toBe(401);
  });

  it("revokes and deletes a Firebase user for DELETE /me, and reports a failed deletion", async () => {
    const auth = processor();
    const deleted = await call(auth, "/delete-user", "firebase-user-1");
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: true, revoked: true });
    const order = state.calls.map((call) => call.url).filter((url) => url.includes("/accounts:"));
    expect(order.map((url) => url.slice(url.lastIndexOf("/")))).toEqual([
      "/accounts:update",
      "/accounts:delete",
    ]);
    expect(
      JSON.parse(
        String(state.calls.find((call) => call.url.endsWith("/accounts:delete"))!.init!.body),
      ),
    ).toEqual({ localId: "firebase-user-1" });
    const missing = await call(auth, "/delete-user", "firebase-user-1");
    expect([missing.status, ((await missing.json()) as { code: string }).code]).toEqual([
      503,
      "FIREBASE_USER_DELETE_FAILED",
    ]);
  });

  it("signs in with an ID token or a custom token and answers failures as before", async () => {
    const auth = processor();
    const created = await call(auth, "/create-session", asIdToken(valid));
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({
      cookie: expect.stringMatching(/^session-for-/),
      identity: { uid: "firebase-user-1", phone: "+15555550100" },
    });
    const forged = await call(auth, "/create-session", valid);
    expect([forged.status, ((await forged.json()) as { code: string }).code]).toEqual([
      401,
      "INVALID_FIREBASE_TOKEN",
    ]);
    const custom = await call(auth, "/custom-token", "fixture-uid");
    expect(await custom.json()).toEqual({
      customToken: await sdkTokens.createCustomToken("fixture-uid"),
    });
    const invalid = await call(auth, "/custom-token", "");
    expect([invalid.status, ((await invalid.json()) as { code: string }).code]).toEqual([
      503,
      "PASSWORD_LOGIN_UNAVAILABLE",
    ]);
  });

  // The iOS App renews its session silently and signs out on a 401, so only a refused credential may answer one.
  it.each<[string, Partial<GoogleState>]>([
    ["the access token", { tokenStatus: 500 }],
    ["the public keys", { certificateStatus: 503 }],
    ["the user lookup", { lookupStatuses: [503, 503] }],
    ["the exchange", { exchangeError: { status: 503, message: "UNAVAILABLE" } }],
    ["an unknown reason", { exchangeError: { status: 400, message: "QUOTA_EXCEEDED" } }],
  ])("answers a sign-in with 503 while Google fails at %s", async (_step, failure) => {
    Object.assign(state, failure);
    const response = await call(processor(), "/create-session", asIdToken(valid));
    expect([response.status, ((await response.json()) as { code: string }).code]).toEqual([
      503,
      "AUTH_UNAVAILABLE",
    ]);
  });

  it.each([
    "INVALID_ID_TOKEN",
    "INVALID_ID_TOKEN : Token issued in the past.",
    "TOKEN_EXPIRED",
    "USER_DISABLED",
    "USER_NOT_FOUND",
  ])("answers a sign-in with 401 when Google refuses the ID token itself: %s", async (message) => {
    state.exchangeError = { status: 400, message };
    const response = await call(processor(), "/create-session", asIdToken(valid));
    expect([response.status, ((await response.json()) as { code: string }).code]).toEqual([
      401,
      "INVALID_FIREBASE_TOKEN",
    ]);
  });

  it("answers a sign-in with 401 for a disabled, unknown or revoked user", async () => {
    for (const users of [
      [{ localId: "firebase-user-1", disabled: true }],
      [],
      [{ localId: "firebase-user-1", validSince: String(NOW) }],
    ]) {
      state.users = users;
      const response = await call(processor(), "/create-session", asIdToken(valid));
      expect([response.status, ((await response.json()) as { code: string }).code]).toEqual([
        401,
        "INVALID_FIREBASE_TOKEN",
      ]);
    }
  });

  it("never verifies against the Auth emulator or without a service account", async () => {
    const unconfigured = new AuthProcessor({} as DurableObjectState, {
      FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
    });
    expect((await call(unconfigured, "/verify-session", valid)).status).toBe(503);
    const emulated = new AuthProcessor({} as DurableObjectState, {
      FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
      FIREBASE_CLIENT_EMAIL: TEST_CLIENT_EMAIL,
      FIREBASE_PRIVATE_KEY: serviceKey.privateKeyPem,
      FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
    });
    for (const path of ["/verify-session", "/revoke", "/create-session", "/custom-token"]) {
      expect((await call(emulated, path, valid)).status, path).toBe(503);
      expect((await call(unconfigured, path, valid)).status, path).toBe(503);
    }
    expect(state.calls).toHaveLength(0);
  });
});
