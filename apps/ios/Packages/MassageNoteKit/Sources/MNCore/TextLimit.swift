public extension String {
    /// The text cut to at most `limit` UTF-16 units without splitting a character: the length JavaScript's `maxLength`
    /// and the server's `z.string().max()` count. `prefix(_:)` counts characters instead, and one emoji can be many
    /// units, so every text field with a server limit is cut with this.
    func limited(toUTF16 limit: Int) -> String {
        guard utf16.count > limit else { return self }
        var result = ""
        var used = 0
        for character in self {
            let size = character.utf16.count
            guard used + size <= limit else { break }
            result.append(character)
            used += size
        }
        return result
    }
}
