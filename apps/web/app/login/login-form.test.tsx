// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LoginForm } from "./login-form";

const firebase = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock("firebase/auth", () => ({
  RecaptchaVerifier: vi.fn(),
  signInWithPhoneNumber: vi.fn(),
  signInWithCustomToken: firebase.signIn,
}));
vi.mock("../../lib/firebase-client", () => ({
  firebaseAuth: () => ({ authStateReady: async () => undefined, currentUser: null }),
}));
vi.mock("../../lib/api", () => ({ apiBase: "/api" }));

type Call = { url: string; body?: unknown };
let calls: Call[];
let csrfTokens: number;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  calls = [];
  csrfTokens = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, ...(init?.body ? { body: JSON.parse(init.body as string) } : {}) });
      if (url === "/api/auth/csrf") return json({ csrfToken: `csrf-${++csrfTokens}` });
      if (url === "/api/auth/account-status") return json({ exists: true, hasPassword: true }, 201);
      if (url === "/api/auth/password") {
        const { password } = JSON.parse(init!.body as string) as { password: string };
        return password === "correct-password"
          ? json({ customToken: "custom" }, 201)
          : json({ code: "INVALID_PHONE_OR_PASSWORD", messageZh: "手机号码或密码不正确" }, 401);
      }
      if (url === "/api/auth/session") return json({ authenticated: true }, 201);
      throw new Error(`Unexpected ${url}`);
    }),
  );
  vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  firebase.signIn.mockReset();
});

async function input(selector: string, value: string) {
  const field = host.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const click = (text: string) =>
  act(async () => {
    [...host.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === text)!
      .click();
  });

it("reads the CSRF token while the password and Firebase sign-in run, and never carries it into a later attempt", async () => {
  await act(async () => root.render(<LoginForm />));
  await input("#phone-number", "4701234567");
  await click("登录");
  expect(calls.map((call) => call.url)).toEqual(["/api/auth/account-status"]);

  // A wrong password drops its prefetched token: another login tab may replace the shared CSRF cookie before the next try.
  await input("#login-password", "wrong-password");
  await click("密码登录");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("手机号码或密码不正确");

  let finishSignIn!: () => void;
  firebase.signIn.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishSignIn = () => resolve({ user: { getIdToken: async () => "id-token" } });
      }),
  );
  await input("#login-password", "correct-password");
  await click("密码登录");
  // The CSRF read already finished before Firebase sign-in did.
  expect(calls.map((call) => call.url)).toEqual([
    "/api/auth/account-status",
    "/api/auth/csrf",
    "/api/auth/password",
    "/api/auth/csrf",
    "/api/auth/password",
  ]);
  await act(async () => finishSignIn());
  expect(calls.at(-1)).toEqual({
    url: "/api/auth/session",
    body: { idToken: "id-token", csrfToken: "csrf-2" },
  });
  expect(csrfTokens).toBe(2);
  expect(window.location.assign).toHaveBeenCalledOnce();
});
