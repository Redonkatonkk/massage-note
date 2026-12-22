import MNCore
import MNDesignSystem
import MNModels
import MNStrings
import SwiftUI

/// 全店日结合计: the day's store totals exactly as the server computed them (`preview.storeTotals`), with the web
/// closing page's labels (`finance-page-client.tsx`, `closing-totals`). Below the cash, at row size, so the page's
/// answer stays the checks and the bottom button.
struct ClosingTotalsPanel: View {
    let totals: ClosingTotals

    var body: some View {
        Panel(tr("全店日结合计"), meta: counts, separated: true) {
            ListRow(tr("全店折后大费业绩"), value: Money.usdPrecise(totals.discountedFeePerformanceCents))
            ListRow(tr("全店小费总额"), value: Money.usdPrecise(totals.totalTipCents))
            ListRow(
                tr("全店客人总付款"),
                subtitle: tr("含服务、小费和礼物卡销售实收"),
                value: Money.usdPrecise(totals.customerTotalPaidCents),
            )
            ListRow(tr("礼物卡销售收入"), value: Money.usdPrecise(totals.giftCardSalesAmountCents))
            ListRow(tr("礼物卡核销支出"), value: Money.usdPrecise(totals.giftCardRedemptionCents))
            ListRow(tr("店铺收入"), subtitle: tr("卖卡记收入，核销记支出"), value: Money.usdPrecise(totals.storeIncomeCents))
        }
    }

    /// Two texts, because English needs the singular of each count (`tr`).
    private var counts: String {
        [tr("%d 条记工", totals.recordCount), tr("%d 张礼物卡", totals.giftCardSaleCount)].joined(separator: " · ")
    }
}
