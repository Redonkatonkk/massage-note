// Feature modules depend on MNAPI but not on MNNetworking (Package.swift), yet they need the networking types that
// MNAPI's signatures and the write flow use: `APIResponse` (reads that carry the store revision) and `WriteOutcome`
// (tech spec 7.6). Re-exporting keeps one import for both. Endpoint paths still live only in MNAPI (MODULES.md).
@_exported import MNNetworking
