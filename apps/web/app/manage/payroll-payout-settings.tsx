import {
  defaultPayrollPayoutRules,
  payrollPayoutRulesSchema,
  type PayrollPayoutRevision,
  type PayrollPayoutRules,
} from "@massage-note/contracts";
import {
  payrollPayoutItems,
  splitPayrollPayout,
  type PayrollPayoutItem,
} from "@massage-note/domain";
import { formatUsdPrecise } from "../../lib/money";
import { NumericInput } from "../numeric-input";
import { useLanguage } from "../language-provider";

type CashTiming = NonNullable<PayrollPayoutRules["CASH_TIP"]>["cashTiming"];
type PayoutDraft = Record<PayrollPayoutItem, { cashTiming: CashTiming; checkPercent: string }>;

const itemLabels = {
  CASH_SERVICE: "现金大费",
  CASH_TIP: "现金小费",
  NON_CASH_SERVICE: "刷卡大费",
  NON_CASH_TIP: "刷卡小费",
};
const exampleEarnings = {
  CASH_SERVICE: 5000n,
  CASH_TIP: 1000n,
  NON_CASH_SERVICE: 5000n,
  NON_CASH_TIP: 2000n,
};
const groups = [
  { label: "现金收款", items: payrollPayoutItems.slice(0, 2) },
  { label: "刷卡收款", items: payrollPayoutItems.slice(2) },
];

export function payrollPayoutDraft(revision?: PayrollPayoutRevision | null): PayoutDraft {
  return Object.fromEntries(
    payrollPayoutItems.map((item) => {
      const rule = revision?.rules[item] ?? defaultPayrollPayoutRules[item];
      return [item, { cashTiming: rule.cashTiming, checkPercent: String(rule.checkBps / 100) }];
    }),
  ) as PayoutDraft;
}

function checkBps(value: string) {
  return /^\d+(?:\.\d{0,2})?$/.test(value) && Number(value) <= 100
    ? Math.round(Number(value) * 100)
    : null;
}

export function payrollPayoutPayload(draft: PayoutDraft): PayrollPayoutRules {
  return payrollPayoutRulesSchema.parse(
    Object.fromEntries(
      payrollPayoutItems.map((item) => {
        const { cashTiming, checkPercent } = draft[item];
        const ratio = checkBps(checkPercent);
        if (ratio === null) throw new Error(`${itemLabels[item]}开支票比例须为 0% 到 100%`);
        return [item, { cashTiming, checkBps: ratio }];
      }),
    ),
  );
}

function payoutExample(draft: PayoutDraft) {
  const totals = { direct: 0n, daily: 0n, period: 0n, check: 0n };
  for (const item of payrollPayoutItems) {
    const { cashTiming, checkPercent } = draft[item];
    const ratio = checkBps(checkPercent);
    if (ratio === null) return null;
    const payout = splitPayrollPayout(exampleEarnings[item], { checkBps: ratio, cashTiming });
    totals.check += payout.checkCents;
    totals[cashTiming === "DIRECT" ? "direct" : cashTiming === "DAILY" ? "daily" : "period"] +=
      payout.cashCents;
  }
  return [
    ["当场给员工", totals.direct],
    ["当天发现金", totals.daily],
    ["周期发现金", totals.period],
    ["周期支票", totals.check],
  ] as const;
}

export function PayrollPayoutSettings({
  value,
  onChange,
  disabled,
  savedRules,
}: {
  value: PayoutDraft;
  onChange: (draft: PayoutDraft) => void;
  disabled: boolean;
  savedRules?: PayrollPayoutRevision | null | undefined;
}) {
  const { t, locale } = useLanguage();
  const timingLabel = t("现金发放");
  const checkLabel = t("开支票比例");
  const needsSave = payrollPayoutItems.some((item) => !savedRules?.rules[item]);
  const example = payoutExample(value);

  return (
    <section className="payroll-payout-settings">
      <header>
        <h3>{t("工资发放规则")}</h3>
        <p>{t("大费按提成后的工资计算。刷卡含礼卡，支票随工资周期发放。")}</p>
      </header>
      <div className="payroll-payout-grid">
        {groups.map(({ label, items }) => (
          <fieldset key={label} className="payroll-payout-group" disabled={disabled}>
            <legend>{t(label)}</legend>
            <div className="payroll-payout-columns" aria-hidden="true">
              <span>{timingLabel}</span>
              <span>{checkLabel}</span>
            </div>
            {items.map((item) => {
              const rule = value[item];
              const title = t(itemLabels[item]);
              const update = (patch: Partial<PayoutDraft[PayrollPayoutItem]>) =>
                onChange({ ...value, [item]: { ...rule, ...patch } });
              return (
                <div className="payroll-payout-row" key={item}>
                  <strong>{title}</strong>
                  <label>
                    <span className="payroll-payout-mobile-label">{timingLabel}</span>
                    <select
                      aria-label={`${title} ${timingLabel}`}
                      value={rule.cashTiming}
                      onChange={(event) => update({ cashTiming: event.target.value as CashTiming })}
                    >
                      <option value="DAILY">{t("当天日结")}</option>
                      <option value="PERIOD">{t("随工资周期发")}</option>
                      {item === "CASH_TIP" && <option value="DIRECT">{t("当场给员工")}</option>}
                    </select>
                  </label>
                  <label>
                    <span className="payroll-payout-mobile-label">{checkLabel}</span>
                    <span className="payroll-payout-percent">
                      <NumericInput
                        aria-label={`${title} ${checkLabel}`}
                        required
                        inputMode="decimal"
                        value={rule.checkPercent}
                        aria-invalid={checkBps(rule.checkPercent) === null}
                        onChange={(event) => update({ checkPercent: event.target.value })}
                      />
                      <span aria-hidden="true">%</span>
                    </span>
                  </label>
                </div>
              );
            })}
          </fieldset>
        ))}
      </div>
      {example && (
        <div className="payroll-payout-example">
          <div>
            <strong>{t("结算示例")}</strong>
            <p>{t("大费工资 $100（现金、刷卡各 $50），现金小费 $10，刷卡小费 $20。")}</p>
          </div>
          <dl>
            {example
              .filter(([, cents]) => cents > 0n)
              .map(([label, cents]) => (
                <div key={label}>
                  <dt>{t(label)}</dt>
                  <dd>{formatUsdPrecise(Number(cents), locale)}</dd>
                </div>
              ))}
          </dl>
        </div>
      )}
      {needsSave ? (
        <p className="payroll-payout-status">{t("保存店铺设置后应用这组规则。")}</p>
      ) : (
        <p className="payroll-payout-status">
          {t("已保存规则的生效营业日")}{" "}
          <time dateTime={savedRules?.effectiveFrom}>{savedRules?.effectiveFrom}</time>
        </p>
      )}
    </section>
  );
}
