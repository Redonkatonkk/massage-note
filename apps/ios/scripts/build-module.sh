#!/usr/bin/env bash
# Builds one package target (and what it depends on) for the simulator. Faster than the app.
# Usage: scripts/build-module.sh FeatureBoard
source "$(dirname "$0")/common.sh"
TARGET="${1:?usage: build-module.sh <TargetName>}"
SIM="$(simulator_id)"
LOG="$BUILD_DIR/module-$TARGET.log"
cd "$PACKAGE_DIR"
set +e
locked_xcodebuild -scheme "$TARGET" -destination "id=$SIM" CODE_SIGNING_ALLOWED=NO build > "$LOG" 2>&1
STATUS=$?
set -e
report_build_log "$LOG" 80 "$STATUS"
exit $STATUS
