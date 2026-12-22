"use client";

import { useDecision } from "../decision-dialog";
import { animateOverlayExit, withButtonMotion } from "../ui/interaction-motion";

import { useEffect, useState } from "react";
import { apiRequest, errorMessage } from "../../lib/api";
import { formatUsd } from "../../lib/money";
import { useStoreRealtime } from "../../lib/realtime";
import { manageRefreshScope } from "../../lib/realtime-scope";
import { createRefreshQueue } from "../../lib/refresh-queue";
import type { DeletedGiftCardSale, DeletedWorkRecord } from "../../lib/types";
import { MobileDataCard, RecordFacts, ResponsiveDataView } from "../ui/responsive-data-view";

const time = (value: string) =>
  new Date(value).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" });

/**
 * The deleted lists are read only while this tab is shown: on every mount (so a tab switch never shows stale lists),
 * after a restore, and for realtime changes that can change them (work records, gift-card sales, `store` such as a data
 * import, unknown entities and full resyncs). A list whose read failed offers a reload, and its error clears once a
 * later read of it succeeds; a failed realtime read also stays failed in the channel, whose fallback retries it.
 */
function useDeletedLists(storeId: string) {
  const [records, setRecords] = useState<DeletedWorkRecord[] | null>(null);
  const [giftCardSales, setGiftCardSales] = useState<DeletedGiftCardSale[] | null>(null);
  const [errors, setErrors] = useState<Partial<Record<DeletedList, string>>>({});
  const [queues] = useState(() => {
    const tracked = (list: DeletedList, read: () => Promise<void>) =>
      createRefreshQueue(async () => {
        try {
          await read();
          setErrors((current) => {
            const { [list]: _cleared, ...rest } = current;
            return rest;
          });
        } catch (caught) {
          setErrors((current) => ({ ...current, [list]: errorMessage(caught) }));
          throw caught;
        }
      });
    return {
      records: tracked("records", async () =>
        setRecords(
          await apiRequest<DeletedWorkRecord[]>(`/stores/${storeId}/work-records/deleted`),
        ),
      ),
      giftCardSales: tracked("giftCardSales", async () =>
        setGiftCardSales(
          await apiRequest<DeletedGiftCardSale[]>(`/stores/${storeId}/gift-card-sales/deleted`),
        ),
      ),
    };
  });
  useEffect(() => {
    // Failures are shown per list, with a reload.
    void Promise.all([queues.records.request(), queues.giftCardSales.request()]).catch(
      () => undefined,
    );
  }, [queues]);
  // The mount read above is this listener's first read; later frames refresh only the affected list.
  useStoreRealtime(
    storeId,
    (change) => {
      const scope = manageRefreshScope(change);
      return Promise.all([
        scope === "all" || scope.has("deletedRecords") ? queues.records.request() : undefined,
        scope === "all" || scope.has("deletedGiftCardSales")
          ? queues.giftCardSales.request()
          : undefined,
      ]).then(() => undefined);
    },
    { initialRead: false },
  );
  const reload = (list: DeletedList) =>
    list === "records" ? queues.records.request() : queues.giftCardSales.request();
  const error = [...new Set(Object.values(errors))].join("；");
  const failed = Object.keys(errors) as DeletedList[];
  return { records, giftCardSales, error, failed, reload };
}

type DeletedList = "records" | "giftCardSales";

/** The recovery tab of the manage page: reads its own lists while it is shown. */
export function RecoveryTab({
  storeId,
  busy,
  run,
}: {
  storeId: string;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  const { records, giftCardSales, error, failed, reload } = useDeletedLists(storeId);
  return (
    <RecoveryPanel
      storeId={storeId}
      records={records}
      giftCardSales={giftCardSales}
      error={error}
      failed={failed}
      busy={busy}
      run={run}
      reload={reload}
    />
  );
}

export function RecoveryPanel({
  storeId,
  records,
  giftCardSales,
  error,
  failed = [],
  busy,
  run,
  reload,
}: {
  storeId: string;
  records: DeletedWorkRecord[] | null;
  giftCardSales: DeletedGiftCardSale[] | null;
  error?: string;
  /** Lists whose last read failed: one that never loaded offers a reload instead of the loading state. */
  failed?: readonly DeletedList[];
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  reload: (list: DeletedList) => Promise<void>;
}) {
  const decision = useDecision();
  const restoreRecord = async (record: DeletedWorkRecord, button: HTMLButtonElement) => {
    if (
      !(await decision.confirm(
        record.status === "PLACEHOLDER"
          ? `确认恢复 ${record.employee.displayName} 的这张占位小卡吗？恢复后只在主表占位，不计入财务。`
          : `确认恢复 ${record.employee.displayName} 的这条记工吗？恢复后会重新计入财务。`,
      ))
    )
      return;
    await withButtonMotion(button, () =>
      run(async () => {
        await apiRequest(`/stores/${storeId}/work-records/${record.id}/restore`, {
          method: "POST",
          idempotent: true,
          body: { version: record.version },
        });
        animateOverlayExit(button.closest<HTMLElement>("tr, li"), { backdrop: false, y: -4 });
        await reload("records");
      }),
    );
  };
  const restoreSale = async (sale: DeletedGiftCardSale, button: HTMLButtonElement) => {
    if (
      !(await decision.confirm(
        `确认恢复礼物卡 ${sale.serialNumber} 的销售记录吗？恢复后会重新计入店铺收入。`,
      ))
    )
      return;
    await withButtonMotion(button, () =>
      run(async () => {
        await apiRequest(`/stores/${storeId}/gift-card-sales/${sale.id}/restore`, {
          method: "POST",
          idempotent: true,
          body: { version: sale.version },
        });
        animateOverlayExit(button.closest<HTMLElement>("tr, li"), { backdrop: false, y: -4 });
        await reload("giftCardSales");
      }),
    );
  };
  const recordAction = (record: DeletedWorkRecord) => (
    <button
      className="primary-action compact"
      disabled={busy}
      type="button"
      onClick={(event) => void restoreRecord(record, event.currentTarget)}
    >
      {record.status === "PLACEHOLDER" ? "恢复占位" : "恢复记工"}
    </button>
  );
  const recordName = (record: DeletedWorkRecord) =>
    record.status === "PLACEHOLDER" ? "占位" : (record.serviceSnapshot?.shortName ?? "待选项目");
  const recordAmount = (record: DeletedWorkRecord) =>
    record.status === "PLACEHOLDER"
      ? "—"
      : record.serviceSnapshot
        ? formatUsd(record.grossFeeBaseCents)
        : "未填写";
  const pending = (list: DeletedList) =>
    failed.includes(list) ? (
      <p className="empty-state">
        <button
          className="secondary-action compact"
          type="button"
          onClick={() => void reload(list).catch(() => undefined)}
        >
          重新加载
        </button>
      </p>
    ) : (
      <p className="empty-state" role="status">
        正在读取…
      </p>
    );
  const saleAction = (sale: DeletedGiftCardSale) => (
    <button
      className="primary-action compact"
      disabled={busy}
      type="button"
      onClick={(event) => void restoreSale(sale, event.currentTarget)}
    >
      恢复卖卡记录
    </button>
  );

  return (
    <section className="manage-section">
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <section className="manage-card">
        <div className="manage-heading">
          <div>
            <h2>记工回收站</h2>
          </div>
          {records && <span className="status-chip">{records.length} 条</span>}
        </div>
        {!records ? (
          pending("records")
        ) : records.length === 0 ? (
          <p className="empty-state">目前没有已删除的记工记录。</p>
        ) : (
          <ResponsiveDataView
            desktop={
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>营业日</th>
                      <th>员工</th>
                      <th>项目</th>
                      <th>开始时间</th>
                      <th>大费基数</th>
                      <th>删除时间</th>
                      <th>删除原因</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((record) => (
                      <tr key={record.id}>
                        <td>{record.businessDate.slice(0, 10)}</td>
                        <td>{record.employee.displayName}</td>
                        <td>{recordName(record)}</td>
                        <td>{time(record.startAt)}</td>
                        <td>{recordAmount(record)}</td>
                        <td>{record.deletedAt ? time(record.deletedAt) : "—"}</td>
                        <td>{record.deleteReason || "未填写"}</td>
                        <td>{recordAction(record)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            }
          >
            <ul className="mobile-data-list">
              {records.map((record) => (
                <li key={record.id}>
                  <MobileDataCard
                    title={record.employee.displayName}
                    subtitle={`${record.businessDate.slice(0, 10)} · ${recordName(record)}`}
                    actions={recordAction(record)}
                  >
                    <RecordFacts
                      items={[
                        ...(record.status === "PLACEHOLDER"
                          ? []
                          : [{ label: "大费基数", value: recordAmount(record) }]),
                        { label: "开始时间", value: time(record.startAt) },
                        {
                          label: "删除时间",
                          value: record.deletedAt ? time(record.deletedAt) : "—",
                        },
                        { label: "删除原因", value: record.deleteReason || "未填写", wide: true },
                      ]}
                    />
                  </MobileDataCard>
                </li>
              ))}
            </ul>
          </ResponsiveDataView>
        )}
      </section>
      <section className="manage-card">
        <div className="manage-heading">
          <div>
            <h2>礼物卡销售回收站</h2>
          </div>
          {giftCardSales && <span className="status-chip">{giftCardSales.length} 条</span>}
        </div>
        {!giftCardSales ? (
          pending("giftCardSales")
        ) : giftCardSales.length === 0 ? (
          <p className="empty-state">目前没有已删除的礼物卡销售记录。</p>
        ) : (
          <ResponsiveDataView
            desktop={
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>营业日</th>
                      <th>序列号／用户名</th>
                      <th>金额</th>
                      <th>操作人</th>
                      <th>删除时间</th>
                      <th>删除原因</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {giftCardSales.map((sale) => (
                      <tr key={sale.id}>
                        <td>{sale.businessDate.slice(0, 10)}</td>
                        <td>{sale.isOnline ? `用户名 ${sale.serialNumber}` : sale.serialNumber}</td>
                        <td>{formatUsd(sale.amountCents)}</td>
                        <td>{sale.operator.displayName}</td>
                        <td>{sale.deletedAt ? time(sale.deletedAt) : "—"}</td>
                        <td>{sale.deleteReason || "未填写"}</td>
                        <td>{saleAction(sale)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            }
          >
            <ul className="mobile-data-list">
              {giftCardSales.map((sale) => (
                <li key={sale.id}>
                  <MobileDataCard
                    title={`${sale.isOnline ? "网上卖卡 · 用户名" : "礼物卡"} ${sale.serialNumber}`}
                    subtitle={sale.businessDate.slice(0, 10)}
                    actions={saleAction(sale)}
                  >
                    <RecordFacts
                      items={[
                        { label: "金额", value: formatUsd(sale.amountCents) },
                        { label: "操作人", value: sale.operator.displayName },
                        { label: "删除时间", value: sale.deletedAt ? time(sale.deletedAt) : "—" },
                        { label: "删除原因", value: sale.deleteReason || "未填写", wide: true },
                      ]}
                    />
                  </MobileDataCard>
                </li>
              ))}
            </ul>
          </ResponsiveDataView>
        )}
      </section>
    </section>
  );
}
