"use client";

import { useId, useLayoutEffect, useState } from "react";
import { errorMessage } from "../../lib/api";
import { appHref } from "../../lib/demo-mode";
import type { MembershipSummary } from "../../lib/types";
import {
  StoreAccessForm,
  type StoreAccessMode,
  type StoreAccessTarget,
} from "../store-access-form";
import { UiIcon } from "../ui/primitives";
import { useNativeDialog } from "../use-native-dialog";

const roleText = { OWNER: "店主", MANAGER: "经理", EMPLOYEE: "员工" } as const;

function workspaceHref(storeId: string) {
  return appHref(`/?store=${encodeURIComponent(storeId)}`);
}

export function ProfileStores({
  memberships,
  current,
  firstName,
  onRefreshMemberships,
}: {
  memberships: MembershipSummary[];
  current: MembershipSummary | undefined;
  firstName: string;
  onRefreshMemberships: () => Promise<MembershipSummary[]>;
}) {
  const id = useId();
  const [dialog, dialogRef, closeDialog] = useNativeDialog();
  const [mode, setMode] = useState<StoreAccessMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestedStores, setRequestedStores] = useState<StoreAccessTarget[]>([]);
  const [checking, setChecking] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<{ text: string; error?: boolean } | null>(
    null,
  );
  const otherStores = memberships.filter(({ store }) => store.id !== current?.store.id);
  const unconfirmedStores = requestedStores.filter(
    ({ id }) => !memberships.some(({ store }) => store.id === id),
  );

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!mode || !element || element.open) return;
    element.showModal();
    element.querySelector("input")?.focus({ preventScroll: true });
  }, [dialog, mode]);

  function dismissDialog() {
    closeDialog();
    setMode(null);
  }

  async function checkApproval() {
    setChecking(true);
    setCheckFeedback(null);
    try {
      const refreshed = await onRefreshMemberships();
      const granted = new Set(refreshed.map(({ store }) => store.id));
      setRequestedStores((stores) => stores.filter(({ id }) => !granted.has(id)));
      setCheckFeedback({
        text: unconfirmedStores.some(({ id }) => granted.has(id))
          ? "已获准加入的店铺已更新到列表。"
          : "店铺列表暂无新增。",
      });
    } catch (caught) {
      setCheckFeedback({ text: errorMessage(caught), error: true });
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="manage-card profile-stores" aria-labelledby={`${id}-heading`}>
      <div className="manage-heading">
        <h2 id={`${id}-heading`}>我的店铺</h2>
      </div>
      {current ? (
        <div className="profile-current-store">
          <div>
            <span className="profile-current-store__label">
              <UiIcon name="check" />
              当前店铺
            </span>
            <h3 translate="no">{current.store.name}</h3>
            <p>{roleText[current.role]}</p>
          </div>
          <a className="secondary-action button-link" href={workspaceHref(current.store.id)}>
            进入工作台
          </a>
        </div>
      ) : (
        <p className="field-help">你还没有店铺，可以创建新店或使用店铺代码申请加入。</p>
      )}

      <div className="profile-store-actions">
        <button
          type="button"
          className="profile-store-action"
          aria-haspopup="dialog"
          onClick={() => setMode("create")}
        >
          <UiIcon name="plus" />
          <span>
            <strong>创建新店</strong>
            <small>以店主身份开设新店</small>
          </span>
          <UiIcon name="arrow" />
        </button>
        <button
          type="button"
          className="profile-store-action"
          aria-haspopup="dialog"
          onClick={() => setMode("join")}
        >
          <UiIcon name="store" />
          <span>
            <strong>加入已有店铺</strong>
            <small>使用 6 位店铺代码</small>
          </span>
          <UiIcon name="arrow" />
        </button>
      </div>

      {unconfirmedStores.length > 0 && (
        <section className="profile-store-requests" aria-labelledby={`${id}-requests`}>
          <h3 id={`${id}-requests`}>加入申请已提交</h3>
          <ul>
            {unconfirmedStores.map((store) => (
              <li key={store.id} translate="no">
                {store.name}
              </li>
            ))}
          </ul>
          <p className="field-help">店主或经理批准后，可检查审批结果来更新店铺列表。</p>
          <button
            className="secondary-action"
            type="button"
            disabled={checking}
            onClick={() => void checkApproval()}
          >
            {checking ? "正在检查…" : "检查审批结果"}
          </button>
        </section>
      )}
      <div role="status">
        {checkFeedback && !checkFeedback.error && (
          <p className="field-help">{checkFeedback.text}</p>
        )}
      </div>
      {checkFeedback?.error && (
        <p className="form-error" role="alert">
          {checkFeedback.text}
        </p>
      )}

      {otherStores.length > 0 && (
        <section className="profile-other-stores" aria-labelledby={`${id}-others`}>
          <h3 id={`${id}-others`}>其他店铺</h3>
          <ul>
            {otherStores.map(({ id, store, role }) => (
              <li key={id}>
                <a className="profile-other-store" href={workspaceHref(store.id)}>
                  <span>
                    <strong translate="no">{store.name}</strong>
                    <small>{roleText[role]}</small>
                  </span>
                  <span className="profile-other-store__action">
                    切换
                    <UiIcon name="arrow" />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <dialog
        ref={dialogRef}
        className="store-access-dialog"
        aria-labelledby={`${id}-dialog-title`}
        onCancel={(event) => {
          event.preventDefault();
          if (!busy) dismissDialog();
        }}
      >
        {mode && (
          <>
            <div className="modal-heading">
              <h2 id={`${id}-dialog-title`}>{mode === "create" ? "创建新店" : "加入已有店铺"}</h2>
              <button
                className="close-button"
                type="button"
                disabled={busy}
                onClick={dismissDialog}
              >
                关闭
              </button>
            </div>
            <StoreAccessForm
              mode={mode}
              firstName={firstName}
              onBusyChange={setBusy}
              onGranted={(store) => window.location.assign(workspaceHref(store.id))}
              onPending={(store) => {
                setRequestedStores((stores) =>
                  stores.some(({ id }) => id === store.id) ? stores : [...stores, store],
                );
                setCheckFeedback(null);
                dismissDialog();
              }}
            />
          </>
        )}
      </dialog>
    </section>
  );
}
