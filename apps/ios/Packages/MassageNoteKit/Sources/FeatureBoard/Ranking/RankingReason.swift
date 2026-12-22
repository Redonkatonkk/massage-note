import MNCore
import MNModels
import MNStrings

// Ported from apps/web/lib/ranking-explanation.ts (tech spec 4.6: 排序依据的文字). The web passes
// `english`; here every sentence is a `tr()` key, so the app language picks the wording. Dates stay
// `YYYY-MM-DD` as on the web. A number or date the server left out prints `—` (the web prints `null`).

/// The reasons one member landed where they did in `snapshot`, one sentence per line, for the 排序依据 sheet.
/// Empty for a full-time/part-time entry without an employment type, as on the web.
func rankingReason(_ entry: RankingExplanationEntry, in snapshot: RankingExplanation) -> [String] {
    if snapshot.schemaVersion == 4 || snapshot.schemaVersion == 5 {
        return firstToLastReason(entry, in: snapshot)
    }
    guard let employmentType = entry.employmentType else { return [] }
    if snapshot.schemaVersion >= 2 {
        return rotationReasons(entry, employmentType: employmentType, in: snapshot)
    }
    return legacyReasons(entry) + legacyTieReasons(entry, in: snapshot)
}

/// Whether the visible board no longer matches the generated order: reordered, hidden, removed or added rows.
func rankingOrderChanged(_ snapshot: RankingExplanation, visibleIDs: [String]) -> Bool {
    snapshot.entries.count != visibleIDs.count
        || zip(snapshot.entries, visibleIDs).contains { entry, id in entry.membershipId != id }
}

/// Schema 4 and 5: the first-to-last rule.
private func firstToLastReason(_ entry: RankingExplanationEntry, in snapshot: RankingExplanation) -> [String] {
    let isVersion5 = snapshot.schemaVersion == 5
    guard let head = snapshot.referenceHead else {
        return [isVersion5 ? tr("没有历史排位，沿用当天看板顺序。") : tr("首次排位沿用每周排工名单顺序，手动加入者排在其后。")]
    }
    guard let lastPosition = entry.lastPosition else {
        return [
            isVersion5
                ? tr("没有历史名次，排在有历史名次的员工之后。")
                : tr("未出现在参考名单中。按每周排工名单顺序追加，手动加入者排在其后。"),
        ]
    }
    if isVersion5, entry.lastBusinessDate != head.businessDate {
        return [
            tr(
                "最近一次出勤为 %@，当时排第 %d。按历史名次追加，同名次时出勤日期较早者在前。",
                dateText(entry.lastBusinessDate),
                lastPosition,
            ),
        ]
    }
    if lastPosition == 1 { return [tr("上次打头，轮到参考名单中其他今日出勤者之后。")] }
    return [tr("上次排第 %d。首位移到队尾，筛掉今日休息者后，按原相对顺序排位。", lastPosition)]
}

/// Schema 2 and 3: full-time rotation, leave returns, newcomers, part-time targets and ties.
private func rotationReasons(
    _ entry: RankingExplanationEntry,
    employmentType: EmploymentType,
    in snapshot: RankingExplanation,
) -> [String] {
    let isFullTime = employmentType == .fullTime
    let rotation = snapshot.schemaVersion == 3 ? snapshot.fullTimeRotation : nil
    let head = rotation?.referenceHead
    var reasons: [String] = []
    if isFullTime, let rotation, let reason = fullTimeRotationReason(rotation) {
        reasons.append(reason)
    }
    if isFullTime, let leaveStartDate = entry.leaveStartDate {
        reasons.append(tr(
            "自 %@ 请假后首次返岗：在当天轮转或人工内部顺序基础上，移到完整全职队列末尾（包括休息人员之后），后续沿新顺序轮转。",
            leaveStartDate.rawValue,
        ))
    }
    if entry.leaveStartDate != nil, rotation?.rule == .fullTimeHead {
        reasons.append(tr("前一营业日打头的全职具有最终队尾优先级，排在请假返岗人员之后。"))
    }
    if let lastPosition = entry.lastPosition {
        if isFullTime {
            reasons.append(tr("全职内部第 %@ 位，依次填入兼职留下的空位；休息者仍参与内部轮转。", numberText(entry.fullTimePosition)))
        } else {
            reasons.append(tr("最近一次出勤是 %@，当时排第 %d。", dateText(entry.lastBusinessDate), lastPosition))
            if lastPosition != 1 {
                reasons.append(tr("目标第 %@ 位；撞位顺延，超出人数时向末端压缩。", numberText(entry.targetPosition)))
            } else if rotation?.rule == .fullTimeHead {
                reasons.append(tr("上次第一，保留按兼职原有轮转计算的位置；全职打头者排末只调整全职之间的顺序。"))
            } else {
                reasons.append(tr("上次第一，排在有历史人员末尾、新人之前。"))
            }
        }
    } else {
        let aheadOfPreviousHead = isFullTime && rotation?.rule == .fullTimeHead
            && snapshot.entries.contains { other in
                other.membershipId == head?.membershipId && other.generatedPosition > entry.generatedPosition
            }
        reasons.append(
            aheadOfPreviousHead
                ? tr("没有出勤历史，按新人加入；前日打头的全职需排在全职末位，因此排在该人员之前。")
                : tr("没有出勤历史，排在所有有历史人员之后。"),
        )
    }
    for tie in entry.ties ?? [] {
        guard let other = snapshot.entries.first(where: { $0.membershipId == tie.membershipId }) else { continue }
        reasons.append(tr("与 %@ 目标相同，上次出勤日期较早者优先，完全相同则用固定成员标识保持稳定。", other.displayName))
    }
    return reasons
}

/// How the full-time queue rotated, for a full-time entry of schema 3.
private func fullTimeRotationReason(_ rotation: FullTimeRotationBasis) -> String? {
    switch rotation.rule {
    case .partTimeHead:
        guard let head = rotation.referenceHead else { return nil }
        return tr("%@ 最终可见名单由兼职 %@ 打头，全职队列不轮转。", head.businessDate.rawValue, head.displayName)
    case .fullTimeHead:
        guard let head = rotation.referenceHead else { return nil }
        return tr(
            "%@ 最终可见名单由全职 %@ 打头，完整全职队列从队首至该人员的 %d 人一起轮到末尾；其当天休息仍照算，且排在请假返岗者之后。",
            head.businessDate.rawValue,
            head.displayName,
            rotation.movedMembershipIds.count,
        )
    case .manualOrder:
        return tr("采用当日保存的人工全职顺序，跳过按打头者自动轮转；请假返岗规则仍生效。")
    case .legacyOneStep:
        return tr("前一营业日没有新规则下的有效打头依据，沿用原有全职前移一位规则。")
    case .closedDay, .unknown:
        return nil
    }
}

/// Schema 1: everyone moves forward one place.
private func legacyReasons(_ entry: RankingExplanationEntry) -> [String] {
    var reasons: [String] = []
    if let lastPosition = entry.lastPosition {
        reasons.append(tr("最近一次出勤是 %@，当时排第 %d。", dateText(entry.lastBusinessDate), lastPosition))
        reasons.append(
            lastPosition == 1
                ? tr("上次第一，本次轮到有历史员工的末尾组，仍在无历史员工之前。")
                : tr("向前轮转一位，目标为第 %d；按今日参加人员合并排位，名次不留空号。", lastPosition - 1),
        )
    } else {
        reasons.append(tr("没有历史排位，排在所有有历史排位的员工之后。"))
    }
    return reasons
}

/// Schema 1 ties: by employment type, then recent attendance, then a fixed member id.
private func legacyTieReasons(_ entry: RankingExplanationEntry, in snapshot: RankingExplanation) -> [String] {
    (entry.ties ?? []).compactMap { tie in
        guard let other = snapshot.entries.first(where: { $0.membershipId == tie.membershipId }) else { return nil }
        let rule = switch tie.rule {
        case .employmentType: tr("全职优先于兼职")
        case .recentAttendance: tr("同为全职或同为兼职，最近出勤日期较近者优先")
        case .stableId, .earlierAttendance, .unknown: tr("排位条件完全相同，按固定员工标识保持顺序稳定，与加入名册早晚无关")
        }
        return tie.ahead
            ? tr("与 %@ 同组竞争：%@，因此排在 %@ 前面。", other.displayName, rule, other.displayName)
            : tr("与 %@ 同组竞争：%@，因此排在 %@ 后面。", other.displayName, rule, other.displayName)
    }
}

private func dateText(_ date: BusinessDate?) -> String {
    date?.rawValue ?? "—"
}

private func numberText(_ number: Int?) -> String {
    number.map(String.init) ?? "—"
}
