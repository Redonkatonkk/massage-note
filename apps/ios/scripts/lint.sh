#!/usr/bin/env bash
# Format check, SwiftLint (strict) and the translation check.
source "$(dirname "$0")/common.sh"
cd "$IOS_ROOT"
tool swiftformat --lint --config "$IOS_ROOT/.swiftformat" App Packages/MassageNoteKit/Sources Packages/MassageNoteKit/Tests
tool swiftlint lint --strict --quiet --config "$IOS_ROOT/.swiftlint.yml"
node "$IOS_ROOT/scripts/check-strings.mjs"
