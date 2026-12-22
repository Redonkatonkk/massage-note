// Feature modules depend on MNSession but not on MNRealtime (Package.swift), yet their page models need what the
// change bus hands them: `StoreChange`, the refresh rules (`boardRefreshScope`, `lostCustomersNeedRefresh`,
// `isBoardRelated`, `boardReadCovers`) and `RefreshQueue` (tech spec 8.4). Re-exporting keeps one import for them.
// Only AppFeature starts or stops the channel; pages go through `StoreContext` (MODULES.md).
@_exported import MNRealtime
