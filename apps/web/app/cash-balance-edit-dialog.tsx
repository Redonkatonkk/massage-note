"use client";

import { useEffect, useId, useRef, useState } from "react";
import { apiRequest, errorMessage } from "../lib/api";
import { draftCents } from "../lib/money";
import type { StoreDetails } from "../lib/types";
import { useLanguage } from "./language-provider";
import {
  CashSettlementSettings,
  cashSettlementDraft,
  cashSettlementPayload,
} from "./manage/cash-settlement-settings";
import { useNativeDialog } from "./use-native-dialog";

export function CashBalanceEditDialog({
  mode,
  store,
  businessDate,
  onClose,
  onSaved,
}: {
  mode: "settings" | "adjustment";
  store: StoreDetails;
  businessDate: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const titleId = useId();
  const [dialog, dialogRef, closeDialog] = useNativeDialog();
  const [settings, setSettings] = useState(() => cashSettlementDraft(store));
  const [settingsVersion] = useState(store.version);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const submission = useRef<{ payload: string; key: string } | null>(null);
  const editingSettings = mode === "settings";
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [dialog]);

  function dismiss() {
    if (inFlight.current) return;
    closeDialog();
    onClose();
  }

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      let body;
      if (editingSettings) {
        body = { version: settingsVersion, ...cashSettlementPayload(settings) };
      } else {
        const text = amount.trim();
        const absolute = draftCents(text.replace(/^[+-]/, ""));
        if (!absolute) throw new Error(t("请输入非零现金金额，最多两位小数"));
        body = {
          businessDate,
          amountCents: text.startsWith("-") ? -absolute : absolute,
          note: note.trim(),
        };
      }
      const payload = JSON.stringify(body);
      if (submission.current?.payload !== payload)
        submission.current = { payload, key: crypto.randomUUID() };
      await apiRequest(`/stores/${store.id}${editingSettings ? "" : "/cash-adjustments"}`, {
        method: editingSettings ? "PATCH" : "POST",
        headers: { "Idempotency-Key": submission.current.key },
        idempotent: true,
        body,
      });
    } catch (caught) {
      setError(errorMessage(caught));
      return;
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
    dismiss();
    await onSaved();
  }

  return (
    <dialog
      ref={dialogRef}
      className="board-delivery-dialog cash-balance-edit-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <header className="modal-heading">
        <h2 id={titleId}>{t(editingSettings ? "店铺现金设置" : "现金变动")}</h2>
        <button className="close-button" type="button" disabled={saving} onClick={dismiss}>
          {t("关闭")}
        </button>
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {editingSettings ? (
          <CashSettlementSettings value={settings} onChange={setSettings} disabled={saving} />
        ) : (
          <>
            <time dateTime={businessDate}>{businessDate}</time>
            <label className="field-label">
              {t("现金变动金额（美元）")}
              <input
                type="text"
                inputMode="text"
                placeholder="+20.00 / -8.50"
                required
                disabled={saving}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label className="field-label">
              {t("备注（可空）")}
              <textarea
                rows={2}
                maxLength={500}
                disabled={saving}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <footer className="cash-balance-edit-dialog__actions">
          <button className="primary-action" type="submit" disabled={saving}>
            {t(saving ? "保存中…" : "保存")}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
