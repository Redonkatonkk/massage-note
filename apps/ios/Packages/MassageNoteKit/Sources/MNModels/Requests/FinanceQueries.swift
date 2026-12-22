import Foundation
import MNCore

// Ported from financeQuerySchema (packages/contracts/src/finance.ts) and financeAnalyticsQuerySchema
// (packages/contracts/src/finance-analytics.ts). These are query strings, not bodies.

/// The query of `GET /stores/:storeId/finance/summary`. Empty `membershipIds` means every member.
public struct FinanceQuery: Sendable, Equatable {
    public var dateFrom: BusinessDate?
    public var dateTo: BusinessDate?
    public var membershipIds: [String]
    public var paymentMethod: FinancePaymentMethod
    public var amountType: FinanceAmountType
    public var highlightFilter: FinanceHighlightFilter

    public init(
        dateFrom: BusinessDate? = nil,
        dateTo: BusinessDate? = nil,
        membershipIds: [String] = [],
        paymentMethod: FinancePaymentMethod = .all,
        amountType: FinanceAmountType = .all,
        highlightFilter: FinanceHighlightFilter = .all,
    ) {
        self.dateFrom = dateFrom
        self.dateTo = dateTo
        self.membershipIds = membershipIds
        self.paymentMethod = paymentMethod
        self.amountType = amountType
        self.highlightFilter = highlightFilter
    }

    /// The query items in the web's order; `membershipIds` is one comma-separated item, left out when empty.
    public var queryItems: [URLQueryItem] {
        var items: [URLQueryItem] = []
        if let dateFrom { items.append(URLQueryItem(name: "dateFrom", value: dateFrom.rawValue)) }
        if let dateTo { items.append(URLQueryItem(name: "dateTo", value: dateTo.rawValue)) }
        if !membershipIds.isEmpty { items.append(URLQueryItem(name: "membershipIds", value: membershipIds.joined(separator: ","))) }
        items.append(URLQueryItem(name: "paymentMethod", value: paymentMethod.rawValue))
        items.append(URLQueryItem(name: "amountType", value: amountType.rawValue))
        items.append(URLQueryItem(name: "highlightFilter", value: highlightFilter.rawValue))
        return items
    }
}

/// The query of `GET /stores/:storeId/finance/analytics`. Without dates the server uses its default range.
public struct FinanceAnalyticsQuery: Sendable, Equatable {
    public var dateFrom: BusinessDate?
    public var dateTo: BusinessDate?
    public var highlightFilter: FinanceHighlightFilter?

    public init(dateFrom: BusinessDate? = nil, dateTo: BusinessDate? = nil, highlightFilter: FinanceHighlightFilter? = nil) {
        self.dateFrom = dateFrom
        self.dateTo = dateTo
        self.highlightFilter = highlightFilter
    }

    /// Only the parameters that are set.
    public var queryItems: [URLQueryItem] {
        var items: [URLQueryItem] = []
        if let dateFrom { items.append(URLQueryItem(name: "dateFrom", value: dateFrom.rawValue)) }
        if let dateTo { items.append(URLQueryItem(name: "dateTo", value: dateTo.rawValue)) }
        if let highlightFilter { items.append(URLQueryItem(name: "highlightFilter", value: highlightFilter.rawValue)) }
        return items
    }
}
