import MNModels

/// Shapes drawn redacted while the first `GET /me` runs, so the panels do not jump when the account arrives.
enum ProfilePlaceholder {
    static let account = MeResponse(
        id: "placeholder",
        phoneE164: "+12025550100",
        firstName: "First",
        lastName: "Last",
        status: "ACTIVE",
        needsProfile: false,
        hasPassword: true,
    )

    static let ownedStores = [OwnedStore(id: "placeholder", name: "Store name")]
}
