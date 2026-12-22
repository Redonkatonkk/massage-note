import Foundation

/// An in-memory cache of reads by key, shared by everyone asking for the same key: one request per key, kept in
/// insertion order up to `limit` entries (port of the cache in apps/web/lib/business-date-calendar-cache.ts).
/// A failed read is not kept. Nothing is persisted.
@MainActor
final class SharedReadCache<Key: Hashable & Sendable, Value: Sendable> {
    /// What `modify` found.
    enum ModifyResult: Equatable {
        /// Nothing is cached for the key: its next read is fresh anyway.
        case absent
        /// The key's read is still in flight: its answer may predate the change.
        case loading
        case modified
    }

    private struct Entry {
        let id: UUID
        var value: Value?
        let task: Task<Value, any Error>
    }

    private var entries: [Key: Entry] = [:]
    private var order: [Key] = []
    private let limit: Int

    init(limit: Int) {
        self.limit = limit
    }

    /// The cached value, nil while it is loading or not cached.
    func peek(_ key: Key) -> Value? {
        entries[key]?.value
    }

    /// The cached value, the read in flight, or a new read with `fetch`. A read finishing after `removeAll()` or
    /// after its entry was evicted is returned to its callers but not cached.
    func load(_ key: Key, fetch: @escaping @Sendable () async throws -> Value) async throws -> Value {
        if let entry = entries[key] {
            if let value = entry.value { return value }
            return try await entry.task.value
        }
        let id = UUID()
        let task = Task { [weak self] in
            do {
                let value = try await fetch()
                self?.store(value, for: key, id: id)
                return value
            } catch {
                self?.drop(key, id: id)
                throw error
            }
        }
        entries[key] = Entry(id: id, value: nil, task: task)
        order.append(key)
        if order.count > limit {
            entries[order.removeFirst()] = nil
        }
        return try await task.value
    }

    /// Changes a loaded value in place.
    func modify(_ key: Key, _ change: (inout Value) -> Void) -> ModifyResult {
        guard var entry = entries[key] else { return .absent }
        guard var value = entry.value else { return .loading }
        change(&value)
        entry.value = value
        entries[key] = entry
        return .modified
    }

    /// Forgets every entry; reads in flight finish for their callers only.
    func removeAll() {
        entries.removeAll()
        order.removeAll()
    }

    private func store(_ value: Value, for key: Key, id: UUID) {
        guard entries[key]?.id == id else { return }
        entries[key]?.value = value
    }

    private func drop(_ key: Key, id: UUID) {
        guard entries[key]?.id == id else { return }
        entries[key] = nil
        order.removeAll { $0 == key }
    }
}
