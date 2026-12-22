import {
  firstToLastDispatchRule,
  fullTimePartTimeDispatchRule,
  type DispatchRuleId,
} from "@massage-note/contracts";

export const dispatchRuleLabels: Record<DispatchRuleId, string> = {
  [fullTimePartTimeDispatchRule]: "全职／兼职轮转",
  [firstToLastDispatchRule]: "首位轮到队尾",
};
