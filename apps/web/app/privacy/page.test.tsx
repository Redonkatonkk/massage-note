import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { DAILY_SNAPSHOT_TTL_MS, EMPLOYEE_SETTLEMENT_SHARE_TTL_MS } from "@massage-note/contracts";
import { translateText } from "../../lib/i18n";
import PrivacyPage, { metadata } from "./page";

const han = /\p{Script=Han}/u;

function renderPage() {
  return new JSDOM(renderToStaticMarkup(<PrivacyPage />)).window.document;
}

function section(document: Document, id: string) {
  const element = document.querySelector(`section[aria-labelledby="${id}"]`);
  if (!element) throw new Error(`missing section ${id}`);
  return element;
}

const terms = (element: Element) =>
  Array.from(element.querySelectorAll("dt"), (term) => term.textContent);
const paragraphs = (element: Element) =>
  Array.from(element.querySelectorAll("p"), (paragraph) => paragraph.textContent ?? "");

describe("隐私政策页", () => {
  // The language provider translates each text node on its own, so every node with Chinese needs an exact entry.
  it("每段中文和页面标题都有英文", () => {
    const { document, NodeFilter } = new JSDOM(renderToStaticMarkup(<PrivacyPage />)).window;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const texts = [String(metadata.title), String(metadata.description)];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (han.test(node.nodeValue ?? "")) texts.push(node.nodeValue ?? "");
    }
    expect(texts.length).toBeGreaterThan(40);
    for (const text of texts) expect(translateText(text, "en-US"), text).not.toMatch(han);
  });

  it("删除账号一段按技术文档 14.2 写明保留和删除的内容", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);
    expect(html).toContain(
      "删除后，你的登录身份、手机号和密码会删除；各店的记工和账目保留在店里；助手对话记录不删除，但会与你的账号脱钩、匿名保留，任何人都无法再查看。",
    );
    expect(html).toContain("最后更新：2026 年 12 月 19 日");
  });

  // Deleting the account clears the member's closing-text number, but the deletion's own membership.deactivated audit,
  // earlier audits and the closing and settlement delivery rows keep it (audit_logs cannot be changed).
  it("删除账号只说短信号码从成员资料里清除，并写明操作记录和短信发送记录里的号码留在店里", () => {
    const deletion = paragraphs(section(renderPage(), "privacy-delete"));
    const text = deletion.join("\n");
    expect(text).not.toContain("店里为你登记的短信号码会清除");
    expect(text).toContain(
      "店里为你登记的日结短信号码会从成员资料里清除，之后不再给它发日结短信。",
    );
    const kept = deletion.find((paragraph) => paragraph.startsWith("以下内容会留在店里"));
    expect(kept).toContain(
      "店里的操作记录和短信发送记录中出现的这个号码，包括删除账号时留下的成员停用记录",
    );
    // deleteAccount leaves work_bot_member_bindings and work_bot_operations alone.
    expect(kept).toContain("你的微信身份绑定和发给机器人的消息");
    for (const paragraph of deletion)
      expect(translateText(paragraph, "en-US"), paragraph).not.toMatch(han);
    expect(translateText(kept!, "en-US")).toContain(
      "including the member-deactivation entry the deletion itself adds",
    );
  });

  // The work bot runs in production: WeChat sender IDs are bound to memberships, group messages and replies pass
  // through WeChat, and free-form text goes to a language model.
  it("微信记工机器人列在收集的信息和处理的地方", () => {
    const document = renderPage();
    expect(terms(section(document, "privacy-collected"))).toContain("微信记工机器人");
    expect(terms(section(document, "privacy-storage"))).toContain("微信记工机器人");
    const processor = Array.from(section(document, "privacy-storage").querySelectorAll("dt")).find(
      (term) => term.textContent === "微信记工机器人",
    )!.nextElementSibling!.textContent!;
    expect(processor).toContain("微信（腾讯）");
    expect(processor).toContain("语言模型");
    expect(translateText(processor, "en-US")).toContain("WeChat (Tencent)");
  });

  // GET /public/employee-settlements/:token and the daily snapshot links need only the token until they expire.
  it("谁能看到一节写明不用登录的链接和微信群，有效期与服务端一致", () => {
    const access = paragraphs(section(renderPage(), "privacy-access"));
    expect(access[0]).toMatch(/^在 App 和网页里，店里的记录只对这家店的成员开放/);
    const outside = access.find((paragraph) =>
      paragraph.startsWith("有两种情况，店外的人也可能看到部分记录。"),
    );
    expect(outside).toContain(
      "日结短信里的当日快照链接，以及店主或经理分享的员工结算单链接，不用登录就能打开",
    );
    expect(outside).toContain("群里的人都能看到");
    const days =
      Math.max(DAILY_SNAPSHOT_TTL_MS, EMPLOYEE_SETTLEMENT_SHARE_TTL_MS) / (24 * 60 * 60 * 1000);
    expect(outside).toContain(`最长 ${days} 天`);
    expect(translateText(outside!, "en-US")).toContain(`at most ${days} days`);
  });
});
