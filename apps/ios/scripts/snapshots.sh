#!/usr/bin/env bash
# Snapshot tests of tech spec 12.2 (apps/ios/docs/MODULES.md, "Snapshot tests"). They run in the hosted SnapshotTests
# bundle of MassageNote.xcodeproj (inside the blank SnapshotHost app), once in Chinese and once in English.
# Usage: scripts/snapshots.sh           compare with the reference images; fails on a difference
#        scripts/snapshots.sh record    record the reference images again
# Either way every image ends up in apps/ios/build/screens/<name>.png, with side-by-side comparisons against the
# design mockups (scripts/compare-shots.swift). Pin the device so the pixels never change:
#   MN_SIMULATOR_ID=5406E848-AA3C-4E2F-ABFA-2A2975E5D2B8 MN_BUILD_SLOTS=1 scripts/snapshots.sh
source "$(dirname "$0")/common.sh"
MODE="${1:-verify}"
case "$MODE" in
  verify | record) ;;
  *) echo "usage: snapshots.sh [record]" >&2; exit 2 ;;
esac
"$IOS_ROOT/scripts/generate.sh"
SIM="$(simulator_id)"
SCREENS="$BUILD_DIR/screens"
mkdir -p "$SCREENS"
rm -f "$SCREENS"/*.png
LOG="$BUILD_DIR/snapshots.log"
# TEST_RUNNER_ variables reach the host app (and so the tests) without the prefix.
export TEST_RUNNER_MN_SNAPSHOT_RECORD=$([[ "$MODE" == record ]] && echo 1 || echo 0)
export TEST_RUNNER_TZ="America/New_York"

STATUS=0
: > "$LOG"
set +e
locked_xcodebuild -project "$IOS_ROOT/MassageNote.xcodeproj" -scheme SnapshotTests -configuration Debug \
  -destination "id=$SIM" CODE_SIGNING_ALLOWED=NO build-for-testing >> "$LOG" 2>&1 || STATUS=$?
if [[ "$STATUS" == 0 ]]; then
  for LANGUAGE in zh-Hans en; do
    locked_xcodebuild -project "$IOS_ROOT/MassageNote.xcodeproj" -scheme SnapshotTests -configuration Debug \
      -destination "id=$SIM" -testLanguage "$LANGUAGE" -testRegion US -parallel-testing-enabled NO \
      CODE_SIGNING_ALLOWED=NO test-without-building >> "$LOG" 2>&1 || STATUS=$?
  done
fi
set -e
report_build_log "$LOG" 120 "$STATUS"
if ls "$SCREENS"/*.png > /dev/null 2>&1; then
  swift "$IOS_ROOT/scripts/compare-shots.swift" "$SCREENS" "$IOS_ROOT/../../docs/engineering/ios/shots" || STATUS=$?
fi
echo "images: $SCREENS"
exit $STATUS
