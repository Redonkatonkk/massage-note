"use client";

import { NumericInput } from "./numeric-input";
import { useOverlayExitRef } from "./ui/interaction-motion";

import { useDecision } from "./decision-dialog";

import { useAutoDismissState } from "./use-auto-dismiss-state";
import { GiftCardIdentityField } from "./gift-card-identity-field";
import { RecordTrack } from "./record-track";
import { UiIcon } from "./ui/primitives";

import { useMemo, useState } from "react";
import { isGiftCardSerialNumber } from "@massage-note/contracts";
import { apiRequest, errorMessage } from "../lib/api";
import { giftCardActualDiscount, giftCardSerialNumberForCreate } from "../lib/gift-card";
import { cents, draftCents, formatMoneyInput, formatUsd } from "../lib/money";
import type { GiftCardSale, StoreDetails, StoreMember } from "../lib/types";

interface GiftCardSalesProps {
  storeId: string;
  businessDate: string;
  sales: GiftCardSale[];
  nextSerialNumber: string;
  discountSettings: Pick<
    StoreDetails,
    "giftCardAutoDiscountEnabled" | "giftCardAutoDiscountThresholdCents" | "giftCardAutoDiscountBps"
  >;
  members: StoreMember[];
  defaultOperatorMembershipId: string;
  canEdit: boolean;
  onReload: () => Promise<void>;
}

function money(cents: number): string {
  return formatUsd(cents);
}

function dollars(cents: number): string {
  return formatMoneyInput(cents);
}

export function GiftCardSales({
  storeId,
  businessDate,
  sales,
  nextSerialNumber,
  discountSettings,
  members,
  defaultOperatorMembershipId,
  canEdit,
  onReload,
}: GiftCardSalesProps) {
  const decision = useDecision();
  const activeMembers = useMemo(
    () => members.filter((member) => member.status === "ACTIVE" && !member.deletedAt),
    [members],
  );
  const [editing, setEditing] = useState<GiftCardSale | null | undefined>(undefined);
  const [serialNumber, setSerialNumber] = useState("");
  const [serialNumberWasEdited, setSerialNumberWasEdited] = useState(false);
  const [faceValueAmount, setFaceValueAmount] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [cardAmount, setCardAmount] = useState("");
  const [operatorMembershipId, setOperatorMembershipId] = useState(defaultOperatorMembershipId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useAutoDismissState("");
  const [notice, setNotice] = useAutoDismissState("");

  const cashCents = draftCents(cashAmount.trim() || "0");
  const cardCents = draftCents(cardAmount.trim() || "0");
  const totalCents =
    cashCents !== null && cardCents !== null && Number.isSafeInteger(cashCents + cardCents)
      ? cashCents + cardCents
      : null;
  const faceValueCents = draftCents(faceValueAmount);
  const discountThresholdCents = editing
    ? editing.discountThresholdCents
    : discountSettings.giftCardAutoDiscountEnabled
      ? discountSettings.giftCardAutoDiscountThresholdCents
      : 0;
  const discountRateBps = editing
    ? editing.discountRateBps
    : discountSettings.giftCardAutoDiscountEnabled
      ? discountSettings.giftCardAutoDiscountBps
      : 0;
  const discountCents =
    faceValueCents !== null &&
    faceValueCents >= discountThresholdCents &&
    discountThresholdCents > 0 &&
    discountRateBps > 0
      ? Number((BigInt(faceValueCents) * BigInt(discountRateBps) + 5_000n) / 10_000n)
      : 0;
  const payableCents = faceValueCents === null ? null : faceValueCents - discountCents;

  function openCreate() {
    setNotice("");
    setEditing(null);
    setSerialNumber(isGiftCardSerialNumber(nextSerialNumber) ? nextSerialNumber : "");
    setSerialNumberWasEdited(false);
    setFaceValueAmount("");
    setCashAmount("");
    setCardAmount("");
    setOperatorMembershipId(
      activeMembers.some((member) => member.id === defaultOperatorMembershipId)
        ? defaultOperatorMembershipId
        : (activeMembers[0]?.id ?? ""),
    );
    setError("");
  }

  function openEdit(sale: GiftCardSale) {
    setNotice("");
    setEditing(sale);
    setSerialNumber(sale.serialNumber);
    setFaceValueAmount(dollars(sale.faceValueCents));
    setCashAmount(dollars(sale.cashCents));
    setCardAmount(dollars(sale.cardCents));
    setOperatorMembershipId(sale.operatorMembershipId);
    setError("");
  }

  const panelRef = useOverlayExitRef<HTMLElement>();

  async function save() {
    setBusy(true);
    setError("");
    try {
      const input = {
        faceValueCents: cents(faceValueAmount, "礼物卡总金额"),
        cashCents: cashAmount.trim() === "" ? 0 : cents(cashAmount, "现金金额"),
        cardCents: cardAmount.trim() === "" ? 0 : cents(cardAmount, "刷卡金额"),
        operatorMembershipId,
      };
      if (!input.operatorMembershipId) throw new Error("请选择操作人");
      if (input.faceValueCents <= 0) throw new Error("礼物卡总金额必须大于 0");
      if (totalCents === null) throw new Error("金额超出系统允许范围");
      if (input.cashCents + input.cardCents <= 0) throw new Error("礼物卡付款总额必须大于 0");
      if (
        input.cashCents + input.cardCents !== payableCents &&
        !(await decision.confirm("实际收款与折后应付金额不一致，是否按实际收款保存？"))
      )
        return;
      if (editing) {
        const editedSerialNumber = serialNumber.trim();
        if (!editedSerialNumber) throw new Error("请填写礼物卡序列号或用户名");
        await apiRequest(`/stores/${storeId}/gift-card-sales/${editing.id}`, {
          method: "PATCH",
          idempotent: true,
          body: { version: editing.version, serialNumber: editedSerialNumber, ...input },
        });
        setNotice("礼物卡销售记录已更新");
      } else {
        const customSerialNumber = giftCardSerialNumberForCreate(
          serialNumber,
          serialNumberWasEdited,
        );
        const created = await apiRequest<GiftCardSale>(`/stores/${storeId}/gift-card-sales`, {
          method: "POST",
          idempotent: true,
          body: {
            businessDate,
            ...(customSerialNumber ? { serialNumber: customSerialNumber } : {}),
            ...input,
          },
        });
        setNotice(
          `${created.isOnline ? "网上卖卡 · 用户名" : "礼物卡"} ${created.serialNumber} 已记录，金额全部计入店铺收入`,
        );
      }
      setEditing(undefined);
      await onReload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing) return;
    if (
      !(await decision.confirm("确认删除这条礼物卡销售记录吗？店铺收入会同步更新。", {
        action: "删除",
        danger: true,
      }))
    )
      return;
    const answer = await decision.prompt("删除原因（可不填）", { action: "删除", danger: true });
    if (answer === null) return;
    setBusy(true);
    setError("");
    try {
      const reason = answer.trim();
      await apiRequest(`/stores/${storeId}/gift-card-sales/${editing.id}`, {
        method: "DELETE",
        idempotent: true,
        body: { version: editing.version, ...(reason ? { reason } : {}) },
      });
      setEditing(undefined);
      setNotice("礼物卡销售记录已删除");
      await onReload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className={`board-panel gift-card-sales${sales.length === 0 ? " gift-card-sales--empty" : ""}`}
      aria-label="店铺礼物卡销售"
    >
      {sales.length === 0 ? (
        <header className="gift-card-sales__compact-header">
          <div>
            <h2>礼物卡销售</h2>
          </div>
          {canEdit && (
            <button className="secondary-action compact" type="button" onClick={openCreate}>
              <span aria-hidden="true">＋</span>记录卖卡
            </button>
          )}
        </header>
      ) : (
        <>
          <header className="gift-card-sales__header">
            <h2>礼物卡销售</h2>
          </header>
          <RecordTrack
            key={`${storeId}:${businessDate}`}
            alignAddRecord={canEdit}
            movementKey={`${canEdit}:${sales.map((sale) => sale.id).join(" ")}`}
          >
            {sales.map((sale) => (
              <button
                className="record-card gift-card-sale-card"
                key={sale.id}
                type="button"
                data-motion-item={sale.id}
                data-record-unavailable={!canEdit || undefined}
                aria-disabled={!canEdit || undefined}
                aria-haspopup={canEdit ? "dialog" : undefined}
                onClick={canEdit ? () => openEdit(sale) : undefined}
              >
                <span className="gift-card-sale-card__row">
                  <strong>{sale.serialNumber}</strong>
                  <small>{sale.isOnline ? "网上卖卡 · 用户名" : "序列号"}</small>
                </span>
                <span className="gift-card-sale-card__row">
                  <small>面值</small>
                  <strong className="gift-card-sale-card__value">
                    {money(sale.faceValueCents)}
                  </strong>
                </span>
                {sale.discountRateBps > 0 && (
                  <small>{giftCardActualDiscount(sale.faceValueCents, sale.amountCents)}</small>
                )}
                <span className="gift-card-sale-card__row">
                  <small>实收</small>
                  {sale.cashCents > 0 && (
                    <span aria-label={`现金 ${money(sale.cashCents)}`}>
                      {money(sale.cashCents)}
                    </span>
                  )}
                  {sale.cashCents > 0 && sale.cardCents > 0 && <span aria-hidden="true">＋</span>}
                  {sale.cardCents > 0 && (
                    <span
                      className="gift-card-sale-card__card-amount"
                      aria-label={`刷卡 ${money(sale.cardCents)}`}
                    >
                      {money(sale.cardCents)}
                    </span>
                  )}
                </span>
                <small>操作人 · {sale.operator.displayName}</small>
              </button>
            ))}
            {canEdit && (
              <button
                className="add-record gift-card-sales__add"
                type="button"
                data-motion-item="add-record"
                onClick={openCreate}
              >
                <span aria-hidden="true">
                  <UiIcon name="plus" />
                </span>
                记录卖卡
              </button>
            )}
          </RecordTrack>
        </>
      )}
      {notice && (
        <p className="success-banner" role="status">
          ✓ {notice}
        </p>
      )}

      {editing !== undefined && (
        <div className="modal-backdrop" role="presentation">
          <section
            ref={panelRef}
            className="quick-modal gift-card-sale-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="gift-card-sale-title"
          >
            <div className="modal-heading">
              <div>
                <p className="eyebrow">礼物卡记工</p>
                <h2 id="gift-card-sale-title">{editing ? "修改卖卡记录" : "记录卖出的礼物卡"}</h2>
              </div>
              <button
                className="close-button"
                type="button"
                disabled={busy}
                onClick={() => setEditing(undefined)}
              >
                关闭
              </button>
            </div>
            <div className="gift-card-sale-form">
              <GiftCardIdentityField
                value={serialNumber}
                onChange={(value) => {
                  setSerialNumber(value);
                  if (!editing) setSerialNumberWasEdited(true);
                }}
                autoFocus={Boolean(editing)}
                disabled={busy}
              />
              {!editing && (
                <p className="field-help gift-card-sale-form__serial-help">
                  {isGiftCardSerialNumber(nextSerialNumber)
                    ? "默认使用系统建议号码，也可填写其他四位序列号或用户名。多人同时使用默认号码时，以保存后的号码为准。"
                    : "自动号码已用完，可填写未使用的四位序列号或用户名。"}
                </p>
              )}
              <label className="field-label gift-card-sale-form__face-value">
                礼物卡总金额（美元）
                <NumericInput
                  autoFocus={!editing}
                  inputMode="decimal"
                  placeholder="例如 100"
                  value={faceValueAmount}
                  onChange={(event) => setFaceValueAmount(event.target.value)}
                />
              </label>
              <div className="gift-card-sale-discount">
                <span>规则折扣</span>
                <strong>
                  {discountCents > 0
                    ? `${(discountRateBps / 100).toFixed(2)}% · -${money(discountCents)}`
                    : "本单无折扣"}
                </strong>
                {discountRateBps > 0 && discountCents === 0 && (
                  <small>
                    面值满 {money(discountThresholdCents)} 时应用{" "}
                    {(discountRateBps / 100).toFixed(2)}%
                  </small>
                )}
              </div>
              <label className="field-label">
                现金付款（美元）
                <NumericInput
                  inputMode="decimal"
                  placeholder="可留空，按 0 计算"
                  value={cashAmount}
                  onChange={(event) => setCashAmount(event.target.value)}
                />
              </label>
              <label className="field-label">
                刷卡付款（美元）
                <NumericInput
                  inputMode="decimal"
                  placeholder="可留空，按 0 计算"
                  value={cardAmount}
                  onChange={(event) => setCardAmount(event.target.value)}
                />
              </label>
              <label className="field-label">
                操作人
                <select
                  value={operatorMembershipId}
                  onChange={(event) => setOperatorMembershipId(event.target.value)}
                >
                  <option value="">请选择员工</option>
                  {activeMembers.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.displayName}
                    </option>
                  ))}
                </select>
              </label>
              <div className="gift-card-sale-total">
                <span>折后应付金额</span>
                <strong>
                  {payableCents === null ? "请先输入礼物卡总金额" : money(payableCents)}
                </strong>
              </div>
              <div className="gift-card-sale-payment-check">
                <span>现金＋刷卡</span>
                <strong>{totalCents === null ? "请检查付款金额" : money(totalCents)}</strong>
              </div>
              <div className="gift-card-sale-payment-check">
                <span>实际折扣</span>
                <strong>
                  {faceValueCents !== null &&
                  faceValueCents > 0 &&
                  totalCents !== null &&
                  totalCents > 0
                    ? giftCardActualDiscount(faceValueCents, totalCents)
                    : "填写面值和实收后自动计算"}
                </strong>
              </div>
            </div>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <footer className="editor-actions gift-card-sale-actions">
              {editing ? (
                <button
                  className="delete-record"
                  type="button"
                  disabled={busy}
                  onClick={() => void remove()}
                >
                  删除记录
                </button>
              ) : (
                <span />
              )}
              <span />
              <button
                className="secondary-action"
                type="button"
                disabled={busy}
                onClick={() => setEditing(undefined)}
              >
                取消
              </button>
              <button
                className="primary-action"
                type="button"
                disabled={busy}
                data-motion-busy={busy}
                onClick={() => void save()}
              >
                {busy ? "正在保存…" : "保存卖卡记录"}
              </button>
            </footer>
          </section>
        </div>
      )}
    </section>
  );
}
