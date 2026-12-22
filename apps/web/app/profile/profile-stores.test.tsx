// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../../lib/api";
import type { MeResponse, MembershipSummary } from "../../lib/types";
import { ProfilePageClient } from "./profile-page-client";

vi.mock("../../lib/api", () => ({
  apiRequest: vi.fn(),
  errorMessage: (error: Error) => error.message,
}));
vi.mock("../app-nav", () => ({
  Workspace: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("../../lib/demo-mode", () => ({
  // JSDOM can follow a fragment without leaving the mounted document.
  appHref: (path: string) => (path.startsWith("/?store=new-") ? path.replace("/?", "#") : path),
}));

const current: MembershipSummary = {
  id: "existing-member",
  displayName: "Lina",
  role: "EMPLOYEE",
  isServiceProvider: true,
  store: {
    id: "existing-store",
    name: "Harbor Massage",
    storeCode: "123456",
    status: "ACTIVE",
    timezone: "America/New_York",
    businessCutoffLocal: "00:00",
  },
};
const profile: MeResponse = {
  id: "person",
  phoneE164: "+16465550124",
  firstName: "Lina",
  lastName: "Chen",
  status: "ACTIVE",
  needsProfile: false,
  hasPassword: true,
  memberships: [current],
};
const target = { id: "new-store", name: "West Side Massage", storeCode: "065321" };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(apiRequest).mockReset().mockResolvedValueOnce(profile);
  window.history.replaceState(null, "", "/profile");
  window.localStorage.setItem("massage_note_store_id", current.store.id);
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = true;
      },
    },
    close: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = false;
      },
    },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  window.localStorage.clear();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  vi.unstubAllGlobals();
});

async function openForm(entry: string) {
  const button = [
    ...host.querySelectorAll<HTMLButtonElement>("button[aria-haspopup='dialog']"),
  ].find((item) => item.textContent?.includes(entry));
  expect(button).toBeDefined();
  await act(async () => button!.click());
  const form = host.querySelector<HTMLFormElement>("dialog[open] form");
  expect(form).not.toBeNull();
  return form!;
}

function fill(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("store access from an account with an existing membership", () => {
  it("lets an employee create another store and opens the new workspace", async () => {
    vi.mocked(apiRequest).mockResolvedValueOnce({ store: target });
    await act(async () => root.render(<ProfilePageClient />));

    expect(host.querySelector(".profile-current-store")?.textContent).toContain(current.store.name);
    expect(host.querySelector(".profile-current-store")?.textContent).toContain("员工");
    const form = await openForm("创建新店");
    await act(async () => {
      fill(form.querySelector("input[maxlength='100']")!, target.name);
      fill(form.querySelector("input[inputmode='numeric']")!, target.storeCode);
    });
    await act(async () => form.requestSubmit());

    expect(apiRequest).toHaveBeenLastCalledWith(
      "/stores",
      expect.objectContaining({
        method: "POST",
        idempotent: true,
        body: expect.objectContaining({
          storeCode: target.storeCode,
          name: target.name,
          globalCommissionBps: 5000,
        }),
      }),
    );
    expect(window.location.hash).toBe("#store=new-store");
  });

  it("confirms the store by code, keeps the current store while waiting, and lists an approved store", async () => {
    const approved = { ...current, id: "new-member", store: { ...current.store, ...target } };
    vi.mocked(apiRequest)
      .mockResolvedValueOnce(target)
      .mockResolvedValueOnce({ autoMatched: false })
      .mockResolvedValueOnce({ ...profile, memberships: [current, approved] });
    await act(async () => root.render(<ProfilePageClient />));
    const form = await openForm("加入已有店铺");
    await act(async () => fill(form.querySelector("input")!, target.storeCode));
    await act(async () => form.requestSubmit());

    expect(apiRequest).toHaveBeenLastCalledWith("/stores/resolve-code/065321");
    expect(form.textContent).toContain(target.name);
    expect(form.querySelector("input")?.value).toBe("Lina");
    await act(async () => form.requestSubmit());

    expect(apiRequest).toHaveBeenLastCalledWith("/stores/new-store/join-requests", {
      method: "POST",
      body: { displayName: "Lina" },
    });
    expect(host.querySelector("dialog[open]")).toBeNull();
    expect(host.querySelector(".profile-store-requests")?.textContent).toContain(target.name);
    expect(window.location.hash).toBe("");

    await act(async () =>
      host.querySelector<HTMLButtonElement>(".profile-store-requests button")!.click(),
    );
    expect(host.querySelector(".profile-store-requests")).toBeNull();
    expect(host.querySelector(".profile-other-store")?.getAttribute("href")).toBe(
      "#store=new-store",
    );
    expect(host.querySelector(".profile-current-store a")?.getAttribute("href")).toBe(
      "/?store=existing-store",
    );
  });

  it("keeps a failed lookup editable and enters the store after an automatic match", async () => {
    vi.mocked(apiRequest)
      .mockRejectedValueOnce(new Error("没有找到这个店铺代码"))
      .mockResolvedValueOnce(target)
      .mockResolvedValueOnce({ autoMatched: true });
    await act(async () => root.render(<ProfilePageClient />));
    const form = await openForm("加入已有店铺");
    await act(async () => fill(form.querySelector("input")!, "000000"));
    await act(async () => form.requestSubmit());
    expect(form.querySelector("[role='alert']")?.textContent).toBe("没有找到这个店铺代码");
    await act(async () => fill(form.querySelector("input")!, target.storeCode));
    await act(async () => form.requestSubmit());
    await act(async () => form.requestSubmit());
    expect(window.location.hash).toBe("#store=new-store");
    expect(host.querySelector(".profile-store-requests")).toBeNull();
  });
});
