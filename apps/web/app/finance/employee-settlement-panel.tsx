"use client";

import { NumericInput } from "../numeric-input";

import { useAutoDismissState } from "../use-auto-dismiss-state";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ApiError, apiRequest, errorMessage } from "../../lib/api";
import { formatUsdPrecise } from "../../lib/money";
import type {
  EmployeeSettlementCalendar,
  EmployeeSettlementShare,
  EmployeeSettlementPaymentScope,
  EmployeeSettlementPreview,
  PayrollSettlement,
  StoreMember,
} from "../../lib/types";
import { payrollAmountCents } from "../../lib/payroll-settlement";
import { selectSettlementDate, type SettlementDateRange } from "../../lib/settlement-calendar";
import type { EmployeeSettlementAmountType } from "@massage-note/contracts";
import { SettlementOptions } from "./settlement-options";
import { SettlementCalendar } from "./settlement-calendar";
import { settlementShareMessage } from "../../lib/settlement-share";
import { copyText } from "../../lib/clipboard";
import { SettlementRecords } from "./settlement-records";
import { SettlementSummary } from "./settlement-summary";
import { useLanguage } from "../language-provider";

const money = (value: number) => formatUsdPrecise(value);
const scopeLabel = (scope: EmployeeSettlementPaymentScope) =>
  scope === "CASH" ? "现金" : scope === "NON_CASH" ? "刷卡＋礼物卡" : "全部";
const amountLabel = (amountType?: EmployeeSettlementAmountType) =>
  amountType === "SERVICE" ? "仅大费" : amountType === "TIP" ? "仅小费" : "大费＋小费";

export function EmployeeSettlementPanel({
  storeId,
  businessDate,
  members,
  settlements,
  busy,
  run,
  onSettled,
  configuredPayout = false,
}: {
  storeId: string;
  businessDate: string;
  members: StoreMember[];
  settlements: PayrollSettlement[];
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  onSettled: () => Promise<void>;
  configuredPayout?: boolean;
}) {
  const payable = members.filter((member) => member.status === "ACTIVE" && !member.deletedAt);
  const [membershipId, setMembershipId] = useState(payable[0]?.id ?? "");
  const [range, setRange] = useState<SettlementDateRange>({
    dateFrom: `${businessDate.slice(0, 8)}01`,
    dateTo: businessDate,
    selectingEnd: false,
  });
  const { dateFrom, dateTo } = range;
  const [month, setMonth] = useState(businessDate.slice(0, 7));
  const [calendar, setCalendar] = useState<EmployeeSettlementCalendar | null>(null);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarError, setCalendarError] = useAutoDismissState("");
  const [calendarFailed, setCalendarFailed] = useState(false);
  const [calendarEpoch, setCalendarEpoch] = useState(0);
  const [deduction, setDeduction] = useState("");
  const [paid, setPaid] = useState("");
  const [paymentChannel, setPaymentChannel] = useState<"CASH" | "CHECK" | "LEGACY" | null>(null);
  const [paymentScope, setPaymentScope] = useState<EmployeeSettlementPaymentScope>(
    configuredPayout ? "ALL" : "NON_CASH",
  );
  const [amountType, setAmountType] = useState<EmployeeSettlementAmountType>("ALL");
  const [preview, setPreview] = useState<EmployeeSettlementPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const paymentErrorId = useId();
  const { t, locale } = useLanguage();
  const [sharing, setSharing] = useState(false);
  const [shareText, setShareText] = useState("");
  const [shareMessage, setShareMessage] = useAutoDismissState("");
  const [shareError, setShareError] = useAutoDismissState("");
  const shareGenerating = useRef(false);
  const shareRequest = useRef(0);

  const registering = useRef(false);
  const payrollRequest = useRef<{ payload: string; key: string } | null>(null);
  const previewRequest = useRef(0);
  const previewRef = useRef(preview);
  previewRef.current = preview;
  const selectionKey = JSON.stringify({
    storeId,
    membershipId,
    dateFrom,
    dateTo,
    paymentScope,
    amountType,
  });
  const selectionRef = useRef(selectionKey);
  selectionRef.current = selectionKey;
  const settlementsRef = useRef(settlements);
  settlementsRef.current = settlements;
  // After a payment is registered the panel regenerates its own preview while the ledger reloads; the first ledger
  // change after that must not regenerate the same selection again.
  const settledRegenerate = useRef<{ selection: string; settlements: PayrollSettlement[] } | null>(
    null,
  );
  // The ledger array a confirm started from. Once the reload has rendered, a new array has already refreshed the
  // calendar; the same array (the reload failed and kept the old list) refreshes it explicitly.
  const [calendarCheck, setCalendarCheck] = useState<PayrollSettlement[] | null>(null);
  useEffect(() => {
    if (!payable.some((member) => member.id === membershipId)) {
      setMembershipId(payable[0]?.id ?? "");
      setPreview(null);
      setDeduction("");
      setPaid("");
    }
  }, [members, membershipId]);
  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    setCalendar(null);
    setCalendarError("");
    setCalendarFailed(false);
    if (!membershipId) {
      setCalendarLoading(false);
      return;
    }
    setCalendarLoading(true);
    const params = new URLSearchParams({ membershipId, month });
    void apiRequest<EmployeeSettlementCalendar>(
      `/stores/${storeId}/employee-settlements/calendar?${params}`,
      { signal: abort.signal },
    )
      .then((result) => {
        if (active) setCalendar(result);
      })
      .catch((error) => {
        if (active) {
          setCalendarError(errorMessage(error));
          setCalendarFailed(true);
        }
      })
      .finally(() => {
        if (active) setCalendarLoading(false);
      });
    return () => {
      active = false;
      abort.abort();
    };
  }, [storeId, membershipId, month, settlements, calendarEpoch]);
  useEffect(
    () => () => {
      previewRequest.current++;
      shareRequest.current++;
    },
    [],
  );
  useEffect(() => {
    shareRequest.current++;
    setShareText("");
    setShareMessage("");
    setShareError("");
  }, [preview]);
  function clearPreview() {
    previewRequest.current++;
    shareRequest.current++;
    setPreview(null);
    setPreviewLoading(false);
    setDeduction("");
    setPaid("");
    setPaymentChannel(null);
    setShareText("");
    setShareMessage("");
    setShareError("");
  }
  const generate = useCallback(async () => {
    if (!membershipId || !dateTo) return;
    const request = ++previewRequest.current;
    const selected = JSON.stringify({
      storeId,
      membershipId,
      dateFrom,
      dateTo,
      paymentScope,
      amountType,
    });
    const params = new URLSearchParams({
      membershipId,
      dateFrom,
      dateTo,
      paymentScope,
      amountType,
    });
    setPreviewLoading(true);
    try {
      const result = await apiRequest<EmployeeSettlementPreview>(
        `/stores/${storeId}/employee-settlements/preview?${params}`,
      );
      if (previewRequest.current === request && selectionRef.current === selected)
        setPreview(result);
    } finally {
      if (previewRequest.current === request) setPreviewLoading(false);
    }
  }, [storeId, membershipId, dateFrom, dateTo, paymentScope, amountType]);
  // Ledger edits/deletion/restoration refresh both payment totals and calendar marks.
  useEffect(() => {
    const skip = settledRegenerate.current;
    if (skip && skip.settlements !== settlements) {
      settledRegenerate.current = null;
      if (skip.selection === selectionRef.current) return;
    }
    if (previewRef.current) {
      const selected = selectionRef.current;
      void generate().catch(() => {
        if (selectionRef.current === selected) setPreview(null);
      });
    }
  }, [settlements, generate]);
  useEffect(() => {
    if (!calendarCheck) return;
    setCalendarCheck(null);
    // The skip is for the reload of this confirm only; a failed reload must not swallow a later ledger change.
    settledRegenerate.current = null;
    if (settlements === calendarCheck) setCalendarEpoch((value) => value + 1);
  }, [calendarCheck, settlements]);
  const alreadyRegistered = preview?.payment?.fullyConfirmed ?? false;
  const isOwnerPreview =
    members.find((member) => member.id === preview?.employee.membershipId)?.role === "OWNER";
  let amounts: { deductionCents: number; paidCents: number } | null = null;
  try {
    amounts = {
      deductionCents: payrollAmountCents(deduction || "0"),
      paidCents: payrollAmountCents(paid || "0"),
    };
  } catch {
    /* Show validation next to the inputs. */
  }
  const payout = preview?.payment?.payout;
  const channel = payout
    ? (paymentChannel ??
      (payout.checkCents > 0 ? "CHECK" : payout.cashCents > 0 ? "CASH" : "LEGACY"))
    : null;
  const outstanding =
    channel === "CHECK"
      ? payout!.checkCents
      : channel === "CASH"
        ? payout!.cashCents
        : channel === "LEGACY"
          ? payout!.legacyCents
          : (preview?.payment?.unsettledCents ?? 0);
  const remaining = amounts ? outstanding - amounts.paidCents - amounts.deductionCents : null;
  const invalidAmounts = remaining === null || remaining < 0;
  const paymentDisabled =
    busy ||
    sharing ||
    previewLoading ||
    alreadyRegistered ||
    (Boolean(payout) && outstanding === 0) ||
    !preview?.records.length;
  const missingPayment = outstanding > 0 && (!paid || remaining === outstanding);
  function settle() {
    if (
      !preview?.payment ||
      registering.current ||
      isOwnerPreview ||
      paymentDisabled ||
      invalidAmounts ||
      missingPayment ||
      !amounts
    )
      return;
    registering.current = true;
    const selected = selectionKey;
    const body = {
      membershipId: preview.employee.membershipId,
      dateFrom: preview.dateFrom,
      dateTo: preview.dateTo,
      paymentScope: preview.paymentScope,
      amountType: preview.amountType ?? "ALL",
      ...amounts,
      revision: preview.payment.revision,
      ...(channel === "CASH" || channel === "CHECK" ? { payoutChannel: channel } : {}),
    };
    const payload = JSON.stringify(body);
    void run(async () => {
      try {
        if (payrollRequest.current?.payload !== payload)
          payrollRequest.current = { payload, key: crypto.randomUUID() };
        await apiRequest(`/stores/${storeId}/employee-settlements/confirm`, {
          method: "POST",
          body,
          headers: { "Idempotency-Key": payrollRequest.current.key },
        });
        const before = settlementsRef.current;
        try {
          if (selectionRef.current === selected) {
            setPaid("");
            setDeduction("");
            // Both reads start after the commit; the preview and the ledger reload no longer wait for each other.
            settledRegenerate.current = { selection: selected, settlements: before };
            const [generated, reloaded] = await Promise.allSettled([generate(), onSettled()]);
            if (generated.status === "rejected" && selectionRef.current === selected)
              clearPreview();
            if (reloaded.status === "rejected") throw reloaded.reason;
            if (generated.status === "rejected") throw generated.reason;
          } else {
            await onSettled();
          }
        } finally {
          setCalendarCheck(before);
        }
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.status === 409 &&
          selectionRef.current === selected
        ) {
          clearPreview();
          setCalendarEpoch((value) => value + 1);
        }
        throw error;
      } finally {
        registering.current = false;
      }
    });
  }
  async function share() {
    if (!preview || shareGenerating.current) return;
    shareGenerating.current = true;
    setSharing(true);
    setShareError("");
    setShareMessage("");
    const request = ++shareRequest.current;
    const selected = selectionKey;
    try {
      {
        const result = await apiRequest<EmployeeSettlementShare>(
          `/stores/${storeId}/employee-settlements/shares`,
          {
            method: "POST",
            idempotent: true,
            body: {
              membershipId: preview.employee.membershipId,
              dateFrom: preview.dateFrom,
              dateTo: preview.dateTo,
              paymentScope: preview.paymentScope,
              amountType: preview.amountType ?? "ALL",
            },
          },
        );
        if (request !== shareRequest.current || selectionRef.current !== selected) return;
        const url = new URL(
          `${process.env.NEXT_PUBLIC_APP_BASE_PATH ?? ""}/share/settlement?token=${result.token}`,
          window.location.origin,
        ).href;
        const message = settlementShareMessage(result, url, locale);
        setShareText(message);
        await copyText(message);
      }
      if (request === shareRequest.current)
        setShareMessage("分享链接已复制，任何持有链接的人均可查看，有效期 14 天。");
    } catch (error) {
      if (request === shareRequest.current) setShareError(errorMessage(error));
    } finally {
      shareGenerating.current = false;
      setSharing(false);
    }
  }
  return (
    <section className="payroll-workspace">
      <div className="payroll-workspace-grid">
        <form
          className="payroll-setup"
          aria-label="结算条件"
          onSubmit={(event) => {
            event.preventDefault();
            setDeduction("");
            setPaid("");
            void run(generate);
          }}
        >
          <div className="payroll-setup-choices">
            <div className="payroll-employee-field">
              <h2>选择员工</h2>
              <div className="payroll-employee-list" role="group" aria-label="选择员工">
                {payable.map((member) => (
                  <button
                    key={member.id}
                    type="button"
                    disabled={busy || sharing || previewLoading}
                    aria-pressed={membershipId === member.id}
                    onClick={() => {
                      setMembershipId(member.id);
                      clearPreview();
                    }}
                  >
                    {member.displayName}
                  </button>
                ))}
              </div>
            </div>
            <div className="payroll-setup-options">
              <SettlementOptions
                paymentScope={paymentScope}
                amountType={amountType}
                disabled={busy || sharing || previewLoading || !dateTo}
                onPaymentScope={(value) => {
                  setPaymentScope(value);
                  clearPreview();
                }}
                onAmountType={(value) => {
                  setAmountType(value);
                  clearPreview();
                }}
              />
            </div>
            <button
              className={preview ? "secondary-action" : "primary-action"}
              type="submit"
              data-motion-busy={previewLoading}
              disabled={busy || sharing || previewLoading || !membershipId || !dateTo}
            >
              {previewLoading ? "正在生成结算单…" : "生成结算单"}
            </button>
          </div>
          {payable.length === 0 ? (
            <p className="empty-state">没有可查看的在职成员。</p>
          ) : (
            <SettlementCalendar
              month={month}
              range={range}
              data={
                calendar?.membershipId === membershipId && calendar.month === month
                  ? calendar
                  : null
              }
              loading={calendarLoading}
              error={calendarError}
              failed={calendarFailed}
              disabled={busy || sharing || previewLoading}
              onMonth={setMonth}
              onDate={(date) => {
                setRange((current) => selectSettlementDate(current, date));
                clearPreview();
              }}
              retry={() => setCalendarEpoch((value) => value + 1)}
            />
          )}
        </form>
        {preview ? (
          <section
            className="payroll-statement"
            data-motion-content
            aria-label="结算单汇总"
            aria-busy={previewLoading}
          >
            <header className="payroll-statement-heading">
              <h2>{preview.employee.displayName}</h2>
              <span
                key={String(alreadyRegistered)}
                data-motion-change
                className={`payroll-payment-status${alreadyRegistered ? " is-confirmed" : ""}`}
              >
                {!preview.records.length
                  ? preview.handoffEarnings?.length
                    ? "接手分成已付"
                    : "无可结算记工"
                  : isOwnerPreview || !preview.payment
                    ? "仅查看结算"
                    : alreadyRegistered
                      ? "已确认结清"
                      : "待付款确认"}
              </span>
            </header>
            <div className="payroll-statement-scope">
              <p>
                <time dateTime={preview.dateFrom}>{preview.dateFrom}</time>
                <span>至</span>
                <time dateTime={preview.dateTo}>{preview.dateTo}</time>
                <span>
                  {locale === "en-US"
                    ? `${preview.records.length} records`
                    : `${preview.records.length} 笔记工`}
                </span>
              </p>
            </div>
            <SettlementSummary preview={preview} layout="ledger" />
            {!isOwnerPreview && preview.payment && (
              <section className="settlement-payment" aria-label="付款登记">
                <h3>付款登记</h3>
                {payout && (
                  <fieldset
                    className="settlement-options"
                    disabled={busy || previewLoading || alreadyRegistered}
                  >
                    <legend>{t("实际发放方式")}</legend>
                    <div>
                      {(
                        [
                          ["CASH", t("待发现金"), payout.cashCents],
                          ["CHECK", t("待开支票"), payout.checkCents],
                          ...(payout.legacyCents > 0
                            ? [["LEGACY", t("沿用原规则的待付款"), payout.legacyCents] as const]
                            : []),
                        ] as const
                      ).map(([key, label, cents]) => (
                        <label key={key}>
                          <input
                            type="radio"
                            name={`payout-${paymentErrorId}`}
                            checked={channel === key}
                            disabled={cents === 0}
                            onChange={() => {
                              setPaymentChannel(key);
                              setPaid("");
                              setDeduction("");
                            }}
                          />
                          <span>
                            {label} <strong>{money(cents)}</strong>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                {payout && payout.directCents > 0 && (
                  <p className="field-help">
                    {t("小费当场已给")} <strong>{money(payout.directCents)}</strong>
                  </p>
                )}
                <div className="settlement-payment-amounts">
                  <article>
                    <span>本次未结金额</span>
                    <strong>{money(preview.payment.unsettledCents)}</strong>
                  </article>
                  <label>
                    本次实付金额（美元）
                    <NumericInput
                      disabled={paymentDisabled}
                      inputMode="decimal"
                      value={paid}
                      aria-invalid={invalidAmounts}
                      aria-describedby={invalidAmounts ? paymentErrorId : undefined}
                      onChange={(event) => setPaid(event.target.value)}
                    />
                  </label>
                  <article className="settlement-remaining-amount">
                    <span>登记后未结余额</span>
                    <strong>{invalidAmounts || remaining === null ? "—" : money(remaining)}</strong>
                  </article>
                </div>
                {!alreadyRegistered && (
                  <details className="settlement-payment-note">
                    <summary>抵扣此前付款</summary>
                    <p>
                      如有尚未计入本次余额的历史付款，可在此抵扣。此前付款应已登记到账本或现金结算中。
                    </p>
                    <label>
                      抵扣金额（美元）
                      <NumericInput
                        disabled={paymentDisabled}
                        inputMode="decimal"
                        value={deduction}
                        aria-invalid={invalidAmounts}
                        aria-describedby={invalidAmounts ? paymentErrorId : undefined}
                        onChange={(event) => setDeduction(event.target.value)}
                      />
                    </label>
                  </details>
                )}
                {invalidAmounts && (
                  <p id={paymentErrorId} role="alert">
                    金额需精确到美分，实付与抵扣合计不能超过本次未结金额。
                  </p>
                )}
              </section>
            )}
            <div className="payroll-statement-actions">
              <div className="employee-settlement-send-actions">
                {!isOwnerPreview && preview.payment && (
                  <button
                    className="primary-action"
                    type="button"
                    disabled={paymentDisabled || invalidAmounts || missingPayment}
                    onClick={settle}
                  >
                    {alreadyRegistered ? "已确认结清" : "登记付款"}
                  </button>
                )}
                <button
                  className="secondary-action"
                  type="button"
                  disabled={
                    busy ||
                    sharing ||
                    previewLoading ||
                    (!preview.records.length && !preview.handoffEarnings?.length)
                  }
                  onClick={() => void share()}
                >
                  {sharing ? "正在生成链接…" : "复制分享链接"}
                </button>
              </div>
              {shareMessage && (
                <p className="employee-settlement-send-message" role="status">
                  {t(shareMessage)}
                </p>
              )}
              {shareError && (
                <p className="employee-settlement-send-message" role="alert">
                  {t(shareError)}
                </p>
              )}
              {shareText && (
                <label className="settlement-share-link">
                  分享内容（链接 14 天有效）
                  <textarea
                    readOnly
                    rows={3}
                    value={shareText}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </label>
              )}
            </div>
          </section>
        ) : (
          <section
            className="payroll-statement payroll-statement-empty"
            aria-label="结算单预览"
            aria-busy={previewLoading}
          >
            <header>
              <h2>{previewLoading ? "正在生成结算单…" : "待生成结算单"}</h2>
              <p>生成后可核对大费、小费与未结金额。</p>
            </header>
            <dl className="payroll-selection-facts">
              <div>
                <dt>员工</dt>
                <dd>{payable.find((member) => member.id === membershipId)?.displayName ?? "—"}</dd>
              </div>
              <div>
                <dt>日期范围</dt>
                <dd>
                  {dateFrom} <span>至</span> {dateTo || t("请选择结束日期")}
                </dd>
              </div>
              <div>
                <dt>工资来源</dt>
                <dd>{scopeLabel(paymentScope)}</dd>
              </div>
              <div>
                <dt>工资类型</dt>
                <dd>{amountLabel(amountType)}</dd>
              </div>
            </dl>
            <p className="payroll-statement-notice">生成结算单不会登记付款。</p>
            <div className="payroll-statement-actions">
              <div className="employee-settlement-send-actions">
                <button className="primary-action" type="button" disabled>
                  登记付款
                </button>
                <button className="secondary-action" type="button" disabled>
                  复制分享链接
                </button>
              </div>
            </div>
          </section>
        )}
      </div>
      {preview && (
        <section className="payroll-records-panel" data-motion-content>
          <SettlementRecords preview={preview} />
        </section>
      )}
    </section>
  );
}
