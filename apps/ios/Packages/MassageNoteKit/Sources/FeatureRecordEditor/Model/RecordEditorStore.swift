import Foundation
import MNCore
import MNModels
import MNSession

/// What the editor needs from `StoreContext`, read once when the editor opens. A value, so the models can be
/// tested without a loaded `StoreContext` (its properties are only settable inside MNSession).
struct RecordEditorStore {
    var storeID: String
    /// The signed-in member's membership.
    var membershipID: String
    var role: StoreRole
    var currentDay: StoreDay
    var catalog: CatalogResponse
    var members: [StoreMember]
    /// `StoreDetails.excludeHighlightedFromDispatch`: a highlighted record is 不算排工 unless the user says otherwise.
    var excludeHighlightedFromDispatch: Bool
    /// `StoreDetails.mondayThursdayAutoDiscountEnabled`: whether saving may add the weekday discount, and the note that
    /// highlighted records do not get it.
    var mondayThursdayAutoDiscountEnabled: Bool
    /// `StoreDetails.businessCutoffLocal`, copied into a new record's snapshot.
    var businessCutoff: String
    /// The signed-in member's own name, used when the member list does not have them.
    var displayName: String

    var canManage: Bool { role.canManage }
    var timeZone: TimeZone { currentDay.timeZone }

    func member(_ id: String) -> StoreMember? {
        members.first { $0.id == id }
    }

    func memberName(_ id: String) -> String? {
        member(id)?.displayName ?? (id == membershipID ? displayName : nil)
    }
}

extension RecordEditorStore {
    init(_ context: StoreContext) {
        self.init(
            storeID: context.storeID,
            membershipID: context.membershipID,
            role: context.role,
            currentDay: context.currentDay,
            catalog: context.catalog,
            members: context.members,
            excludeHighlightedFromDispatch: context.details?.excludeHighlightedFromDispatch ?? false,
            mondayThursdayAutoDiscountEnabled: context.details?.mondayThursdayAutoDiscountEnabled ?? false,
            businessCutoff: context.details?.businessCutoffLocal ?? "",
            displayName: context.displayName,
        )
    }
}
