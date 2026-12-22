"use client";

import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import type { CashBalance } from "@massage-note/contracts";
import { formatUsdPrecise } from "../lib/money";
import { CashBalanceDailyPayments } from "./cash-balance-daily-payments";
import { useLanguage } from "./language-provider";
import { OverviewMetric } from "./ui/primitives";
import { useNativeDialog } from "./use-native-dialog";

export function CashBalanceMetric({
  balance,
  businessDate,
  storeId,
}: {
  balance: CashBalance;
  businessDate: string;
  storeId: string;
}) {
  const { locale, t } = useLanguage();
  const text = (zh: string, en: string) => (locale === "en-US" ? en : zh);
  const money = (cents: number) => formatUsdPrecise(cents, locale);
  const change = (cents: number) => (cents > 0 ? `+${money(cents)}` : money(cents || 0));
  const [dialog, dialogRef, closeDialog] = useNativeDialog();
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => setPortalTarget(document.body), []);

  function showDetails() {
    const element = dialog.current;
    if (!element || element.open) return;
    element.showModal();
    setOpen(true);
  }

  function dismiss() {
    closeDialog();
    setOpen(false);
  }
  const titleId = useId();
  const label = text("查看现金余额明细", "View cash balance details");
  const note = balance.missingClosingDates.length
    ? `${t("历史数据不足，请补充日结：")}${balance.missingClosingDates.join(", ")}`
    : balance.resetDate && `${t("重置日：")}${balance.resetDate}`;
  const value = balance.balanceCents === null ? "—" : money(balance.balanceCents);
  const breakdown = balance.breakdown;
  const handoffPayments = breakdown?.payments.filter((payment) => payment.kind === "HANDOFF") ?? [];

  return (
    <OverviewMetric label="现金余额" value={value} note={note ?? ""}>
      <div className="cash-balance-metric__footer">
        <button
          className="ranking-help-button cash-balance-metric__help"
          type="button"
          aria-label={label}
          title={label}
          aria-haspopup="dialog"
          translate="no"
          disabled={!portalTarget}
          onClick={showDetails}
        >
          ?
        </button>
      </div>
      {portalTarget &&
        createPortal(
          <dialog
            ref={dialogRef}
            className="board-delivery-dialog cash-balance-dialog"
            aria-labelledby={titleId}
            translate="no"
            onClose={(event) => {
              if (!event.currentTarget.open) setOpen(false);
            }}
            onCancel={(event) => {
              event.preventDefault();
              dismiss();
            }}
            onClick={(event) => {
              if (event.target === event.currentTarget) dismiss();
            }}
          >
            <header className="modal-heading">
              <div>
                <h2 id={titleId}>{text("现金余额明细", "Cash balance details")}</h2>
                <p className="cash-balance-dialog__range">
                  {balance.resetDate && balance.resetDate !== businessDate
                    ? `${balance.resetDate} ${text("至", "to")} ${businessDate}`
                    : businessDate}
                </p>
              </div>
              <button className="close-button" type="button" onClick={dismiss}>
                {text("关闭", "Close")}
              </button>
            </header>
            {open &&
              (breakdown && balance.balanceCents !== null ? (
                <>
                  <dl className="cash-balance-dialog__summary">
                    <div>
                      <dt>{text("期初现金", "Opening cash")}</dt>
                      <dd>{money(breakdown.openingCents)}</dd>
                    </div>
                    <div>
                      <dt>{text("现金大费实收", "Cash service receipts")}</dt>
                      <dd>{change(breakdown.serviceReceiptsCents)}</dd>
                    </div>
                    <div>
                      <dt>{text("礼物卡销售现金", "Cash gift card sales")}</dt>
                      <dd>{change(breakdown.giftCardReceiptsCents)}</dd>
                    </div>
                    {breakdown.retainedTipsCents !== 0 && (
                      <div>
                        <dt>{text("店铺暂存的现金小费", "Cash tips held by the store")}</dt>
                        <dd>{change(breakdown.retainedTipsCents)}</dd>
                      </div>
                    )}
                    <div>
                      <dt>{text("员工现金发放", "Employee cash payouts")}</dt>
                      <dd>{change(-breakdown.payrollPaidCents)}</dd>
                    </div>
                    <div>
                      <dt>{text("钱匣支付的接手分成", "Cash drawer handoff split")}</dt>
                      <dd>{change(-breakdown.handoffPaidCents)}</dd>
                    </div>
                    <div className="cash-balance-dialog__total">
                      <dt>{text("现金余额", "Cash balance")}</dt>
                      <dd>{value}</dd>
                    </div>
                  </dl>
                  {handoffPayments.length > 0 && (
                    <section
                      className="cash-balance-dialog__payments"
                      aria-label={text("接手分成实付明细", "Paid handoff split details")}
                    >
                      <h3>{text("接手分成实付明细", "Paid handoff split details")}</h3>
                      <ul role="list">
                        {handoffPayments.map((payment) => (
                          <li key={payment.id}>
                            <div>
                              {payment.name ?? text("收款人未知", "Unknown recipient")}
                              <small>
                                {text("实付日", "Paid on")}{" "}
                                <time dateTime={payment.date}>{payment.date}</time>
                              </small>
                              {payment.periodStart !== payment.date && (
                                <small>
                                  {text("记工日", "Work date")}{" "}
                                  <time dateTime={payment.periodStart}>{payment.periodStart}</time>
                                </small>
                              )}
                            </div>
                            <div className="cash-balance-dialog__amount">
                              {change(-payment.amountCents)}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  <CashBalanceDailyPayments
                    breakdown={breakdown}
                    locale={locale}
                    storeId={storeId}
                  />
                </>
              ) : (
                <p>
                  {note && balance.missingClosingDates.length
                    ? note
                    : text("这份余额暂时没有明细。", "Details are unavailable for this balance.")}
                </p>
              ))}
          </dialog>,
          portalTarget,
        )}
    </OverviewMetric>
  );
}
