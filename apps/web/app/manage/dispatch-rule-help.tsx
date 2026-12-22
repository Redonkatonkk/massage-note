"use client";

import {
  firstToLastDispatchRule,
  fullTimePartTimeDispatchRule,
  type DispatchRuleId,
} from "@massage-note/contracts";
import { useId } from "react";
import { dispatchRuleLabels } from "../../lib/dispatch-rules";
import { useLanguage } from "../language-provider";
import { useNativeDialog } from "../use-native-dialog";

type Copy = readonly [zh: string, en: string];

const names = {
  anna: ["安娜", "Anna"],
  ben: ["博文", "Ben"],
  kevin: ["凯文", "Kevin"],
  lily: ["莉莉", "Lily"],
  mia: ["米娅", "Mia"],
} as const;
type Employee = keyof typeof names;
type ExampleDay = { order: Employee[]; highlight: Employee[]; reason: Copy };
type RuleGuide = { intro: Copy; scenario: Copy; days: ExampleDay[]; details: Copy[] };

const weekdays: Copy[] = [
  ["周一", "Mon"],
  ["周二", "Tue"],
  ["周三", "Wed"],
  ["周四", "Thu"],
];

const guides: Record<DispatchRuleId, RuleGuide> = {
  [fullTimePartTimeDispatchRule]: {
    intro: [
      "兼职按各自上次的出勤名次占位，全职按内部队列填空。前一营业日实际谁排第一，决定全职队列是否轮转。",
      "Part-time staff claim slots using their own last attendance positions. Full-time staff fill the gaps from their internal queue. The actual first person on the previous working day determines whether that queue rotates.",
    ],
    scenario: [
      "全职：安娜、博文、凯文。兼职：莉莉、米娅。",
      "Full-time: Anna, Ben and Kevin. Part-time: Lily and Mia.",
    ],
    days: [
      {
        order: ["anna", "lily", "ben", "kevin"],
        highlight: ["lily"],
        reason: [
          "莉莉上次第 3，这次占第 2。全职内部顺序是安娜、博文、凯文，依次填入剩余位置。",
          "Lily was 3rd at her last shift, so she claims 2nd. Anna, Ben and Kevin fill the gaps in that internal order.",
        ],
      },
      {
        order: ["lily", "ben", "kevin", "anna"],
        highlight: ["lily", "anna"],
        reason: [
          "莉莉从第 2 前移到第 1。周一安娜打头，全职内部队列轮为博文、凯文、安娜。",
          "Lily moves from 2nd to 1st. Anna led on Monday, so the full-time queue rotates to Ben, Kevin and Anna.",
        ],
      },
      {
        order: ["ben", "anna", "lily", "mia"],
        highlight: ["lily", "mia"],
        reason: [
          "周二莉莉打头，全职内部顺序保持。凯文轮休，暂不显示。莉莉上次第 1，排在有历史的员工末尾。米娅首次出勤，接在莉莉之后。",
          "Lily led on Tuesday, so the full-time queue holds. Kevin is off and stays in the internal queue. Lily was 1st and goes behind the other employees with history. Mia works her first shift and follows Lily.",
        ],
      },
      {
        order: ["kevin", "lily", "mia", "anna", "ben"],
        highlight: ["kevin", "ben"],
        reason: [
          "周三博文打头，全职内部队列轮为凯文、安娜、博文。凯文轮休结束，按队列填第 1。莉莉从第 3 移到第 2，米娅从第 4 移到第 3。",
          "Ben led on Wednesday, so the full-time queue rotates to Kevin, Anna and Ben. Kevin returns from his day off and fills 1st. Lily moves from 3rd to 2nd, and Mia from 4th to 3rd.",
        ],
      },
    ],
    details: [
      [
        "兼职看各自最近一次可见出勤。上次第 2 或更后，目标前移一位。多人目标相同，较久没出勤者优先，其余顺延。位置不足时向后部集中，给上次第 1 的兼职保留有历史员工的尾部位置。",
        "Use each part-timer’s latest visible attendance. From 2nd or later, aim one place forward. If targets tie, the person whose last shift was earlier goes first and the others follow. When space runs out, pack those positions toward the back while reserving the end of the returning group for part-timers who were 1st.",
      ],
      [
        "前一营业日由全职打头时，内部队列从该员工的下一位开始，原队首到该员工这一段移到尾部。兼职打头则保留队列。已确认的休业日跳过，正常轮休的全职仍留在内部队列。",
        "When a full-timer led the previous working day, move the prefix of the internal queue through that person to the end. A part-time lead preserves the queue. Skip confirmed closed days and keep full-timers on scheduled days off in the internal queue.",
      ],
      [
        "新人通常接在有出勤记录的员工后，全职新人先于兼职新人。自动轮转时，上一营业日打头的全职排在当天最后一个全职位置，兼职位置保持原位。",
        "New staff generally follow employees with attendance history, with new full-timers before new part-timers. In automatic rotation, the full-timer who led the previous working day takes the last full-time slot if present. Part-time slots stay in place.",
      ],
      [
        "已记录请假的全职首次返岗时移到内部队尾。设置了当日人工内部顺序时，从手动顺序起排，仍处理请假返岗。",
        "Full-timers returning from recorded leave move to the back of the internal queue on their first day back. A dated manual queue supplies the starting order and still accounts for leave returns.",
      ],
      [
        "能还原全职队列、但没有可用的前日队首时，自动轮转沿用前移一位。历史缺失、无法还原队列时，先在每周排工确认全职内部顺序，再生成当日排位。",
        "When the full-time queue is known but no eligible previous lead is available, rotate one place forward. If gaps in board history prevent recovery of the queue, confirm the full-time order in Weekly schedule before generating the day’s order.",
      ],
    ],
  },
  [firstToLastDispatchRule]: {
    intro: [
      "取此前最近一次有人排工的看板，把首位移到队尾，再按当天出勤筛选。上次缺席的返岗员工和新人随后补入。",
      "Take the most recent staffed board, move the first person to the end, and keep those working today. Then add employees returning after an absence and newcomers.",
    ],
    scenario: [
      "示例从首个有排工的营业日开始。",
      "The example starts on the first staffed business day.",
    ],
    days: [
      {
        order: ["anna", "ben", "kevin"],
        highlight: [],
        reason: [
          "没有历史排位，沿用当天看板的初始顺序。",
          "With no previous rankings, use the starting order on today’s board.",
        ],
      },
      {
        order: ["ben", "kevin", "anna"],
        highlight: ["anna"],
        reason: [
          "周一安娜打头，移到队尾。博文、凯文维持彼此的先后顺序。",
          "Anna led on Monday and moves to the end. Ben stays ahead of Kevin.",
        ],
      },
      {
        order: ["kevin", "anna", "mia"],
        highlight: ["mia"],
        reason: [
          "周二博文打头，先轮到队尾。博文周三休息，从当天名单筛掉。米娅首次出勤，接到最后。",
          "Ben led on Tuesday, so he rotates to the end, then drops out because he is off today. Mia works her first shift and joins at the end.",
        ],
      },
      {
        order: ["anna", "mia", "kevin", "ben"],
        highlight: ["kevin", "ben"],
        reason: [
          "周三凯文打头，移到该名单队尾。博文周三缺席，按最近一次出勤（周二第 1）加入轮转后的名单末尾。",
          "Kevin led on Wednesday and moves to the end of that list. Ben missed Wednesday, so he joins after the rotated group using his last position (1st on Tuesday).",
        ],
      },
    ],
    details: [
      [
        "以参考看板最终可见顺序为准，包含手动调序，隐藏员工和无人排工的日期跳过。全职和兼职按同一规则排。",
        "Use the final visible order, including manual moves. Skip hidden rows and days without staff. The same rule applies to full-time and part-time employees.",
      ],
      [
        "上次未出现在参考名单、当天出勤的人，按各自最近可见出勤的名次追加。名次靠前者先排，同名次时上次出勤日期较早者先排。无历史的人最后追加，保留他们在当天看板上的相对顺序。",
        "Append employees working today who were absent from the reference board, ordered by their latest visible position. A better position comes first. For ties, the earlier attendance date comes first. Employees without history follow in their current board order.",
      ],
    ],
  },
};

export function DispatchRuleHelp({ rules }: { rules: readonly DispatchRuleId[] }) {
  const [dialog, dialogRef, closeDialog] = useNativeDialog();
  const titleId = useId();
  const { locale, t } = useLanguage();
  const text = (copy: Copy) => copy[locale === "en-US" ? 1 : 0];
  const [firstRule, secondRule] = rules;
  const title =
    firstRule && !secondRule
      ? t(dispatchRuleLabels[firstRule])
      : text(["排位规则说明", "Ordering rules"]);
  const label = text(["查看排位规则说明", "View ordering rule explanation"]);
  const DetailsHeading = secondRule ? "h4" : "h3";

  return (
    <>
      <button
        className="ranking-help-button dispatch-rule-help-button"
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
        translate="no"
      >
        ?
      </button>
      <dialog
        ref={dialogRef}
        className="board-delivery-dialog ranking-explanation-dialog dispatch-rule-help-dialog"
        aria-labelledby={titleId}
        translate="no"
        onCancel={(event) => {
          event.preventDefault();
          closeDialog();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeDialog();
        }}
      >
        <header className="modal-heading">
          <h2 id={titleId}>{title}</h2>
          <button className="close-button" type="button" onClick={closeDialog}>
            {text(["关闭", "Close"])}
          </button>
        </header>
        {rules.map((rule) => {
          const guide = guides[rule];
          return (
            <section className="dispatch-rule-guide" key={rule}>
              {secondRule && <h3>{t(dispatchRuleLabels[rule])}</h3>}
              <p>{text(guide.intro)}</p>
              <figure className="dispatch-rule-example">
                <figcaption>
                  <strong>{text(["逐日排位示意", "Day-by-day example"])}</strong>
                  <span>
                    {text(guide.scenario)}{" "}
                    {text([
                      "从左到右为当天看板顺序。",
                      "Read each day’s board order from left to right.",
                    ])}
                  </span>
                </figcaption>
                {guide.days.map((day, index) => {
                  const weekday = text(weekdays[index]!);
                  return (
                    <div className="dispatch-rule-example-day" key={weekday}>
                      <strong>{weekday}</strong>
                      <div>
                        <ol role="list" aria-label={weekday}>
                          {day.order.map((id, position) => (
                            <li
                              key={id}
                              className={day.highlight.includes(id) ? "is-highlighted" : undefined}
                            >
                              <span>{position + 1}</span> {text(names[id])}
                            </li>
                          ))}
                        </ol>
                        <p>{text(day.reason)}</p>
                      </div>
                    </div>
                  );
                })}
              </figure>
              <DetailsHeading>{text(["详细规则", "Detailed rules"])}</DetailsHeading>
              <ul>
                {guide.details.map((detail) => (
                  <li key={detail[0]}>{text(detail)}</li>
                ))}
              </ul>
            </section>
          );
        })}
      </dialog>
    </>
  );
}
