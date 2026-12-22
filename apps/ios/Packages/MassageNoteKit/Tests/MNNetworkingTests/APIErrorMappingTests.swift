import Foundation
import MNCore
import MNModels
@testable import MNNetworking
import MNStrings
import Testing

/// Status and error body → `AppError` (tech spec 4.8, 7.3).
struct APIErrorMappingTests {
    struct StatusCase: Sendable, CustomTestStringConvertible {
        let status: Int
        let body: String
        let kind: AppError.Kind
        let code: String

        var testDescription: String { "\(status) \(code)" }

        static func json(_ status: Int, _ code: String, _ kind: AppError.Kind) -> StatusCase {
            StatusCase(status: status, body: #"{"code":"\#(code)","messageZh":"消息","requestId":"server-id"}"#, kind: kind, code: code)
        }
    }

    static let resumesAt = Harness.now.addingTimeInterval(3600)

    static let statusCases: [StatusCase] = [
        .json(400, "VALIDATION_FAILED", .validation),
        .json(401, "SESSION_REQUIRED", .unauthorized),
        .json(401, "INVALID_CURRENT_PASSWORD", .validation),
        .json(401, "INVALID_PHONE_OR_PASSWORD", .validation),
        .json(403, "STORE_ACCESS_DENIED", .forbidden),
        .json(404, "HTTP_404", .unknown),
        .json(408, "REQUEST_TIMEOUT", .network),
        .json(409, "WORK_RECORD_VERSION_CONFLICT", .conflict),
        .json(413, "REQUEST_BODY_TOO_LARGE", .validation),
        .json(426, "CLIENT_UPGRADE_REQUIRED", .upgradeRequired),
        .json(429, "RATE_LIMITED", .rateLimited),
        .json(500, "HTTP_500", .server),
        .json(503, "RATE_LIMIT_UNAVAILABLE", .server),
        StatusCase(
            status: 503,
            body: #"{"code":"DATABASE_QUOTA_EXHAUSTED","messageZh":"额度已用完","requestId":"q","resumesAt":"\#(MNJSON.formatDate(resumesAt))"}"#,
            kind: .servicePaused(resumesAt: resumesAt),
            code: "DATABASE_QUOTA_EXHAUSTED",
        ),
        StatusCase(status: 502, body: "<html>Bad gateway</html>", kind: .server, code: AppError.Code.requestFailed),
        StatusCase(status: 404, body: "", kind: .server, code: AppError.Code.requestFailed),
        StatusCase(status: 403, body: "<html>Forbidden</html>", kind: .server, code: AppError.Code.requestFailed),
        StatusCase(status: 409, body: #"{"message":"no code"}"#, kind: .conflict, code: AppError.Code.requestFailed),
    ]

    @Test(arguments: statusCases)
    func `each status maps to its error kind`(_ testCase: StatusCase) async {
        let harness = Harness { _ in
            MockResponse(status: testCase.status, headers: ["Content-Type": "application/json"], body: Data(testCase.body.utf8))
        }

        let error = await #expect(throws: AppError.self) {
            try await harness.unauthenticated().send(.post, "/auth/password", body: EmptyBody(), idempotencyKey: nil)
        }

        #expect(error?.kind == testCase.kind)
        #expect(error?.code == testCase.code)
    }

    @Test func `the error body fills the message, field errors, latest resource and request ID`() throws {
        let body = #"""
        {"code":"WORK_RECORD_VERSION_CONFLICT","messageZh":"记录已被修改","requestId":"req-9",
         "fieldErrors":{"startAt":["时间无效"]},"latestResource":{"id":"r1","version":3}}
        """#

        let error = APIErrorMapping.error(status: 409, data: Data(body.utf8), requestID: "sent-id", now: Harness.now)

        #expect(error.kind == .conflict)
        #expect(error.message == MNStrings.apiErrorMessage(code: "WORK_RECORD_VERSION_CONFLICT", messageZh: "记录已被修改"))
        #expect(error.fieldErrors == ["startAt": ["时间无效"]])
        #expect(error.requestID == "req-9")
        let latest = try JSONSerialization.jsonObject(with: #require(error.latestResourceData)) as? [String: Any]
        #expect(latest?["id"] as? String == "r1")
        #expect(latest?["version"] as? Int == 3)
    }

    @Test func `a body that is not JSON uses the web fallback message and the sent request ID`() {
        let error = APIErrorMapping.error(status: 502, data: Data("<html/>".utf8), requestID: "sent-id", now: Harness.now)

        #expect(error.code == "REQUEST_FAILED")
        #expect(error.message == MNStrings.apiErrorMessage(code: "REQUEST_FAILED", messageZh: "请求失败，请稍后重试"))
        #expect(error.requestID == "sent-id")
        #expect(error.latestResourceData == nil)
    }

    @Test func `an invalid or past resume time falls back to the next UTC midnight`() throws {
        let midnight = try #require(MNJSON.parseDate("2027-01-15T00:00:00Z"))
        let now = try #require(MNJSON.parseDate("2027-01-14T21:30:00Z"))

        #expect(APIErrorMapping.resumeDate(nil, now: now) == midnight)
        #expect(APIErrorMapping.resumeDate("not a date", now: now) == midnight)
        #expect(APIErrorMapping.resumeDate("2027-01-14T20:00:00Z", now: now) == midnight)
        #expect(APIErrorMapping.resumeDate("2027-01-14T23:00:00.000Z", now: now) == MNJSON.parseDate("2027-01-14T23:00:00Z"))
    }

    @Test func `connection failures and timeouts are network errors`() async {
        let offline = Harness { _ in throw URLError(.notConnectedToInternet) }
        let slow = Harness { _ in throw URLError(.timedOut) }

        let offlineError = await #expect(throws: AppError.self) {
            try await offline.unauthenticated().send(.post, "/x", idempotencyKey: nil)
        }
        let slowError = await #expect(throws: AppError.self) { try await slow.unauthenticated().send(.post, "/x", idempotencyKey: nil) }

        #expect(offlineError?.kind == .network)
        #expect(offlineError?.code == AppError.Code.network)
        #expect(slowError?.kind == .network)
        #expect(slowError?.code == AppError.Code.timeout)
    }

    @Test func `a client rejection is a definitive 4xx about the request`() {
        #expect(AppError(kind: .validation, code: "VALIDATION_FAILED").isClientRejection)
        #expect(AppError(kind: .unauthorized, code: "INVALID_FIREBASE_TOKEN").isClientRejection)
        #expect(AppError(kind: .unknown, code: "HTTP_404").isClientRejection)
        #expect(!AppError(kind: .unknown, code: AppError.Code.requestFailed).isClientRejection)
        #expect(!AppError(kind: .network, code: AppError.Code.timeout).isClientRejection)
        #expect(!AppError(kind: .rateLimited, code: "RATE_LIMITED").isClientRejection)
        #expect(!AppError(kind: .server, code: "HTTP_500").isClientRejection)
        #expect(!AppError(kind: .upgradeRequired, code: "CLIENT_UPGRADE_REQUIRED").isClientRejection)
    }
}
