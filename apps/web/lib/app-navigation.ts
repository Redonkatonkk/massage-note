import type { MembershipSummary } from "./types";
import { showWorkBot } from "./work-bot-visibility";

export type NavigationRole = MembershipSummary["role"];
export type AppNavPage = "today" | "finance" | "manage" | "profile";
export type FinanceTab = "expenses" | "analytics" | "summary" | "closing" | "giftCards" | "payroll";
export type ManageTab = "store" | "members" | "catalog" | "work-bot" | "recovery" | "audit";

export function financeNavigationTabs(role: NavigationRole): Array<[FinanceTab, string]> {
  const canManage = role !== "EMPLOYEE";
  const tabs: Array<[FinanceTab, string]> = [["summary", "月度汇总"]];
  if (canManage) tabs.push(["analytics", "经营分析"], ["expenses", "支出"]);
  tabs.push(["closing", canManage ? "日结" : "我的日结"]);
  if (canManage) tabs.push(["giftCards", "礼物卡"]);
  tabs.push(["payroll", canManage ? "工资结算" : "工资结算明细"]);
  return tabs;
}

export function manageNavigationTabs(role: NavigationRole): Array<[ManageTab, string]> {
  if (role === "EMPLOYEE")
    return [
      ["store", "店铺信息"],
      ["catalog", "项目说明"],
    ];
  const tabs: Array<[ManageTab, string]> = [
    ["store", "店铺设置"],
    ["members", "成员管理"],
    ["catalog", "项目与提成"],
  ];
  if (showWorkBot) tabs.push(["work-bot", "记工机器人"]);
  tabs.push(["recovery", "业务回收站"], ["audit", "数据操作"]);
  return tabs;
}

export function resolveFinanceTab(value: string | null, role: NavigationRole): FinanceTab {
  const requested = value === "cash" ? "closing" : value;
  return financeNavigationTabs(role).find(([tab]) => tab === requested)?.[0] ?? "summary";
}

export function resolveManageTab(value: string | null, role: NavigationRole): ManageTab {
  return manageNavigationTabs(role).find(([tab]) => tab === value)?.[0] ?? "store";
}

export function navigationTabHref(
  page: "finance" | "manage",
  tab: FinanceTab | ManageTab,
  storeId?: string | undefined,
): string {
  const params = new URLSearchParams();
  if (storeId) params.set("store", storeId);
  params.set("tab", tab);
  return `/${page}?${params.toString()}`;
}
