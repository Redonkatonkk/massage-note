// @vitest-environment jsdom
import { act, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { DecisionProvider } from "../app/decision-dialog";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as demoClient from "./client";

vi.stubEnv("NEXT_PUBLIC_PORTFOLIO_DEMO", "true");
vi.stubEnv("NEXT_PUBLIC_APP_BASE_PATH", "/massage-note");

beforeAll(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("public demo routes", () => {
  const cases: Array<[string, string, () => Promise<ComponentType>]> = [
    ["/", ".board-overview", async () => (await import("../app/massage-note-app")).MassageNoteApp],
    ...["summary", "analytics", "closing", "expenses", "giftCards", "payroll"].map(
      (tab) =>
        [
          `/finance/?tab=${tab}`,
          ".finance-shell",
          async () => (await import("../app/finance/finance-page-client")).FinancePageClient,
        ] as [string, string, () => Promise<ComponentType>],
    ),
    ...["store", "members", "catalog", "recovery", "audit"].map(
      (tab) =>
        [
          `/manage/?tab=${tab}`,
          ".manage-shell",
          async () => (await import("../app/manage/page")).default,
        ] as [string, string, () => Promise<ComponentType>],
    ),
    [
      "/manage/?tab=work-bot",
      ".manage-shell",
      async () => (await import("../app/manage/page")).default,
    ],
    [
      "/profile/",
      ".profile-shell",
      async () => (await import("../app/profile/profile-page-client")).ProfilePageClient,
    ],
    [
      "/assistant/",
      ".assistant-shell",
      async () => (await import("../app/assistant/assistant-page-client")).AssistantPageClient,
    ],
  ];
  it.each(cases)(
    "renders %s without live requests or missing initial fixtures",
    async (path, selector, load) => {
      window.history.replaceState(null, "", `/massage-note${path}`);
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Live network is forbidden in the demo"));
      const demoRequestSpy = vi.spyOn(demoClient, "demoRequest");
      const Page = await load();
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      try {
        await act(async () => {
          root.render(
            <DecisionProvider>
              <Page />
            </DecisionProvider>,
          );
        });
        for (let i = 0; i < 200 && !host.querySelector(selector); i++)
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));
          });
        for (let i = 0; i < 10; i++)
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 5));
          });
        expect(host.querySelector(selector), host.textContent ?? "").not.toBeNull();
        expect(host.textContent).not.toContain("outside the demo snapshot");
        expect(host.textContent).not.toContain("read-only");
        expect(fetchSpy).not.toHaveBeenCalled();
        if (path.startsWith("/manage/")) {
          expect(demoRequestSpy.mock.calls.map(([url]) => url)).not.toContainEqual(
            expect.stringMatching(/\/work-bot(?:\?|$)/),
          );
        }
        if (path === "/manage/?tab=work-bot") {
          expect(host.querySelector("h1")?.textContent).toBe("店铺设置");
          expect(host.querySelector(".work-bot-panel")).toBeNull();
        }
        for (const anchor of host.querySelectorAll<HTMLAnchorElement>('a[href^="/"]'))
          expect(anchor.getAttribute("href")).toMatch(/^\/massage-note\//);
      } finally {
        await act(async () => root.unmount());
        host.remove();
        fetchSpy.mockRestore();
        demoRequestSpy.mockRestore();
      }
    },
  );
});
