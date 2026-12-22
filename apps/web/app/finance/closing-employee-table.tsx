"use client";

import { formatUsdPrecise } from "../../lib/money";
import { dailyCashDueCents, isDailyCashSettled } from "../../lib/payroll-settlement";
import type { CashSettlementRow, ClosingEmployeeTotals } from "../../lib/types";
import { useLanguage } from "../language-provider";
import { MobileDataCard, RecordFacts, ResponsiveDataView } from "../ui/responsive-data-view";

function cashDue(row: CashSettlementRow) {
  const inherited = row.dailySettlementEnabled
    ? (row.dailySettlementPayoutCents ?? 0)
    : row.cashAllocatedServiceWageCents;
  return dailyCashDueCents(row.status, inherited, row.payout);
}

export function CashSettlementStatus({ row }: { row: CashSettlementRow }) {
  const { locale, t } = useLanguage();
  const due = cashDue(row);
  return row.payout && due > 0
    ? `${t("当天待发现金")} ${formatUsdPrecise(due, locale)}`
    : t(isDailyCashSettled(row.status, row.payout) ? "现金已日结" : "现金尚未结清");
}

export function CashSettlementDetails({ row }: { row: CashSettlementRow }) {
  const { locale } = useLanguage();
  return (
    <details className="closing-cash-details">
      <summary>现金明细</summary>
      <dl>
        <div>
          <dt>现金大费</dt>
          <dd>{formatUsdPrecise(row.cashServiceCents, locale)}</dd>
        </div>
        <div>
          <dt>现金小费</dt>
          <dd>{formatUsdPrecise(row.cashTipCents, locale)}</dd>
        </div>
        <div>
          <dt>共收到现金</dt>
          <dd>{formatUsdPrecise(row.cashReceivedCents, locale)}</dd>
        </div>
        <div>
          <dt>现金对应工资</dt>
          <dd>{formatUsdPrecise(row.cashAllocatedServiceWageCents, locale)}</dd>
        </div>
        <div>
          <dt>实际取得工资</dt>
          <dd>{formatUsdPrecise(row.cashAcquiredServiceWageCents, locale)}</dd>
        </div>
        <div>
          <dt>工资缺口</dt>
          <dd>{formatUsdPrecise(row.cashWageShortfallCents, locale)}</dd>
        </div>
        <div>
          <dt>员工留存现金</dt>
          <dd>{formatUsdPrecise(row.cashRetainedCents, locale)}</dd>
        </div>
        {row.dailySettlementEnabled && (
          <div>
            <dt>
              {row.payout
                ? locale === "en-US"
                  ? "Wages under inherited rules"
                  : "按原规则日结"
                : locale === "en-US"
                  ? "Daily wages to pay (excluding cash tips)"
                  : "每日结清应发工资（不含现金小费）"}
            </dt>
            <dd>{formatUsdPrecise(row.dailySettlementPayoutCents ?? 0, locale)}</dd>
          </div>
        )}
        <div>
          <dt>应交店铺现金</dt>
          <dd>{formatUsdPrecise(row.cashToSubmitToStoreCents, locale)}</dd>
        </div>
        {row.payout && (
          <>
            <div>
              <dt>当天待发现金</dt>
              <dd>{formatUsdPrecise(cashDue(row), locale)}</dd>
            </div>
            <div>
              <dt>小费当场已给</dt>
              <dd>{formatUsdPrecise(row.payout.directCents, locale)}</dd>
            </div>
          </>
        )}
      </dl>
      <p className="cash-settlement-meta">
        <span>备注：{row.note || "未填写"}</span>
        <span>结算人：{row.settledByDisplayName || "尚未结算"}</span>
        <span>
          结算时间：{row.settledAt ? new Date(row.settledAt).toLocaleString(locale) : "尚未结算"}
        </span>
      </p>
    </details>
  );
}

export function ClosingEmployeeTable({
  employees,
  cashRows,
  busy,
  cashLoadFailed,
  onReloadCash,
  onSettleAll,
  onToggleCash,
}: {
  employees: ClosingEmployeeTotals[];
  cashRows: CashSettlementRow[] | null;
  busy: boolean;
  cashLoadFailed: boolean;
  onReloadCash: () => void;
  onSettleAll: () => void;
  onToggleCash: (row: CashSettlementRow) => void;
}) {
  const { locale, t } = useLanguage();
  const cashByMember = new Map(cashRows?.map((row) => [row.membershipId, row]));
  const cashAction = (cash: CashSettlementRow | undefined) => (
    <button
      className="table-action"
      type="button"
      disabled={busy || !cash}
      onClick={() => {
        if (cash) onToggleCash(cash);
      }}
    >
      {t(cash && isDailyCashSettled(cash.status, cash.payout) ? "取消交接" : "确认现金交接")}
    </button>
  );
  return (
    <>
      <div className="closing-employee-heading">
        <h2 className="table-title">每位员工日结检查</h2>
        <button
          className="primary-action"
          type="button"
          disabled={
            busy ||
            !cashRows?.length ||
            cashRows.every((row) => isDailyCashSettled(row.status, row.payout))
          }
          onClick={onSettleAll}
        >
          {t("确认全部现金交接")}
        </button>
      </div>
      {!cashRows && (
        <p className="field-help">
          {cashLoadFailed ? "现金结算暂不可用" : "正在加载现金结算…"}
          {cashLoadFailed && (
            <button
              className="secondary-action compact"
              type="button"
              disabled={busy}
              onClick={onReloadCash}
            >
              重新加载现金
            </button>
          )}
        </p>
      )}
      <ResponsiveDataView
        desktop={
          <div className="table-scroll">
            <table className="data-table closing-employee-table">
              <thead>
                <tr>
                  <th>员工</th>
                  <th>单数</th>
                  <th>大费基数</th>
                  <th>折扣</th>
                  <th>折后大费</th>
                  <th>小费</th>
                  <th>应得工资</th>
                  <th>待结账</th>
                  <th>应交店铺现金</th>
                  <th>员工留存现金</th>
                  <th>现金结清状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {employees.map((employee) => {
                  const cash = cashByMember.get(employee.membershipId);
                  return (
                    <tr key={employee.membershipId}>
                      <td>{employee.displayName}</td>
                      <td>{employee.recordCount}</td>
                      <td>{formatUsdPrecise(employee.grossFeeBaseCents, locale)}</td>
                      <td>{formatUsdPrecise(employee.discountTotalCents, locale)}</td>
                      <td>{formatUsdPrecise(employee.discountedFeePerformanceCents, locale)}</td>
                      <td>{formatUsdPrecise(employee.totalTipCents, locale)}</td>
                      <td>{formatUsdPrecise(employee.employeeIncomeCents, locale)}</td>
                      <td>{employee.incompleteRecordCount}</td>
                      <td>
                        {cash ? formatUsdPrecise(cash.cashToSubmitToStoreCents, locale) : "—"}
                      </td>
                      <td>{cash ? formatUsdPrecise(cash.cashRetainedCents, locale) : "—"}</td>
                      <td>
                        {cash ? (
                          <>
                            <span key={cash.status} data-motion-change>
                              <CashSettlementStatus row={cash} />
                            </span>
                            <CashSettlementDetails row={cash} />
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>{cashAction(cash)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        }
      >
        <ul className="mobile-data-list">
          {employees.map((employee) => {
            const cash = cashByMember.get(employee.membershipId);
            return (
              <li key={employee.membershipId}>
                <MobileDataCard
                  title={employee.displayName}
                  subtitle={`${employee.recordCount} 单`}
                  status={
                    cash ? (
                      <span
                        key={cash.status}
                        data-motion-change
                        className={`status-chip${isDailyCashSettled(cash.status, cash.payout) ? "" : " warning"}`}
                      >
                        <CashSettlementStatus row={cash} />
                      </span>
                    ) : (
                      "现金结算暂不可用"
                    )
                  }
                  actions={cashAction(cash)}
                >
                  <RecordFacts
                    items={[
                      {
                        label: "应得工资",
                        value: formatUsdPrecise(employee.employeeIncomeCents, locale),
                      },
                      { label: "待结账", value: employee.incompleteRecordCount },
                      {
                        label: "应交店铺现金",
                        value: cash ? formatUsdPrecise(cash.cashToSubmitToStoreCents, locale) : "—",
                      },
                      {
                        label: "员工留存现金",
                        value: cash ? formatUsdPrecise(cash.cashRetainedCents, locale) : "—",
                      },
                    ]}
                  />
                  <details className="mobile-data-card__details">
                    <summary>工资与记工明细</summary>
                    <RecordFacts
                      items={[
                        {
                          label: "大费基数",
                          value: formatUsdPrecise(employee.grossFeeBaseCents, locale),
                        },
                        {
                          label: "折扣",
                          value: formatUsdPrecise(employee.discountTotalCents, locale),
                        },
                        {
                          label: "折后大费",
                          value: formatUsdPrecise(employee.discountedFeePerformanceCents, locale),
                        },
                        { label: "小费", value: formatUsdPrecise(employee.totalTipCents, locale) },
                      ]}
                    />
                    {cash && <CashSettlementDetails row={cash} />}
                  </details>
                </MobileDataCard>
              </li>
            );
          })}
        </ul>
      </ResponsiveDataView>
      {employees.length === 0 && <p className="empty-state">当日没有记工，无需现金结算。</p>}
    </>
  );
}
