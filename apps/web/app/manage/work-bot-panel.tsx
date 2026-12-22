"use client";

import { useDecision } from "../decision-dialog";

import { useAutoDismissState } from "../use-auto-dismiss-state";

import { useState } from "react";
import { apiRequest } from "../../lib/api";
import { formatUsdPrecise } from "../../lib/money";
import { activeServicePriceGroups } from "../../lib/service-price-option";
import type { CatalogResponse, WorkBotSettings } from "../../lib/types";
import type { AppLocale } from "../../lib/i18n";
import { useLanguage } from "../language-provider";

interface Props {
  storeId: string;
  catalog: CatalogResponse;
  settings: WorkBotSettings;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  reload: () => Promise<void>;
}

function formatTime(value: string, locale: AppLocale) {
  return new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(
    new Date(value),
  );
}

const intentLabels: Record<string, string> = {
  BIND_STORE: "绑定店铺",
  BIND_MEMBER: "绑定员工",
  START: "上工",
  FINISH: "下工",
  ADJUST: "调整记工",
  QUERY: "查询账目",
  MANAGE: "管理记工",
  BATCH: "多人操作",
  HELP: "使用帮助",
};

export function WorkBotPanel({ storeId, catalog, settings, busy, run, reload }: Props) {
  const decision = useDecision();
  const { locale, t } = useLanguage();
  const [draft, setDraft] = useState<{ text: string; version: number } | null>(null);
  const [saved, setSaved] = useAutoDismissState(false);
  const instructions = draft?.text ?? settings.instructions;
  const dirty = instructions !== settings.instructions;
  const services = catalog.serviceItems.filter((item) => item.isEnabled && !item.deletedAt);

  return (
    <section className="manage-section work-bot-panel" data-motion-content>
      <section className="manage-card">
        <div className="manage-heading">
          <h2 id="work-bot-instructions-label">记工黑话</h2>
        </div>
        <form
          className="work-bot-editor"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await apiRequest(`/stores/${storeId}/work-bot/instructions`, {
                method: "PATCH",
                body: { instructions, version: draft?.version ?? settings.instructionsVersion },
              });
              await reload();
              setDraft(null);
              setSaved(true);
            });
          }}
        >
          <textarea
            id="work-bot-instructions"
            aria-labelledby="work-bot-instructions-label"
            maxLength={12000}
            rows={10}
            disabled={busy}
            value={instructions}
            placeholder={
              "例如：\n大家说“大力”或 deep 时，通常指深层组织按摩。\n“脚”是足疗，“加石头”是添加热石项目。\n“评论”指评论折扣；没有提到时不要自动添加。\n如果说法不明确，先请员工补充信息。"
            }
            onChange={(event) => {
              setDraft({
                text: event.target.value,
                version: draft?.version ?? settings.instructionsVersion,
              });
              setSaved(false);
            }}
          />
          <div className="work-bot-editor-footer">
            <span className="field-help">
              {instructions.length.toLocaleString(locale)} / 12,000
            </span>
            <span className="field-help" role="status">
              {saved ? "说明已保存" : dirty ? "有未保存的修改" : ""}
            </span>
            <button className="primary-action compact" disabled={busy || !dirty} type="submit">
              {busy ? "处理中…" : "保存说明"}
            </button>
          </div>
        </form>
        <details className="work-bot-reference">
          <summary>
            机器人可用的项目 <span>{t(`${services.length} 项`)}</span>
          </summary>
          <p className="field-help">
            名称、价格和可用时长以项目设置为准。同一时长有多档时，可在指令中加上档位名称或档价。
          </p>
          <div className="work-bot-services">
            {services.map((item) => (
              <div key={item.id}>
                <strong>{item.shortName}</strong>
                <span>{item.fullName}</span>
                <small>
                  {activeServicePriceGroups(item.priceOptions)
                    .flatMap((group) =>
                      group.map((option) => {
                        const duration = t(`${option.durationMinutes} 分钟`);
                        return group.length === 1
                          ? duration
                          : [
                              duration,
                              formatUsdPrecise(option.priceCents, locale),
                              option.priceOptionLabel,
                            ]
                              .filter(Boolean)
                              .join(" · ");
                      }),
                    )
                    .join(" / ")}
                </small>
              </div>
            ))}
          </div>
          {!services.length && <p className="empty-state">请先在项目设置中添加服务项目。</p>}
        </details>
      </section>

      <section className="manage-card">
        <div className="manage-heading">
          <h2>微信群绑定</h2>
          <span className="work-bot-tag">{t(`${settings.groups.length} 个群`)}</span>
        </div>
        <details className="support-details" open={settings.groups.length === 0}>
          <summary>
            {locale === "en-US" ? "Binding commands and data access" : "绑定指令与数据访问"}
          </summary>
          <ol>
            <li>
              {locale === "en-US" ? "In the group, send" : "在群里发送"}{" "}
              <code translate="no">绑定店铺</code>{" "}
              <span>{locale === "en-US" ? "+ 6-digit store code" : "＋ 6 位店铺代码"}</span>
            </li>
            <li>
              {locale === "en-US" ? "Each employee sends" : "员工发送"}{" "}
              <code translate="no">绑定</code>{" "}
              <span>{locale === "en-US" ? "+ employee name" : "＋ 员工姓名"}</span>
            </li>
          </ol>
          <p>
            {locale === "en-US"
              ? "Unverified employees can work on today’s records. After verification, owners and managers can query the store and employees can query their own history. Replies appear in the group."
              : "未核实身份时可操作当日记工。核实后，店主和经理可查全店，员工可查自己的历史财务。结果会发到群里。"}
          </p>
        </details>
        {!settings.groups.length ? (
          <div className="empty-state">还没有绑定的微信群。完成绑定后，可在这里管理群和员工。</div>
        ) : (
          <div className="work-bot-groups">
            {settings.groups.map((group) => (
              <details className="work-bot-group" key={group.id}>
                <summary>
                  <span>
                    <strong>微信群</strong>
                    <small translate="no">{group.groupId}</small>
                  </span>
                  <span className="work-bot-tag">{t(`${group.memberBindings.length} 位员工`)}</span>
                </summary>
                <div className="work-bot-group-body">
                  <p className="field-help">
                    机器人：<span translate="no">{group.botId}</span> · 更新于{" "}
                    {formatTime(group.updatedAt, locale)}
                  </p>
                  {group.memberBindings.map((member) => (
                    <div className="work-bot-member" key={member.id}>
                      <div className="work-bot-member__identity">
                        <strong translate="no">{member.membership.displayName}</strong>
                        <small translate="no">{member.senderId}</small>
                      </div>
                      <span className="work-bot-member__status">
                        {member.activeWorkRecordId ? "正在记工" : "空闲"}
                      </span>
                      <div className="work-bot-member__actions">
                        <button
                          className="table-action"
                          disabled={
                            busy || member.senderId.startsWith("__massage_note_delegated__:")
                          }
                          type="button"
                          onClick={() => {
                            void run(async () => {
                              await apiRequest(
                                `/stores/${storeId}/work-bot/members/${member.id}/verification`,
                                {
                                  method: "PATCH",
                                  body: { version: member.version, verified: !member.verifiedAt },
                                },
                              );
                              await reload();
                            });
                          }}
                        >
                          {member.verifiedAt ? "关闭数据访问" : "核实身份并开启数据访问"}
                        </button>
                        <button
                          className="table-action danger"
                          disabled={busy || Boolean(member.activeWorkRecordId)}
                          title={
                            member.activeWorkRecordId
                              ? "请先完成当前记工再解除绑定"
                              : "解除员工绑定"
                          }
                          type="button"
                          onClick={async () => {
                            if (
                              !(await decision.confirm(
                                t(`确认解除 ${member.membership.displayName} 的微信绑定吗？`),
                              ))
                            )
                              return;
                            void run(async () => {
                              await apiRequest(`/stores/${storeId}/work-bot/members/${member.id}`, {
                                method: "DELETE",
                                body: { version: member.version },
                              });
                              await reload();
                            });
                          }}
                        >
                          解除
                        </button>
                      </div>
                    </div>
                  ))}
                  {!group.memberBindings.length && (
                    <p className="empty-state">群内还没有员工绑定。</p>
                  )}
                  <div className="work-bot-group-footer">
                    <span className="field-help">解除后，群员需要重新绑定店铺。</span>
                    <button
                      className="table-action danger"
                      disabled={busy}
                      type="button"
                      onClick={async () => {
                        if (
                          !(await decision.confirm(
                            t("确认解除这个群的店铺绑定吗？群员需要重新执行绑定店铺。"),
                          ))
                        )
                          return;
                        void run(async () => {
                          await apiRequest(`/stores/${storeId}/work-bot/groups/${group.id}`, {
                            method: "DELETE",
                            body: { version: group.version },
                          });
                          await reload();
                        });
                      }}
                    >
                      解除群绑定
                    </button>
                  </div>
                </div>
              </details>
            ))}
          </div>
        )}
      </section>

      <section className="manage-card">
        <div className="manage-heading">
          <h2>机器人操作</h2>
          <span className="work-bot-tag">
            {t(`最近 ${Math.min(settings.operations.length, 100)} 条`)}
          </span>
        </div>
        <div className="work-bot-operations">
          {settings.operations.slice(0, 100).map((item) => (
            <details className="work-bot-operation" key={item.id}>
              <summary>
                <span className="work-bot-operation-meta">
                  <strong>{intentLabels[item.intent] ?? "机器人消息"}</strong>
                  <time dateTime={item.createdAt}>{formatTime(item.createdAt, locale)}</time>
                </span>
                <span className="work-bot-preview" translate="no">
                  {item.rawText}
                </span>
                <span className="work-bot-operation-result">
                  {item.errorCode ? "处理异常" : "查看回复"}
                </span>
              </summary>
              <div className="work-bot-message">
                <span>原消息</span>
                <p translate="no">{item.rawText}</p>
                <span>机器人回复</span>
                <p translate="no">{item.reply}</p>
                <small>
                  结果：<span translate="no">{item.outcome}</span>
                </small>
              </div>
            </details>
          ))}
        </div>
        {!settings.operations.length && (
          <p className="empty-state">还没有机器人操作。群里的记工消息会显示在这里。</p>
        )}
      </section>
    </section>
  );
}
