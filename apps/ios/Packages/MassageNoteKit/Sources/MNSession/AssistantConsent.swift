import Dependencies
import Foundation

/// Which members agreed that the assistant sends their questions, store records and recordings to OpenAI and MiniMax.
/// App Review Guideline 5.1.2(i): an app says which personal data goes to another company's AI, and asks before it
/// sends any. The 助手 tab asks before the first question or recording; 我的 shows the answer and takes it back.
/// Kept on this device by membership, so two people on a shared phone, and two stores with different records, each
/// have their own answer.
public nonisolated struct AssistantConsent: Sendable {
    /// The version of the text a member agrees to (`AssistantDisclosure` in MNSharedUI). A text that tells a member
    /// something new (other data, another company, another purpose) gets the next number, and everybody is asked again.
    public static let version = 1

    /// The version a member agreed to; nil when they never did or took it back.
    public var agreedVersion: @Sendable (_ membershipID: String) -> Int?
    /// Saves the version a member agreed to; nil removes it.
    public var save: @Sendable (_ version: Int?, _ membershipID: String) -> Void

    public init(
        agreedVersion: @escaping @Sendable (_ membershipID: String) -> Int?,
        save: @escaping @Sendable (_ version: Int?, _ membershipID: String) -> Void,
    ) {
        self.agreedVersion = agreedVersion
        self.save = save
    }

    /// Whether this member agreed to the text as it reads now.
    public func isGiven(by membershipID: String) -> Bool {
        agreedVersion(membershipID) == Self.version
    }

    /// This member agrees to the text as it reads now.
    public func give(by membershipID: String) {
        save(Self.version, membershipID)
    }

    /// This member takes the consent back: they are asked before the next question or recording.
    public func withdraw(by membershipID: String) {
        save(nil, membershipID)
    }

    /// Answers kept in memory, by membership ID, for tests and previews.
    public static func inMemory(_ versions: [String: Int] = [:]) -> AssistantConsent {
        let answers = LockIsolated(versions)
        return AssistantConsent(
            agreedVersion: { membershipID in answers.value[membershipID] },
            save: { version, membershipID in answers.withValue { $0[membershipID] = version } },
        )
    }
}

nonisolated extension AssistantConsent: DependencyKey {
    private static func defaultsKey(_ membershipID: String) -> String {
        "assistantConsent.\(membershipID)"
    }

    public static let liveValue = AssistantConsent(
        agreedVersion: { membershipID in UserDefaults.standard.object(forKey: defaultsKey(membershipID)) as? Int },
        save: { version, membershipID in UserDefaults.standard.set(version, forKey: defaultsKey(membershipID)) },
    )

    public static var previewValue: AssistantConsent { .inMemory() }
    public static var testValue: AssistantConsent { .inMemory() }
}

public nonisolated extension DependencyValues {
    /// Who agreed to what the assistant sends to other companies.
    var assistantConsent: AssistantConsent {
        get { self[AssistantConsent.self] }
        set { self[AssistantConsent.self] = newValue }
    }
}
