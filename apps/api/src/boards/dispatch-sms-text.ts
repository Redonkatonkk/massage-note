import { dailyRankingText } from "@massage-note/domain";

export function dispatchSmsText(targetDate: string, names: string[]) {
  if (!names.length) return `${targetDate}排工顺序\n明日暂无排工`;
  return dailyRankingText(
    targetDate,
    names.map((name) => ({
      isHidden: false,
      membership: { displayName: name.replace(/[\u0000-\u001f\u0085\u2028\u2029]+/gu, " ").trim() },
    })),
  );
}
