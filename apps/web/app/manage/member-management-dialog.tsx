"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { apiRequest, errorMessage, refreshReadTimeoutMs } from "../../lib/api";
import { fullTimePartTimeDispatchRule } from "@massage-note/contracts";
import { useStoreRealtime } from "../../lib/realtime";
import { manageRefreshScope } from "../../lib/realtime-scope";
import { createRefreshQueue } from "../../lib/refresh-queue";
import type { CatalogResponse, JoinRequest, StoreDetails, StoreMember } from "../../lib/types";
import { useDecision } from "../decision-dialog";
import { useLanguage } from "../language-provider";
import { useNativeDialog } from "../use-native-dialog";
import { MembersPanel } from "./members-panel";

export function MemberManagementDialog({
  store,
  members,
  busy,
  run,
  onMembersChanged,
  onDismiss,
}: {
  store: StoreDetails;
  members: StoreMember[];
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  onMembersChanged: () => Promise<void>;
  onDismiss: () => void;
}) {
  const { t } = useLanguage();
  const decision = useDecision();
  const titleId = useId();
  const [dialog, dialogRef] = useNativeDialog(true);
  const [dirty, setDirty] = useState(false);
  const [data, setData] = useState<{ requests: JoinRequest[]; catalog: CatalogResponse } | null>(
    null,
  );
  const [error, setError] = useState("");
  const refresh = useRef<ReturnType<typeof createRefreshQueue> | null>(null);

  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [dialog]);

  useEffect(() => {
    const controller = new AbortController();
    const queue = createRefreshQueue(async () => {
      const base = `/stores/${store.id}`;
      const options = { signal: controller.signal, timeoutMs: refreshReadTimeoutMs };
      try {
        // The board already supplies the roster. Management also needs pending requests and historical item names.
        const [requests, catalog] = await Promise.all([
          apiRequest<JoinRequest[]>(`${base}/join-requests`, options),
          apiRequest<CatalogResponse>(`${base}/catalog?includeDeleted=true`, options),
        ]);
        if (controller.signal.aborted) return;
        setData({ requests, catalog });
        setError("");
      } catch (caught) {
        if (!controller.signal.aborted) setError(errorMessage(caught));
      }
    });
    refresh.current = queue;
    void queue.request();
    return () => {
      queue.dispose();
      controller.abort();
      refresh.current = null;
    };
  }, [store.id]);

  useStoreRealtime(
    store.id,
    (change) => {
      const scope = manageRefreshScope(change);
      if (scope === "all" || scope.has("joinRequests") || scope.has("catalog"))
        return refresh.current?.request();
    },
    { initialRead: false },
  );

  async function close() {
    if (busy || (dirty && !(await decision.confirm(t("有未保存的修改，确认放弃吗？"))))) return;
    onDismiss();
  }

  return (
    <dialog
      ref={dialogRef}
      className="board-delivery-dialog member-management-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        void close();
      }}
    >
      <header className="modal-heading">
        <h2 id={titleId}>成员管理</h2>
        <button className="close-button" type="button" autoFocus disabled={busy} onClick={close}>
          关闭
        </button>
      </header>
      <div className="member-management-dialog__body">
        {error && (
          <div className="member-management-dialog__error">
            <p className="form-error" role="alert">
              {error}
            </p>
            <button
              className="secondary-action compact"
              type="button"
              onClick={() => void refresh.current?.request()}
            >
              重试
            </button>
          </div>
        )}
        {data ? (
          <MembersPanel
            storeId={store.id}
            dailyRankingEnabled={
              store.automaticDispatchEnabled &&
              store.dispatchRuleId === fullTimePartTimeDispatchRule
            }
            members={members}
            requests={data.requests}
            catalog={data.catalog}
            busy={busy}
            run={run}
            reload={async () => {
              await Promise.all([onMembersChanged(), refresh.current?.requestOwn()]);
            }}
            onDirtyChange={setDirty}
          />
        ) : (
          !error && <p role="status">正在加载…</p>
        )}
      </div>
    </dialog>
  );
}
