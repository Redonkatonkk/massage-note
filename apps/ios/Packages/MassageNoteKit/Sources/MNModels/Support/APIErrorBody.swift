/// The JSON body of every non-2xx response (`apiErrorSchema`, type `ApiError`, in packages/contracts/src/common.ts).
/// Named `APIErrorBody` so it is not confused with `AppError`, which MNNetworking builds from it.
public struct APIErrorBody: Decodable, Sendable, Equatable {
    public var code: String
    public var messageZh: String
    public var requestId: String
    public var fieldErrors: [String: [String]]?
    /// The current server copy on a 409 (a `WorkRecord`, `AccountOwnedStores`, …); decode with `JSONValue.decode(as:)`.
    public var latestResource: JSONValue?
    /// Only on 503 `DATABASE_QUOTA_EXHAUSTED`: when service resumes, as the server's ISO string (MNNetworking parses it leniently).
    public var resumesAt: String?

    public init(
        code: String,
        messageZh: String,
        requestId: String,
        fieldErrors: [String: [String]]? = nil,
        latestResource: JSONValue? = nil,
        resumesAt: String? = nil,
    ) {
        self.code = code
        self.messageZh = messageZh
        self.requestId = requestId
        self.fieldErrors = fieldErrors
        self.latestResource = latestResource
        self.resumesAt = resumesAt
    }
}
