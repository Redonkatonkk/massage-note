import { createHmac } from "node:crypto";
import type { DailySnapshot } from "@massage-note/contracts";

export function deliverySnapshotToken(credential: string, deliveryId: string) {
  return createHmac("sha256", credential)
    .update(`daily-snapshot:v1:${deliveryId}`)
    .digest("base64url");
}

export function dailySnapshotLink(token: string, webOrigin: string, allowLocalHttp: boolean) {
  const origin = new URL(webOrigin);
  const localHttp =
    allowLocalHttp &&
    origin.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if (
    (origin.protocol !== "https:" && !localHttp) ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  ) {
    throw new Error("Unsupported Web origin");
  }
  const link = new URL("/share/daily-snapshot", origin);
  link.hash = token;
  return link.href;
}

export function employeeClosingText(
  snapshot: DailySnapshot,
  businessDate: string,
  locale: string,
  link: string,
) {
  const english = locale === "en_US";
  const amount = new Intl.NumberFormat(english ? "en-US" : "zh-CN", {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
  }).format(snapshot.employee.confirmedIncomeCents / 100);
  const name = snapshot.employee.displayName
    .replace(/[\r\n\u000b\u000c\u0085\u2028\u2029]+/g, " ")
    .trim();
  return (
    english
      ? [
          `Name: ${name}`,
          `Date: ${businessDate}`,
          `Today's total earnings: ${amount}`,
          `Details: ${link}`,
        ]
      : [`名字：${name}`, `日期：${businessDate}`, `今日总收入：${amount}`, `详情页面：${link}`]
  ).join("\n");
}
