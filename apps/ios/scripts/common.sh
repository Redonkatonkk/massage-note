# Shared helpers for apps/ios/scripts. Source it; do not run it.
# xcodebuild runs go through build slots under apps/ios/build/: each slot has its own
# DerivedData, package checkout, lock and simulator, so up to MN_BUILD_SLOTS shells (or agents)
# build at once and any more queue instead of colliding. Slot 1 uses the original paths.
set -euo pipefail

IOS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PACKAGE_DIR="$IOS_ROOT/Packages/MassageNoteKit"
BUILD_DIR="$IOS_ROOT/build"
DERIVED_DATA="$BUILD_DIR/DerivedData"
SOURCE_PACKAGES="$BUILD_DIR/SourcePackages"
LOCK_FILE="$BUILD_DIR/.xcodebuild.lock"
mkdir -p "$BUILD_DIR"

# tool <xcodegen|swiftformat|swiftlint> [args...]
# The one place that knows how the command line tools are installed (tech spec 2.2).
# Each tool is pinned by its own package under BuildTools/ (XcodeGen and SwiftLint need
# incompatible Yams versions). A prebuilt binary in BuildTools/bin/ wins when present.
tool() {
  local name="$1"; shift
  local package
  case "$name" in
    xcodegen) package="XcodeGenTool" ;;
    swiftformat) package="SwiftFormatTool" ;;
    swiftlint) package="SwiftLintTool" ;;
    *) echo "unknown tool: $name" >&2; return 1 ;;
  esac
  if [[ -x "$IOS_ROOT/BuildTools/bin/$name" ]]; then
    "$IOS_ROOT/BuildTools/bin/$name" "$@"
    return
  fi
  local built="$IOS_ROOT/BuildTools/$package/.build/release/$name"
  if [[ ! -x "$built" ]]; then
    swift build -c release --package-path "$IOS_ROOT/BuildTools/$package" --product "$name" >&2
  fi
  "$built" "$@"
}

# Available iPhone simulators, newest runtime first, one UDID per line (never a hard-coded model).
iphone_simulators() {
  xcrun simctl list devices available -j | /usr/bin/python3 -c '
import json, sys
data = json.load(sys.stdin)["devices"]
for runtime in sorted(data, reverse=True):
    if "iOS" not in runtime:
        continue
    for device in data[runtime]:
        if device["name"].startswith("iPhone") and device.get("isAvailable", True):
            print(device["udid"])
'
}

# First available simulator whose name starts with "iPhone". Set MN_SIMULATOR_ID to pin one.
simulator_id() {
  if [[ -n "${MN_SIMULATOR_ID:-}" ]]; then echo "$MN_SIMULATOR_ID"; return; fi
  local first
  first="$(iphone_simulators | head -n 1)"
  [[ -n "$first" ]] || { echo "no iPhone simulator available" >&2; return 1; }
  echo "$first"
}

# Number of build slots (default 3). 1 restores the old one-at-a-time behavior.
MN_BUILD_SLOTS="${MN_BUILD_SLOTS:-3}"

slot_suffix() { [[ "$1" == 1 ]] && echo "" || echo "-$1"; }

# Simulator for slot N: slot 1 is simulator_id; slot N is the N-th available iPhone, so two
# test runs never share a device. Falls back to slot 1's device when there are fewer iPhones.
slot_simulator() {
  local slot="$1" first other
  first="$(simulator_id)"
  if [[ "$slot" == 1 || -n "${MN_SIMULATOR_ID:-}" ]]; then echo "$first"; return; fi
  other="$(iphone_simulators | grep -v "^$first\$" | sed -n "$((slot - 1))p")"
  echo "${other:-$first}"
}

# run_in_slot <slot> <wait-seconds> [xcodebuild args...]
# Exit status 75 (EX_TEMPFAIL) means the slot was busy for the whole wait.
run_in_slot() {
  local slot="$1" wait="$2"; shift 2
  local suffix dd sp sim arg args=()
  suffix="$(slot_suffix "$slot")"
  dd="$DERIVED_DATA$suffix"
  sp="$SOURCE_PACKAGES$suffix"
  # A new slot starts from a copy-on-write clone of slot 1's package checkout (no network).
  if [[ ! -d "$sp" && -d "$SOURCE_PACKAGES" ]]; then cp -cR "$SOURCE_PACKAGES" "$sp" 2>/dev/null || true; fi
  sim="$(slot_simulator "$slot")"
  for arg in "$@"; do
    if [[ "$arg" == "id=$(simulator_id)" ]]; then args+=("id=$sim"); else args+=("$arg"); fi
  done
  /usr/bin/lockf -s -t "$wait" "$LOCK_FILE$suffix" xcodebuild \
    -derivedDataPath "$dd" \
    -clonedSourcePackagesDirPath "$sp" \
    "${args[@]}"
}

# locked_xcodebuild [args...]: xcodebuild in the first free build slot; when every slot is
# busy, wait for one (up to an hour). Pass the simulator as `-destination "id=$(simulator_id)"`;
# it is swapped for the slot's own simulator.
locked_xcodebuild() {
  local slot status
  for ((slot = 1; slot <= MN_BUILD_SLOTS; slot++)); do
    status=0
    run_in_slot "$slot" 0 "$@" || status=$?
    [[ "$status" == 75 ]] || return "$status"
  done
  slot=$(( (RANDOM % MN_BUILD_SLOTS) + 1 ))
  status=0
  run_in_slot "$slot" 3600 "$@" || status=$?
  return "$status"
}

# Short output: compiler errors and Swift warnings with file paths, xcodebuild's own errors, test results, and the
# final result line. Full logs stay in apps/ios/build/*.log.
filter_build_log() {
  grep -E "(^/.*: (error|warning): |^(xcodebuild: )?error: |^\*\* (BUILD|TEST) |^(✘|✔|◇|􀢄|􁁛)|Test (Suite|Case) .*(passed|failed)|recorded an issue|^Testing failed|^\s+Executed )" \
    | grep -Ev "/build/SourcePackages(-[0-9]+)?/" || true
}

# report_build_log <log> <lines> <status>: the short output of a finished run and the path of its log. A run that failed
# before compiling (no such simulator, a package that cannot be downloaded) may leave nothing the filter knows; then the
# end of the raw log is shown instead, so a failure is never silent.
report_build_log() {
  local log="$1" lines="$2" status="$3" short
  short="$(filter_build_log < "$log" | sed '/^$/d' | tail -n "$lines")"
  if [[ -n "$short" ]]; then
    echo "$short"
  elif [[ "$status" != 0 ]]; then
    tail -n 20 "$log"
  fi
  echo "full log: $log"
}
