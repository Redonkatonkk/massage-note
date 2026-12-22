@testable import AppFeature
import Testing

// English versions of the pages people use most (tech spec 11, 12.2), drawn in the `-testLanguage en` run of
// `scripts/snapshots.sh`: the app reads its language once from the system, so one process draws one language. English
// texts are the longer ones, so these also show what no longer fits.

extension Snapshots {
    @Suite(.english)
    struct English {
        @Test func `today board, owner`() async throws {
            try await drawBoard(.owner, name: "today-owner-en")
        }

        @Test func `quick record`() async throws {
            try await drawQuickRecord(name: "quick-en")
        }

        @Test func `record editor`() async throws {
            try await drawRecordEditor(name: "record-en")
        }

        @Test func earnings() async throws {
            try await drawTab(.earnings, of: .employee, name: "earnings-en")
        }

        @Test func closing() async throws {
            try await drawClosing(name: "closing-en")
        }

        @Test func insights() async throws {
            try await drawTab(.insights, of: .owner, name: "insights-en")
        }

        @Test func assistant() async throws {
            try await drawTab(.assistant, of: .owner, name: "assistant-en")
        }

        @Test func `assistant consent`() async throws {
            try await drawAssistantConsent(name: "assistant-consent-en")
        }

        @Test func profile() async throws {
            try await drawTab(.profile, of: .owner, name: "profile-en")
        }
    }
}
