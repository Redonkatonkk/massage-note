import Foundation
import MNCore

/// A text frame from the store's realtime room (tech spec 8.2, `apps/cloudflare/src/realtime-room.mts`).
enum RealtimeFrame: Equatable {
    /// The automatic answer to `ping`.
    case pong
    /// The store is still at the revision the connection asked with.
    case synced(revision: Int?)
    /// The store changed in a way the server cannot describe (`reason: "resync"`), or a malformed change.
    case resync(revision: Int?)
    /// One entity changed.
    case entity(type: String, businessDate: BusinessDate?, revision: Int?)
    /// The membership or session was revoked; the server closes the socket next.
    case sessionEnded
    /// Valid JSON of a type this version does not know.
    case unknown
    /// Text that is not a frame at all.
    case unreadable

    /// Parses one frame the way `realtime-client.ts` does: a `store.changed` without an `entityType`, or with a
    /// `reason`, is a resync; a revision counts only when it is an integer; a date keeps its first ten characters.
    init(text: String) {
        if text == "pong" {
            self = .pong
            return
        }
        guard let envelope = try? JSONDecoder().decode(Envelope.self, from: Data(text.utf8)) else {
            self = .unreadable
            return
        }
        let data = envelope.data
        let revision = data?.revision.flatMap { Int(exactly: $0) }
        switch envelope.type {
        case "store.synced":
            self = .synced(revision: revision)
        case "store.changed":
            if let entityType = data?.entityType, data?.reason?.isEmpty ?? true {
                let date = data?.businessDate.flatMap { BusinessDate(rawValue: String($0.prefix(10))) }
                self = .entity(type: entityType, businessDate: date, revision: revision)
            } else {
                self = .resync(revision: revision)
            }
        case "session.ended":
            self = .sessionEnded
        default:
            self = .unknown
        }
    }

    private struct Envelope: Decodable {
        struct Payload: Decodable {
            var reason: String?
            var entityType: String?
            var businessDate: String?
            var revision: Double?
        }

        var type: String
        var data: Payload?
    }
}
