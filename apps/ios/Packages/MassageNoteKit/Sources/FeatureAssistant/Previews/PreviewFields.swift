import Foundation
import MNStrings

/// The fields of the assistant's store actions: what each is called on a confirm card, in which order the rows
/// come, and which fields say nothing to a person. The names follow the web's `fieldLabels` (`store-ai-chat.tsx`)
/// and `audit-details.tsx`, and the App's own forms.
nonisolated enum PreviewFields {
    /// Fields without a row: record versions and revisions only guard against overwriting newer data, an undo id and
    /// a rule id repeat what the card's record already says, a shift is always the member's own, and the server works
    /// out from the number itself whether a gift card is an online one.
    static let hidden: Set<String> = [
        "version", "boardVersion", "revision", "payoutRevision", "undoDelete", "ruleId", "shiftId", "amountMode",
        "isOnline", "giftCardIsOnline", "sourceItemId", "isCustom",
    ]

    /// Text a person typed or dictated, shown exactly as it is even when it looks like a date or a number.
    static let freeText: Set<String> = [
        "name", "fullName", "shortName", "displayName", "note", "reason", "forceReason", "reviewNote", "negativeTotalReason",
        "instructions", "alias", "priceOptionLabel", "serialNumber", "giftCardSerialNumber", "servicePriceOptions",
    ]

    /// Rows read as: which record, who, when, what, how much, then the switches and the remarks.
    private static let order = [
        "recordId", "saleId", "id", "settlementId", "deliveryId", "aliasId", "bindingId", "joinRequestId",
        "membershipId", "employeeMembershipId", "operatorMembershipId", "newOwnerMembershipId", "membershipIds", "settlements",
        "displayName", "rowId",
        "businessDate", "occurredTime", "occurredOn", "settlementDate", "dateFrom", "periodStart", "startDate", "dateTo", "periodEnd",
        "effectiveFrom", "cycle", "startAt", "endAt",
        "schedule", "fullTimeOrder", "rowIds", "items",
        "itemType", "type", "kind", "itemId", "fullName", "name", "shortName",
        "serviceItemId", "customService", "servicePriceOptions", "servicePriceOptionId", "serviceDurationMinutes", "durationMinutes",
        "addons", "discounts", "customerType", "serialNumber", "customerCount", "isWalkIn",
        "serviceItems", "addonItems", "discountItems", "priceOptions",
        "mainServiceAmountCents", "mainServiceCommissionBps", "faceValueCents", "cashCents", "cardCents",
        "amountCents", "cashAmountCents", "priceCents", "rateBps",
        "payment", "cashServiceCents", "cardServiceCents", "giftCardServiceCents", noServiceCents,
        "cashTipCents", "cardTipCents", "giftCardTipCents", noTipCents, "giftCardSerialNumber", "handoffSplit",
        "paymentScope", "amountType", "serviceWageCents", "adjustmentCents", "deductionCents", "totalPaidCents", "paidCents",
        "payoutChannel", "paymentMethod", "dailyCashOnly", "highlightFilter", "recipientPhoneE164",
        "commissionBps", "defaultCommissionBps", "globalCommissionBps", "role", "employmentType",
    ]

    private static let ranks = Dictionary(uniqueKeysWithValues: order.enumerated().map { ($1, $0) })

    /// `大费 $0.00`: a payment without any service fee.
    static let noServiceCents = "noServiceCents"
    /// `小费 $0.00`: a payment without any tip.
    static let noTipCents = "noTipCents"

    /// The keys in card order; settings and fields this App does not know follow, sorted by key.
    static func sorted(_ keys: some Sequence<String>) -> [String] {
        keys.sorted { left, right in
            let (leftRank, rightRank) = (ranks[left] ?? .max, ranks[right] ?? .max)
            return leftRank == rightRank ? left < right : leftRank < rightRank
        }
    }

    // MARK: Labels

    /// A field's label. `operation` tells apart the few keys that mean different things in different actions.
    static func label(_ key: String, operation: String = "") -> String {
        targetLabel(key, operation: operation) ?? timeLabel(key) ?? workLabel(key) ?? moneyLabel(key)
            ?? catalogLabel(key, operation: operation) ?? memberLabel(key) ?? storeLabel(key) ?? remarkLabel(key) ?? readable(key)
    }

    /// `tipPoolCents` → `Tip pool`: a field this App does not know yet, as words. The unit at the end is dropped,
    /// because the value carries it (`$`, `%`).
    static func readable(_ key: String) -> String {
        var text = key.replacingOccurrences(of: "_", with: " ").replacing(#/([a-z0-9])([A-Z])/#) { "\($0.1) \($0.2)" }
        for unit in [" Cents", " Bps", " Ids", " Id"] where text.hasSuffix(unit) {
            text.removeLast(unit.count)
            break
        }
        text = text.lowercased()
        return text.prefix(1).uppercased() + text.dropFirst()
    }

    private static func targetLabel(_ key: String, operation: String) -> String? {
        switch key {
        case "recordId": tr("记工记录")
        case "saleId": tr("礼物卡")
        case "id" where operation.hasPrefix("expense_"): tr("支出")
        case "id" where operation.hasPrefix("lost_customer_"): tr("跑客记录")
        case "settlementId": tr("工资结算")
        case "deliveryId": tr("发送记录")
        case "aliasId", "alias": tr("记工黑话")
        case "bindingId" where operation == "work_bot_remove_group": tr("微信群")
        case "bindingId": tr("微信成员")
        case "joinRequestId": tr("加入申请")
        case "membershipId", "employeeMembershipId", "membershipIds", "settlements", "rowId": tr("员工")
        case "operatorMembershipId": tr("操作人")
        case "newOwnerMembershipId": tr("新店主")
        case "rowIds", "items": tr("新顺序")
        case "fullTimeOrder": tr("全职顺序")
        default: nil
        }
    }

    private static func timeLabel(_ key: String) -> String? {
        switch key {
        case "businessDate": tr("营业日")
        case "dateFrom", "periodStart", "startDate": tr("开始日期")
        case "dateTo", "periodEnd": tr("结束日期")
        case "settlementDate": tr("结算日期")
        case "effectiveFrom": tr("生效日期")
        case "occurredTime": tr("跑客时间")
        case "occurredOn": tr("发生日期")
        case "startAt": tr("开始时间")
        case "endAt": tr("结束时间")
        case "cycle": tr("周期")
        default: nil
        }
    }

    // swiftlint:disable:next cyclomatic_complexity
    private static func workLabel(_ key: String) -> String? {
        switch key {
        case "serviceItemId", "itemId": tr("项目")
        case "customService": tr("自定义项目")
        case "servicePriceOptions", "servicePriceOptionId", "priceOptions": tr("价格档")
        case "serviceDurationMinutes": tr("项目时长")
        case "durationMinutes": tr("时长")
        case "addons": tr("额外项目")
        case "discounts": tr("折扣")
        case "customerType": tr("客人类型")
        case "customerCount": tr("客人数")
        case "isWalkIn": "Walk-in"
        case "isPlaceholder": tr("占位")
        case "isHighlighted": tr("高亮标记")
        case "isDispatchExcluded": tr("不算排工")
        case "automaticDiscountSuppressed": tr("移除自动折扣")
        case "largeFeeSettledManualFlag": tr("大费已结清")
        case "tipSettledManualFlag": tr("小费已结清")
        case "payment": tr("付款")
        case "handoffSplit": tr("接手分成")
        default: nil
        }
    }

    // swiftlint:disable:next cyclomatic_complexity
    private static func moneyLabel(_ key: String) -> String? {
        switch key {
        case noServiceCents: tr("大费")
        case noTipCents: tr("小费")
        case "cashServiceCents": tr("现金大费")
        case "cardServiceCents": tr("刷卡大费")
        case "giftCardServiceCents": tr("礼物卡大费")
        case "cashTipCents": tr("现金小费")
        case "cardTipCents": tr("刷卡小费")
        case "giftCardTipCents": tr("礼物卡小费")
        case "giftCardSerialNumber": tr("礼物卡序列号或用户名")
        case "serialNumber": tr("序列号 / 用户名")
        case "mainServiceAmountCents": tr("主要项目金额")
        case "mainServiceCommissionBps": tr("主要项目提成")
        case "faceValueCents": tr("礼物卡总金额")
        case "cashCents": tr("现金")
        case "cardCents": tr("刷卡")
        case "amountCents": tr("金额")
        case "cashAmountCents": tr("现金金额")
        case "priceCents": tr("价格")
        case "rateBps": tr("折扣比例")
        case "automaticDiscountAmountCents", "automaticDiscountRateBps": tr("自动折扣")
        case "commissionBps": tr("提成比例")
        case "serviceWageCents": tr("大费工资")
        case "adjustmentCents": tr("调整金额")
        case "deductionCents": tr("抵扣金额")
        case "totalPaidCents": tr("实付工资")
        case "paidCents": tr("本次实付金额")
        case "paymentScope": tr("工资来源")
        case "amountType": tr("工资类型")
        case "paymentMethod", "payoutChannel": tr("付款方式")
        case "dailyCashOnly": tr("日结现金")
        case "highlightFilter": tr("高光记工")
        case "recipientPhoneE164": tr("接收号码")
        default: nil
        }
    }

    private static func catalogLabel(_ key: String, operation: String) -> String? {
        switch key {
        case "type", "itemType", "kind": tr("类型")
        case "fullName": tr("完整名称")
        case "name" where operation == "store_update": tr("店铺名称")
        case "name": tr("名称")
        case "shortName": tr("简称")
        case "serviceItems": tr("主要项目")
        case "addonItems": tr("额外项目")
        case "discountItems": tr("折扣")
        case "position": tr("排列位置")
        case "isEnabled": tr("启用")
        case "defaultCommissionBps": tr("默认提成")
        default: nil
        }
    }

    private static func memberLabel(_ key: String) -> String? {
        switch key {
        case "displayName": tr("店内显示名")
        case "role": tr("角色")
        case "isServiceProvider": tr("参与记工")
        case "employmentType": tr("全职或兼职")
        case "dailySettlementEnabled": tr("每日结清")
        case "closingDeliveryEnabled": tr("接收日结短信")
        case "closingDeliveryPhoneE164": tr("短信接收号码")
        case "closingImageLocale": tr("图片语言")
        case "isHidden": tr("隐藏员工")
        case "verified": tr("核实身份并开启数据访问")
        default: nil
        }
    }

    // swiftlint:disable:next cyclomatic_complexity
    private static func storeLabel(_ key: String) -> String? {
        switch key {
        case "timezone": tr("时区")
        case "businessCutoffLocal": tr("营业日截止时间")
        case "globalCommissionBps": tr("店铺默认提成")
        case "cashSettlementEnabled": tr("店内现金结算")
        case "cashSettlementCycle": tr("结算周期")
        case "cashResetWeekday": tr("每周重置日")
        case "cashResetMonthDay": tr("每月重置日")
        case "cashResetAmountCents": tr("重置为多少（美元）")
        case "payrollPayoutRules": tr("工资发放规则")
        case "mondayThursdayAutoDiscountEnabled": tr("周一至周四自动折扣")
        case "mondayThursdayAutoDiscountThresholdCents": tr("自动折扣门槛")
        case "mondayThursdayAutoDiscountAmountCents": tr("自动折扣金额")
        case "giftCardAutoDiscountEnabled": tr("礼物卡自动折扣")
        case "giftCardAutoDiscountThresholdCents": tr("礼物卡折扣门槛")
        case "giftCardAutoDiscountBps": tr("礼物卡折扣比例")
        case "closingDefaultLocale": tr("默认图片语言")
        case "automaticDispatchEnabled": tr("每日开门排位")
        case "excludeHighlightedFromDispatch": tr("高亮记工默认不算排工")
        case "dispatchRuleId": tr("排位规则")
        case "dispatchSmsEnabled": tr("每日排工短信")
        case "sendTimeLocal": tr("每日发送时间")
        case "phoneE164": tr("接收号码")
        default: nil
        }
    }

    private static func remarkLabel(_ key: String) -> String? {
        switch key {
        case "note": tr("备注")
        case "reason": tr("原因")
        case "reviewNote": tr("审核备注")
        case "force": tr("强制日结")
        case "forceReason": tr("强制日结原因")
        case "confirmUnsettledCash": tr("允许现金未结清")
        case "negativeTotalReason": tr("负数原因")
        case "instructions": tr("店铺专属说明")
        default: nil
        }
    }
}
