import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// The 礼物卡 page (design doc 5.6): how many cards were sold and the next serial number, then physical cards by
/// serial number and online sales by username, each with its sale and the records it paid for. Reads on appear; pull
/// to refresh is the root's.
struct GiftCardLedgerView: View {
    let model: GiftCardLedgerModel

    var body: some View {
        LoadableView(
            model.ledger,
            sample: model.placeholder,
            lastUpdated: model.loadedAt,
            retry: { await model.refresh() },
        ) { ledger in
            GiftCardLedgerContent(ledger: ledger)
        }
        .task { await model.appear() }
    }
}

private struct GiftCardLedgerContent: View {
    let ledger: GiftCardLedgerResponse

    var body: some View {
        let cards = GiftCardLedgerPresentation.physicalCards(ledger)
        let accounts = GiftCardLedgerPresentation.onlineAccounts(ledger)
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            Panel {
                MetricStrip(
                    [
                        Metric(tr("已售礼物卡"), value: InsightsFormat.count(GiftCardLedgerPresentation.soldCount(ledger)), unit: tr("张")),
                        Metric(tr("下一张序列号"), value: GiftCardLedgerPresentation.nextSerial(ledger)),
                    ],
                    columns: 2,
                )
            }
            if cards.isEmpty, accounts.isEmpty {
                Panel {
                    EmptyStateView(tr("还没有售出或使用过的礼物卡。第一张销售卡会从序列号 1001 开始。"))
                }
            }
            if !cards.isEmpty {
                Panel(tr("实体卡 · 按序列号记录"), separated: true) {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(cards) { card in
                            GiftCardBlock(card: GiftCardLedgerPresentation.display(card))
                            if card.id != cards.last?.id { Hairline() }
                        }
                    }
                }
            }
            if !accounts.isEmpty {
                Panel(tr("网上卖卡 · 按用户名记录"), separated: true) {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(accounts, id: \.username) { account in
                            GiftCardBlock(card: GiftCardLedgerPresentation.display(account))
                            if account.username != accounts.last?.username { Hairline() }
                        }
                    }
                }
            }
        }
    }
}

/// One card or account: its header row, sale details, purchases and uses.
private struct GiftCardBlock: View {
    let card: GiftCardDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ListRow(card.title, subtitle: card.subtitle, value: card.amount, valueCaption: card.amountCaption)
            VStack(alignment: .leading, spacing: MNSpace.tight) {
                ForEach(card.details, id: \.self) { detail in
                    Text(detail)
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                        .money()
                }
                ForEach(card.purchases) { purchase in
                    LineItem(title: purchase.title, detail: purchase.detail, value: purchase.amount)
                }
                Text(tr("使用记录"))
                    .font(MNFont.label.weight(.semibold))
                    .foregroundStyle(MNColor.text)
                    .padding(.top, MNSpace.tight)
                if card.usages.isEmpty {
                    Text(tr("暂无使用记录"))
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                } else {
                    ForEach(card.usages) { usage in
                        LineItem(title: usage.title, detail: usage.detail, value: usage.total)
                    }
                }
            }
            .padding(.horizontal, MNSpace.panel)
            .padding(.bottom, MNSpace.panel)
        }
    }
}

/// A purchase or a use under a card: two muted lines and the amount on the right.
private struct LineItem: View {
    let title: String
    let detail: String
    let value: String

    var body: some View {
        AdaptiveStack(alignment: .firstTextBaseline, spacing: MNSpace.item) {
            VStack(alignment: .leading, spacing: 0) {
                Text(title)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.text)
                Text(detail)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(value)
                .font(MNFont.label.weight(.semibold))
                .foregroundStyle(MNColor.text)
                .money()
        }
        .padding(.vertical, MNSpace.tight)
        .accessibilityElement(children: .combine)
    }
}

#if DEBUG
    #Preview("Gift cards") {
        ScrollView {
            GiftCardLedgerView(model: InsightsPreviewData.giftCardModel())
                .padding(MNSpace.page)
        }
        .background(MNColor.ground)
    }
#endif
