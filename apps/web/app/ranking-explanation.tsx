"use client";

import { useAutoDismissState } from "./use-auto-dismiss-state";

import { useRef, useState } from "react";
import type { BoardResponse } from "../lib/types";
import { rankingOrderChanged, rankingReason } from "../lib/ranking-explanation";
import { saveRankingImage } from "../lib/ranking-image";
import { useLanguage } from "./language-provider";
import { useNativeDialog } from "./use-native-dialog";

export function RankingExplanationButton({
  board,
  readOnly = false,
}: {
  board: BoardResponse;
  readOnly?: boolean;
}) {
  const [dialog, dialogRef, closeDialog] = useNativeDialog();
  const content = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useAutoDismissState(false);
  const { locale } = useLanguage();
  const en = locale === "en-US";
  const text = (zh: string, english: string) => (en ? english : zh);
  const snapshot = board.ranking.explanation;
  const visible = board.rows.filter((row) => !row.isHidden);
  const changed =
    snapshot &&
    rankingOrderChanged(
      snapshot,
      visible.map((row) => row.membershipId),
    );
  const currentIds = board.rows.map((row) => row.membershipId);
  const ids = [
    ...visible.map((row) => row.membershipId),
    ...board.rows.filter((row) => row.isHidden).map((row) => row.membershipId),
    ...(snapshot?.entries
      .filter((entry) => !currentIds.includes(entry.membershipId))
      .map((entry) => entry.membershipId) ?? []),
  ];

  async function saveImage() {
    if (!content.current || !snapshot || savingRef.current) return;
    // Capture all paragraphs before awaiting fonts; scrolling does not limit export.
    const body = Array.from(content.current.querySelectorAll("h3, p, li"))
      .map((node) => (node as HTMLElement).innerText)
      .join("\n\n");
    savingRef.current = true;
    setSaving(true);
    setSaveError(false);
    try {
      await saveRankingImage(text("排序依据", "Ranking explanation"), body, board.businessDate);
    } catch {
      setSaveError(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <button
        className="ranking-help-button"
        type="button"
        aria-label={text("查看所选日期排序依据", "View selected date's ranking explanation")}
        title={text("为什么这样排序？", "Why this order?")}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        ?
      </button>
      <dialog
        ref={dialogRef}
        className="board-delivery-dialog ranking-explanation-dialog"
        aria-labelledby="ranking-explanation-title"
        onCancel={(event) => {
          event.preventDefault();
          closeDialog();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeDialog();
        }}
      >
        <div className="modal-heading">
          <h2 id="ranking-explanation-title">{text("排序依据", "Ranking explanation")}</h2>
          <div className="modal-heading__actions">
            <button
              className="secondary-action compact"
              type="button"
              disabled={!snapshot || saving}
              onClick={() => void saveImage()}
            >
              {saving ? text("正在生成图片…", "Generating image…") : text("保存图片", "Save image")}
            </button>
            <button className="close-button" type="button" onClick={closeDialog}>
              {text("关闭", "Close")}
            </button>
          </div>
        </div>
        {saveError && (
          <p role="alert" className="form-error">
            {text("图片保存失败，请重试。", "Could not save the image. Please try again.")}
          </p>
        )}
        <div ref={content}>
          {!snapshot ? (
            <p>
              {readOnly
                ? text(
                    "该日期没有保存排序依据，无法还原当时的内部顺序。",
                    "No ranking explanation was saved for this date; its internal order cannot be reconstructed.",
                  )
                : board.ranking.rankedAt
                  ? text(
                      "上次生成时尚未保存排序依据。重新生成顺序后即可查看；重新生成会覆盖手动顺序。",
                      "The previous ranking has no saved explanation. Generate the order again to save one; this will replace manual ordering.",
                    )
                  : text(
                      "尚未生成所选日期顺序。生成后，这里会逐人说明排位原因。",
                      "No order has been generated for this date. Generate it to see an explanation for each employee.",
                    )}
            </p>
          ) : (
            <>
              <p className="field-help">{board.businessDate}</p>
              <p className="field-help">
                {text("生成时间：", "Generated: ")}
                {new Date(snapshot.generatedAt).toLocaleString(locale, { hour12: false })}
              </p>
              {(snapshot.schemaVersion === 4 || snapshot.schemaVersion === 5) &&
                snapshot.referenceHead && (
                  <p className="field-help">
                    {text(
                      `参考 ${snapshot.referenceHead.businessDate} 的最终可见顺序，打头员工为 ${snapshot.referenceHead.displayName}。`,
                      `Based on the final visible order on ${snapshot.referenceHead.businessDate}, led by ${snapshot.referenceHead.displayName}.`,
                    )}
                  </p>
                )}
              {changed && (
                <p className="ranking-change-notice" role="status">
                  {text(
                    "生成后名单或顺序已调整。下方区分当前位置与生成时名次；原排序依据保持不变。",
                    "The list or order has changed since generation. Current and generated positions are shown separately; the original explanation is preserved.",
                  )}
                </p>
              )}
              <div className="ranking-explanation-list">
                {ids.map((id) => {
                  const row = board.rows.find((item) => item.membershipId === id);
                  const entry = snapshot.entries.find((item) => item.membershipId === id);
                  const position = visible.findIndex((item) => item.membershipId === id) + 1;
                  const name = row?.membership.displayName ?? entry?.displayName;
                  const status = !row
                    ? text("已移除", "Removed")
                    : row.isHidden
                      ? text("已隐藏，不参与当前排位", "Hidden; not in current order")
                      : text(`当前第 ${position}`, `Current position ${position}`);
                  return (
                    <article className="ranking-explanation-entry" key={id}>
                      <h3>
                        {name}
                        <span>{status}</span>
                      </h3>
                      {entry ? (
                        <>
                          <p className="field-help">
                            {text(
                              `生成时第 ${entry.generatedPosition}`,
                              `Generated position ${entry.generatedPosition}`,
                            )}
                            {"employmentType" in entry &&
                              (entry.employmentType === "FULL_TIME"
                                ? text(" · 全职", " · Full-time")
                                : text(" · 兼职", " · Part-time"))}
                            {entry.displayName !== name &&
                              text(
                                ` · 生成时姓名：${entry.displayName}`,
                                ` · Name at generation: ${entry.displayName}`,
                              )}
                          </p>
                          {position > 0 && position !== entry.generatedPosition && (
                            <p>
                              {text(
                                "当前位置已因生成后的名单或顺序调整而改变，不是原自动排位结果。",
                                "The current position reflects later list or order changes, not the original generated result.",
                              )}
                            </p>
                          )}
                          <ul>
                            {rankingReason(entry, snapshot, en).map((reason, index) => (
                              <li key={index}>{reason}</li>
                            ))}
                          </ul>
                        </>
                      ) : (
                        <p>
                          {text(
                            "未参与上次生成（可能是之后新增、恢复显示，或当时已隐藏），没有本次自动排序依据。",
                            "Not included in the last generation (added later, restored, or hidden then). No saved ranking explanation is available.",
                          )}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
