import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

// Owned by the ranking part of FeatureBoard (tech spec 9.4 更多菜单). Signature fixed.

/// 排序依据: read-only sheet content from `board.ranking.explanation`, worded with `rankingReason`.
/// Has its own `NavigationStack` (title and 关闭). Any date works, historical ones included.
struct RankingExplanationView: View {
    private let board: BoardResponse
    @Environment(StoreContext.self) private var context

    init(board: BoardResponse) {
        self.board = board
    }

    var body: some View {
        RankingExplanationScreen(model: RankingExplanationModel(
            board: board,
            today: context.currentDay.businessDate,
            canManage: context.canManage,
            timeZone: context.timeZone,
        ))
    }
}

/// The sheet itself, separate from `RankingExplanationView` so previews need no `StoreContext`.
struct RankingExplanationScreen: View {
    let model: RankingExplanationModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MNSpace.panel) {
                    header
                    if model.snapshot == nil {
                        Panel {
                            EmptyStateView(model.emptyMessage)
                        }
                    } else {
                        if model.orderChanged {
                            Panel {
                                NoticeRow {
                                    Text(tr("生成后名单或顺序已调整。下方区分当前位置与生成时名次；原排序依据保持不变。"))
                                        .padding(.vertical, MNSpace.item)
                                }
                            }
                        }
                        Panel(separated: true) {
                            ForEach(model.items) { item in
                                RankingExplanationItemView(item: item)
                            }
                        }
                    }
                }
                .padding(MNSpace.page)
            }
            .background(MNColor.ground)
            .navigationTitle(tr("排序依据"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("关闭")) { dismiss() }
                }
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: MNSpace.tight) {
            Text(model.dateText)
                .font(MNFont.panelTitle)
                .foregroundStyle(MNColor.text)
                .accessibilityAddTraits(.isHeader)
            Group {
                if let generatedText = model.generatedText {
                    Text(generatedText).money()
                }
                if let referenceHeadText = model.referenceHeadText {
                    Text(referenceHeadText).money()
                }
            }
            .font(MNFont.label)
            .foregroundStyle(MNColor.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One member: name and current status, the generated position, and the reasons as a list.
struct RankingExplanationItemView: View {
    let item: RankingExplanationModel.Item

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.label) {
            AdaptiveStack(alignment: .firstTextBaseline, spacing: MNSpace.item) {
                Text(item.name)
                    .font(MNFont.panelTitle)
                    .foregroundStyle(MNColor.text)
                    .frame(maxWidth: .infinity, alignment: .leading)
                StatusPill(item.statusText, tone: .neutral)
            }
            if let generatedText = item.generatedText {
                Text(generatedText)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
            }
            if item.movedSinceGeneration {
                Text(tr("当前位置已因生成后的名单或顺序调整而改变，不是原自动排位结果。"))
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.pendingText)
            }
            if item.entry == nil {
                Text(tr("未参与上次生成（可能是之后新增、恢复显示，或当时已隐藏），没有本次自动排序依据。"))
                    .font(MNFont.body)
                    .foregroundStyle(MNColor.muted)
            } else {
                VStack(alignment: .leading, spacing: MNSpace.tight) {
                    ForEach(Array(item.reasons.enumerated()), id: \.offset) { _, reason in
                        HStack(alignment: .firstTextBaseline, spacing: MNSpace.label) {
                            Text(verbatim: "•")
                                .foregroundStyle(MNColor.muted)
                                .accessibilityHidden(true)
                            Text(reason)
                                .foregroundStyle(MNColor.text)
                                .money()
                        }
                    }
                }
                .font(MNFont.body)
            }
        }
        .multilineTextAlignment(.leading)
        .padding(MNSpace.panel)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

#if DEBUG
    #Preview("排序依据") {
        RankingExplanationScreen(model: RankingExplanationModel(
            board: RankingExplanationPreview.board(),
            today: RankingExplanationPreview.today,
            canManage: true,
            timeZone: RankingExplanationPreview.timeZone,
        ))
    }

    #Preview("排序依据 · 已调整") {
        RankingExplanationScreen(model: RankingExplanationModel(
            board: RankingExplanationPreview.board(reordered: true),
            today: RankingExplanationPreview.today,
            canManage: true,
            timeZone: RankingExplanationPreview.timeZone,
        ))
    }

    #Preview("排序依据 · 无依据") {
        RankingExplanationScreen(model: RankingExplanationModel(
            board: RankingExplanationPreview.board(withExplanation: false),
            today: RankingExplanationPreview.today.adding(days: 1),
            canManage: true,
            timeZone: RankingExplanationPreview.timeZone,
        ))
    }
#endif
