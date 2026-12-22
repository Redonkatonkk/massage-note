/// The HTTP methods the API uses.
public enum HTTPVerb: String, Sendable, CaseIterable {
    case get = "GET"
    case post = "POST"
    case put = "PUT"
    case patch = "PATCH"
    case delete = "DELETE"

    /// Everything but GET changes data: it gets the 30-second write timeout instead of the 15-second read timeout.
    public var isWrite: Bool { self != .get }
}
