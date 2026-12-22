import Foundation

/// The composer's text rules, ported from `composerMaxLength` and `appendVoiceText` in
/// `apps/web/app/store-ai-chat.tsx`. Lengths are UTF-16 code units, as the web's `maxLength` and the server's
/// `text.trim().max(4000)` (`aiMessageSchema`) count them.
nonisolated enum AssistantDraft {
    /// The longest message.
    static let maxLength = 4000

    /// The draft's length as the counter shows it.
    static func length(_ text: String) -> Int {
        text.utf16.count
    }

    /// `text` cut to `maxLength` without splitting a character.
    static func clamped(_ text: String) -> String {
        guard text.utf16.count > maxLength else { return text }
        var used = 0
        var end = text.startIndex
        for character in text {
            let size = character.utf16.count
            if used + size > maxLength { break }
            used += size
            end = text.index(after: end)
        }
        return String(text[..<end])
    }

    /// The text to send: the draft without surrounding whitespace, or nil when that is empty or too long.
    static func message(from draft: String) -> String? {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty || text.utf16.count > maxLength ? nil : text
    }

    /// A transcript appended to the draft (never sent by itself), with a space between Latin words or numbers.
    static func appendingVoiceText(_ transcript: String, to draft: String) -> String {
        // `\A` and `\z`: the very start and end, as JavaScript's `^` and `$` without the `m` flag.
        let endsLatin = draft.contains(#/[\p{Script=Latin}\p{N}.,!?;:]\z/#)
        let startsLatin = transcript.contains(#/\A[\p{Script=Latin}\p{N}]/#)
        return clamped(draft + (endsLatin && startsLatin ? " " : "") + transcript)
    }
}
