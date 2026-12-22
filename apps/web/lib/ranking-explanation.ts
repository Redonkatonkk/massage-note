import type { RankingExplanation } from "@massage-note/contracts";

export function rankingReason(
  entry: RankingExplanation["entries"][number],
  snapshot: RankingExplanation,
  english = false,
): string[] {
  if (snapshot.schemaVersion === 4 || snapshot.schemaVersion === 5) {
    if (!snapshot.referenceHead)
      return snapshot.schemaVersion === 5
        ? [
            english
              ? "No earlier attendance history. Keeps the board order."
              : "没有历史排位，沿用当天看板顺序。",
          ]
        : [
            english
              ? "First ranking uses the weekly schedule, followed by manual additions."
              : "首次排位沿用每周排工名单顺序，手动加入者排在其后。",
          ];
    if (entry.lastPosition === null)
      return snapshot.schemaVersion === 5
        ? [
            english
              ? "No previous position. Goes after employees with attendance history."
              : "没有历史名次，排在有历史名次的员工之后。",
          ]
        : [
            english
              ? "Absent from the reference board. Appended in weekly schedule order, with manual additions after scheduled staff."
              : "未出现在参考名单中。按每周排工名单顺序追加，手动加入者排在其后。",
          ];
    if (
      snapshot.schemaVersion === 5 &&
      entry.lastBusinessDate !== snapshot.referenceHead.businessDate
    )
      return [
        english
          ? `Last attended on ${entry.lastBusinessDate}, at position ${entry.lastPosition}. Employees absent from the reference board are appended by their last position, with the earlier attendance date first when positions match.`
          : `最近一次出勤为 ${entry.lastBusinessDate}，当时排第 ${entry.lastPosition}。按历史名次追加，同名次时出勤日期较早者在前。`,
      ];
    if (entry.lastPosition === 1)
      return [
        english
          ? "Led the reference board. Rotates behind the other employees on that board who are working today."
          : "上次打头，轮到参考名单中其他今日出勤者之后。",
      ];
    return [
      english
        ? `Previously position ${entry.lastPosition}. Retains their place in the sequence after the first person moves to the end and today’s absences are removed.`
        : `上次排第 ${entry.lastPosition}。首位移到队尾，筛掉今日休息者后，按原相对顺序排位。`,
    ];
  }
  if (!("employmentType" in entry)) return [];
  const reasons: string[] = [];
  if (snapshot.schemaVersion >= 2) {
    const rotation = snapshot.schemaVersion === 3 ? snapshot.fullTimeRotation : undefined;
    const head = rotation?.referenceHead;
    if (entry.employmentType === "FULL_TIME" && rotation) {
      if (rotation.rule === "PART_TIME_HEAD" && head)
        reasons.push(
          english
            ? `${head.displayName} (part-time) led the final visible order on ${head.businessDate}; the full-time queue keeps its turn.`
            : `${head.businessDate} 最终可见名单由兼职 ${head.displayName} 打头，全职队列不轮转。`,
        );
      else if (rotation.rule === "FULL_TIME_HEAD" && head)
        reasons.push(
          english
            ? `${head.displayName} (full-time) led the final visible order on ${head.businessDate}. The first ${rotation.movedMembershipIds.length} full-time queue members rotate together to the tail, even if that employee rests today; that employee follows leave returners.`
            : `${head.businessDate} 最终可见名单由全职 ${head.displayName} 打头，完整全职队列从队首至该人员的 ${rotation.movedMembershipIds.length} 人一起轮到末尾；其当天休息仍照算，且排在请假返岗者之后。`,
        );
      else if (rotation.rule === "MANUAL_ORDER")
        reasons.push(
          english
            ? "Uses the saved manual full-time order; automatic head-based rotation is skipped. Leave-return rules still apply."
            : "采用当日保存的人工全职顺序，跳过按打头者自动轮转；请假返岗规则仍生效。",
        );
      else if (rotation.rule === "LEGACY_ONE_STEP")
        reasons.push(
          english
            ? "No eligible previous working-day head under the new rules; uses the existing one-step full-time rotation."
            : "前一营业日没有新规则下的有效打头依据，沿用原有全职前移一位规则。",
        );
    }
    if (entry.employmentType === "FULL_TIME" && entry.leaveStartDate)
      reasons.push(
        english
          ? `Returning from leave starting ${entry.leaveStartDate}: moved to the end of the complete full-time queue, including resting staff, after today's rotation or manual internal order. This order continues on later days.`
          : `自 ${entry.leaveStartDate} 请假后首次返岗：在当天轮转或人工内部顺序基础上，移到完整全职队列末尾（包括休息人员之后），后续沿新顺序轮转。`,
      );
    if (entry.leaveStartDate && rotation?.rule === "FULL_TIME_HEAD")
      reasons.push(
        english
          ? "The previous full-time head has final-tail priority and is placed after leave returners."
          : "前一营业日打头的全职具有最终队尾优先级，排在请假返岗人员之后。",
      );
    if (entry.lastPosition === null) {
      const aheadOfPreviousHead =
        entry.employmentType === "FULL_TIME" &&
        rotation?.rule === "FULL_TIME_HEAD" &&
        snapshot.entries.some(
          (other) =>
            other.membershipId === head?.membershipId &&
            other.generatedPosition > entry.generatedPosition,
        );
      reasons.push(
        aheadOfPreviousHead
          ? english
            ? "No attendance history: joins as a newcomer, ahead of the previous full-time head because that employee has final-tail priority."
            : "没有出勤历史，按新人加入；前日打头的全职需排在全职末位，因此排在该人员之前。"
          : english
            ? "No attendance history: placed after all returning employees."
            : "没有出勤历史，排在所有有历史人员之后。",
      );
    } else if (entry.employmentType === "FULL_TIME")
      reasons.push(
        english
          ? `Full-time internal position ${entry.fullTimePosition}; fills a slot left by part-time staff. Resting staff remain in the internal rotation.`
          : `全职内部第 ${entry.fullTimePosition} 位，依次填入兼职留下的空位；休息者仍参与内部轮转。`,
      );
    else {
      reasons.push(
        english
          ? `Last attended on ${entry.lastBusinessDate}, at position ${entry.lastPosition}.`
          : `最近一次出勤是 ${entry.lastBusinessDate}，当时排第 ${entry.lastPosition}。`,
      );
      reasons.push(
        entry.lastPosition === 1
          ? rotation?.rule === "FULL_TIME_HEAD"
            ? english
              ? "Previously first: keeps the slot assigned by the part-time rotation; full-time final-tail priority does not move this slot."
              : "上次第一，保留按兼职原有轮转计算的位置；全职打头者排末只调整全职之间的顺序。"
            : english
              ? "Previously first: placed at the end of returning staff, before newcomers."
              : "上次第一，排在有历史人员末尾、新人之前。"
          : english
            ? `Targets position ${entry.targetPosition}; collisions move later and overflowing targets compress towards the end.`
            : `目标第 ${entry.targetPosition} 位；撞位顺延，超出人数时向末端压缩。`,
      );
    }
    for (const tie of entry.ties) {
      const other = snapshot.entries.find((item) => item.membershipId === tie.membershipId);
      if (other)
        reasons.push(
          english
            ? `Same target as ${other.displayName}: earlier attendance takes priority, with a fixed ID for exact ties.`
            : `与 ${other.displayName} 目标相同，上次出勤日期较早者优先，完全相同则用固定成员标识保持稳定。`,
        );
    }
    return reasons;
  }
  if (entry.lastPosition === null) {
    reasons.push(
      english
        ? "No previous ranking. Placed after everyone with ranking history."
        : "没有历史排位，排在所有有历史排位的员工之后。",
    );
  } else {
    reasons.push(
      english
        ? `Last attended on ${entry.lastBusinessDate}, at position ${entry.lastPosition}.`
        : `最近一次出勤是 ${entry.lastBusinessDate}，当时排第 ${entry.lastPosition}。`,
    );
    reasons.push(
      entry.lastPosition === 1
        ? english
          ? "Previously first: rotates behind the other returning employees, ahead of newcomers."
          : "上次第一，本次轮到有历史员工的末尾组，仍在无历史员工之前。"
        : english
          ? `Moves forward one place, targeting position ${entry.lastPosition - 1}. Final positions are consecutive for today's participants.`
          : `向前轮转一位，目标为第 ${entry.lastPosition - 1}；按今日参加人员合并排位，名次不留空号。`,
    );
  }
  for (const tie of entry.ties) {
    const other = snapshot.entries.find((item) => item.membershipId === tie.membershipId)!;
    const rule =
      tie.rule === "EMPLOYMENT_TYPE"
        ? english
          ? "full-time takes priority over part-time"
          : "全职优先于兼职"
        : tie.rule === "RECENT_ATTENDANCE"
          ? english
            ? "same employment type; more recent attendance takes priority"
            : "同为全职或同为兼职，最近出勤日期较近者优先"
          : english
            ? "all ranking criteria match; a fixed employee identifier keeps the order stable, regardless of arrival time"
            : "排位条件完全相同，按固定员工标识保持顺序稳定，与加入名册早晚无关";
    reasons.push(
      english
        ? `Tied with ${other.displayName}: ${rule}. Placed ${tie.ahead ? "before" : "after"} ${other.displayName}.`
        : `与 ${other.displayName} 同组竞争：${rule}，因此排在 ${other.displayName} ${tie.ahead ? "前面" : "后面"}。`,
    );
  }
  return reasons;
}

export function rankingOrderChanged(snapshot: RankingExplanation, visibleIds: string[]): boolean {
  return (
    snapshot.entries.length !== visibleIds.length ||
    snapshot.entries.some((entry, index) => entry.membershipId !== visibleIds[index])
  );
}
