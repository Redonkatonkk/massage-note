#!/usr/bin/env bash
# Rewrites Swift files with SwiftFormat (lint.sh only checks).
source "$(dirname "$0")/common.sh"
cd "$IOS_ROOT"
tool swiftformat --config "$IOS_ROOT/.swiftformat" App Packages/MassageNoteKit/Sources Packages/MassageNoteKit/Tests
