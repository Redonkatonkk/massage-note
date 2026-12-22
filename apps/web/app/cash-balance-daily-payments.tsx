import { useId, useState } from "react";
import type {
  CashBalanceBreakdown,
  CashBalancePriorPeriodPayout,
  CashBalanceWorkDay,
  CashBalanceWorkRecord,
} from "@massage-note/contracts";
import { formatUsdPrecise, type MoneyLocale } from "../lib/money";
import { displayTime } from "../lib/time";
import { useNativeDialog } from "./use-native-dialog";
import { useScopedRead } from "./use-scoped-read";

type CashPaymentRow = CashBalanceWorkDay | CashBalancePriorPeriodPayout;

function PaymentDateNote({
  row,
  locale,
  priorPeriod,
}: {
  row: CashPaymentRow;
  locale: MoneyLocale;
  priorPeriod: boolean;
}) {
  const id = useId();
  const payments = row.paymentDates ?? [];
  if (!payments.some((payment) => payment.date !== row.businessDate)) return null;
  const label = locale === "en-US" ? "Actual payment dates" : "实际发放日期";
  const originalWorkDate = locale === "en-US" ? "Original work date" : "原营业日";
  const carriedOver =
    locale === "en-US" ? "Prior-period wages paid this period" : "往期未结，本期补发";
  return (
    <span className="cash-balance-dialog__payment-date">
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        onClick={(event) => event.currentTarget.focus()}
      >
        <span aria-hidden="true">!</span>
      </button>
      <span className="cash-balance-dialog__payment-tooltip" id={id} role="tooltip">
        {priorPeriod && (
          <>
            <strong>{carriedOver}</strong>
            <span>
              <span>{originalWorkDate}</span>
              <time dateTime={row.businessDate}>{row.businessDate}</time>
            </span>
          </>
        )}
        <strong>{label}</strong>
        {payments.map((payment) => (
          <span key={payment.date}>
            <time dateTime={payment.date}>{payment.date}</time>
            <span>{formatUsdPrecise(payment.amountCents, locale)}</span>
          </span>
        ))}
      </span>
    </span>
  );
}

export function CashBalanceDailyPayments({
  breakdown,
  locale,
  storeId,
}: {
  breakdown: CashBalanceBreakdown;
  locale: MoneyLocale;
  storeId: string;
}) {
  const text = (zh: string, en: string) => (locale === "en-US" ? en : zh);
  const money = (cents: number) => formatUsdPrecise(cents, locale);
  const recordedMoney = (cents: number | null) => (cents == null ? "—" : money(cents));
  const titleId = useId();
  const [dialog, dialogRef, closeDialog] = useNativeDialog();
  const [selected, setSelected] = useState<CashPaymentRow | null>(null);
  const path = selected
    ? `/stores/${storeId}/boards/${selected.businessDate}/members/${selected.membershipId}/work-records`
    : "";
  const { data: records, failed, refresh } = useScopedRead<CashBalanceWorkRecord[]>(path);

  function openWorkRecords(row: CashPaymentRow) {
    const element = dialog.current;
    if (!element || element.open) return;
    element.showModal();
    setSelected(row);
  }

  function dismiss() {
    closeDialog();
    setSelected(null);
  }

  const days = new Map<string, CashPaymentRow[]>();
  const priorPeriodPayouts = breakdown.priorPeriodPayouts ?? [];
  const priorDates = new Set(priorPeriodPayouts.map((row) => row.businessDate));
  for (const row of [...(breakdown.workDays ?? []), ...priorPeriodPayouts]) {
    const rows = days.get(row.businessDate) ?? [];
    rows.push(row);
    days.set(row.businessDate, rows);
  }

  return (
    <>
      <section className="cash-balance-dialog__payments">
        <h3>{text("按营业日核对现金发放", "Cash payroll by work date")}</h3>
        {[...days]
          .sort(([a], [b]) => b.localeCompare(a))
          .map(([date, people]) => (
            <section key={date}>
              <h4>
                <time dateTime={date}>{date}</time>
                {priorDates.has(date) && (
                  <span>{text("往期未结 · 本期补发", "Prior-period wages paid this period")}</span>
                )}
              </h4>
              <ul role="list">
                {people
                  .sort((a, b) => a.name.localeCompare(b.name, locale))
                  .map((row) => {
                    const {
                      unpaidCents = 0,
                      handoffCents = 0,
                      deductedCents = 0,
                    } = "unpaidCents" in row ? row : {};
                    const unpaid =
                      unpaidCents > 0 ? (
                        <span className="cash-balance-dialog__due">
                          {text("未发", "Unpaid")} {money(unpaidCents)}
                        </span>
                      ) : null;
                    const showPaid = row.paidCents !== 0 || !unpaid;
                    return (
                      <li key={row.membershipId}>
                        <div>
                          {row.name}
                          {handoffCents !== 0 && (
                            <small>
                              {text("接手分成", "Handoff split")} {money(handoffCents)}
                            </small>
                          )}
                        </div>
                        <div className="cash-balance-dialog__amount">
                          <div className="cash-balance-dialog__figures">
                            {unpaid}
                            {showPaid && <span>{money(row.paidCents)}</span>}
                          </div>
                          {deductedCents !== 0 && (
                            <small>
                              {text("已抵扣", "Deducted")} {money(deductedCents)}
                            </small>
                          )}
                        </div>
                        <div className="cash-balance-dialog__actions">
                          <button
                            type="button"
                            className="cash-balance-dialog__work-help"
                            aria-haspopup="dialog"
                            aria-label={text(
                              `查看 ${row.name} ${date} 的记工`,
                              `View work records for ${row.name}, ${date}`,
                            )}
                            onClick={() => openWorkRecords(row)}
                          >
                            <span aria-hidden="true">?</span>
                          </button>
                          <PaymentDateNote
                            row={row}
                            locale={locale}
                            priorPeriod={priorDates.has(date)}
                          />
                        </div>
                      </li>
                    );
                  })}
              </ul>
            </section>
          ))}
        {!days.size && (
          <p>
            {breakdown.workDays
              ? text("这个期间没有应发现金。", "No cash payroll for this period.")
              : text(
                  "这份余额暂时没有按营业日的发放明细。",
                  "Payroll details by work date are unavailable for this balance.",
                )}
          </p>
        )}
      </section>
      {days.size > 0 && (
        <dialog
          ref={dialogRef}
          className="board-delivery-dialog cash-balance-records-dialog"
          aria-labelledby={titleId}
          onClose={(event) => {
            if (!event.currentTarget.open) setSelected(null);
          }}
          onCancel={(event) => {
            event.stopPropagation();
            event.preventDefault();
            dismiss();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) dismiss();
          }}
        >
          <header className="modal-heading">
            <div>
              <h2 id={titleId}>
                {selected
                  ? text(`${selected.name} 的记工`, `Work records for ${selected.name}`)
                  : text("记工", "Work records")}
              </h2>
              {selected && (
                <p className="cash-balance-dialog__range">
                  <time dateTime={selected.businessDate}>{selected.businessDate}</time>
                </p>
              )}
            </div>
            <button className="close-button" type="button" onClick={dismiss}>
              {text("关闭", "Close")}
            </button>
          </header>
          {selected && (
            <div className="cash-balance-records-dialog__body">
              {records?.length ? (
                <ul role="list">
                  {records.map((record) => {
                    const tips =
                      record.dailySettlementEnabled && record.status === "CONFIRMED"
                        ? [
                            {
                              label: text("现金小费", "Cash tips"),
                              cents: record.cashTipForSettlementCents ?? 0,
                            },
                            {
                              label: text("刷卡小费", "Card tips"),
                              cents: record.cardTipCents ?? 0,
                            },
                            {
                              label: text("礼卡小费", "Gift card tips"),
                              cents: record.giftCardTipCents ?? 0,
                            },
                          ].filter((tip) => tip.cents > 0)
                        : [];
                    return (
                      <li key={record.id}>
                        <span className="cash-balance-records-dialog__time">
                          <time dateTime={record.startAt}>
                            {displayTime(record.startAt, record.storeTimezoneSnapshot)}
                          </time>
                          {record.endAt && (
                            <>
                              –
                              <time dateTime={record.endAt}>
                                {displayTime(record.endAt, record.storeTimezoneSnapshot)}
                              </time>
                            </>
                          )}
                          {record.status === "PENDING_PAYMENT" && (
                            <> · {text("待结账", "Pending checkout")}</>
                          )}
                        </span>
                        <dl className="cash-balance-records-dialog__figures">
                          <div>
                            <dt>{text("应收", "Service due")}</dt>
                            <dd>{recordedMoney(record.discountedFeePerformanceCents)}</dd>
                          </div>
                          <div>
                            <dt>{text("实收", "Service collected")}</dt>
                            <dd>{recordedMoney(record.actualServiceCollectedCents)}</dd>
                          </div>
                          <div>
                            <dt>{text("分成", "Commission")}</dt>
                            <dd>
                              {money(
                                record.commissionForSettlementCents ??
                                  record.totalLargeFeeWageCents,
                              )}
                            </dd>
                          </div>
                        </dl>
                        {tips.length > 0 && (
                          <dl className="cash-balance-records-dialog__tips">
                            {tips.map((tip) => (
                              <div key={tip.label}>
                                <dt>{tip.label}</dt>
                                <dd>{money(tip.cents)}</dd>
                              </div>
                            ))}
                          </dl>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : failed ? (
                <p role="status">
                  {text("无法载入记工。", "Unable to load work records.")}{" "}
                  <button className="table-action" type="button" onClick={() => void refresh()}>
                    {text("重试", "Retry")}
                  </button>
                </p>
              ) : (
                <p role="status">
                  {records
                    ? text("当天没有记工。", "No work records for this date.")
                    : text("正在载入记工…", "Loading work records…")}
                </p>
              )}
            </div>
          )}
        </dialog>
      )}
    </>
  );
}
