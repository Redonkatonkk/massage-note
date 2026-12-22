#!/usr/bin/env bash
# Generates the project and builds the Debug app for the simulator.
# Usage: scripts/build.sh [Debug|Release]
source "$(dirname "$0")/common.sh"
CONFIGURATION="${1:-Debug}"
"$IOS_ROOT/scripts/generate.sh"
SIM="$(simulator_id)"
set +e
locked_xcodebuild -project "$IOS_ROOT/MassageNote.xcodeproj" -scheme MassageNote \
  -configuration "$CONFIGURATION" -destination "id=$SIM" \
  CODE_SIGNING_ALLOWED=NO build > "$BUILD_DIR/build.log" 2>&1
STATUS=$?
set -e
report_build_log "$BUILD_DIR/build.log" 80 "$STATUS"
exit $STATUS
