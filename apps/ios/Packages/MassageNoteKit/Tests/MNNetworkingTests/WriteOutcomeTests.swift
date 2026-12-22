import Dependencies
import Foundation
import MNCore
import MNModels
@testable import MNNetworking
import Testing

/// The write classification of apps/web/lib/work-record-saves.ts (tech spec 7.6). The first three tests port the
/// classification cases of work-record-saves.test.ts; the table covers each branch of the web rule
/// `!(error instanceof ApiError) || status >= 500 || status === 408 || IDEMPOTENCY_* → uncertain`.
struct WriteOutcomeTests {
    static let key = IdempotencyKey(rawValue: "original-key-000001")

    /// Sends one write through the real client and classifies it.
    static func outcome(_ response: @escaping MockServer.Handler) async -> WriteOutcome<Created> {
        let harness = Harness(response)
        return await WriteOutcome.perform {
            try await harness.unauthenticated().send(.post, "/stores/s1/work-records", body: ["note": "x"], idempotencyKey: key)
        }
    }

    @Test func `uncertain writes retry the identical body and key`() async {
        let attempts = LockIsolated(0)
        let harness = Harness { _ in
            attempts.withValue { $0 += 1 }
            if attempts.value == 1 { throw URLError(.networkConnectionLost) }
            return .json(201, #"{"id":"saved"}"#)
        }
        let client = harness.unauthenticated()
        let write: () async throws -> Created = {
            try await client.send(.post, "/stores/s1/work-records", body: ["startAt": "2026-10-28T14:00:00Z"], idempotencyKey: Self.key)
        }

        let first = await WriteOutcome.perform(write)
        let retried = await WriteOutcome.perform(write)

        #expect(first.isUncertain)
        #expect(retried == .succeeded(Created(id: "saved")))
        let requests = harness.server.requests
        #expect(requests.map { $0.header("Idempotency-Key") } == [Self.key.rawValue, Self.key.rawValue])
        #expect(requests[0].body == requests[1].body)
    }

    @Test(arguments: ["IDEMPOTENCY_REQUEST_IN_PROGRESS", "IDEMPOTENCY_KEY_EXPIRED"])
    func `keeps an unresolved idempotency key uncertain instead of making a new write`(_ code: String) async {
        let outcome = await Self.outcome { _ in .json(409, #"{"code":"\#(code)","messageZh":"请求处理中","requestId":"r"}"#) }

        #expect(outcome.isUncertain)
        #expect(outcome.error?.code == code)
    }

    @Test func `definitive rejection keeps the code and the latest resource`() async throws {
        let body = #"""
        {"code":"WORK_RECORD_VERSION_CONFLICT","messageZh":"Conflict","requestId":"r","latestResource":{"id":"saved","version":2}}
        """#
        let outcome = await Self.outcome { _ in .json(409, body) }

        guard case let .failed(error) = outcome else {
            Issue.record("expected failed, got \(outcome)")
            return
        }
        #expect(error.kind == .conflict)
        #expect(error.code == "WORK_RECORD_VERSION_CONFLICT")
        let latest = try JSONSerialization.jsonObject(with: #require(error.latestResourceData)) as? [String: Any]
        #expect(latest?["version"] as? Int == 2)
    }

    struct Case: Sendable, CustomTestStringConvertible {
        let name: String
        let response: @Sendable () throws -> MockResponse
        let uncertain: Bool

        var testDescription: String { name }

        static func status(_ status: Int, _ code: String, uncertain: Bool) -> Case {
            Case(
                name: "\(status) \(code)",
                response: { .json(status, #"{"code":"\#(code)","messageZh":"x","requestId":"r"}"#) },
                uncertain: uncertain,
            )
        }
    }

    static let cases: [Case] = [
        Case(name: "no connection", response: { throw URLError(.notConnectedToInternet) }, uncertain: true),
        Case(name: "timeout", response: { throw URLError(.timedOut) }, uncertain: true),
        .status(408, "REQUEST_TIMEOUT", uncertain: true),
        .status(500, "HTTP_500", uncertain: true),
        .status(503, "DATABASE_QUOTA_EXHAUSTED", uncertain: true),
        Case(name: "502 proxy page", response: { .text(502, "<html>Bad gateway</html>") }, uncertain: true),
        .status(400, "VALIDATION_FAILED", uncertain: false),
        .status(403, "STORE_ACCESS_DENIED", uncertain: false),
        .status(404, "HTTP_404", uncertain: false),
        .status(409, "WORK_RECORD_VERSION_CONFLICT", uncertain: false),
        .status(426, "CLIENT_UPGRADE_REQUIRED", uncertain: false),
        .status(429, "RATE_LIMITED", uncertain: false),
    ]

    @Test(arguments: cases)
    func `classifies each failure like the web`(_ testCase: Case) async {
        let outcome = await Self.outcome { _ in try testCase.response() }

        #expect(outcome.isUncertain == testCase.uncertain)
        #expect(outcome.error != nil)
    }

    @Test func `local errors are uncertain unless the request was never sent`() {
        #expect(WriteOutcome<Int>(failure: CancellationError()).isUncertain)
        #expect(WriteOutcome<Int>(failure: AppError(kind: .unknown, code: AppError.Code.decoding)).isUncertain)
        #expect(!WriteOutcome<Int>(failure: AppErrorFactory.requestNotSent()).isUncertain)
    }

    @Test func `a success keeps its value`() async {
        let outcome = await Self.outcome { _ in .json(201, #"{"id":"r1"}"#) }

        #expect(outcome == .succeeded(Created(id: "r1")))
        #expect(outcome.value == Created(id: "r1"))
        #expect(outcome.error == nil)
    }
}

private extension WriteOutcome {
    var isUncertain: Bool {
        if case .uncertain = self { return true }
        return false
    }
}
