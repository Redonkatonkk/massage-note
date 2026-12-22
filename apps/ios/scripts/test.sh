#!/usr/bin/env bash
# Runs package tests on a simulator.
# Usage: scripts/test.sh                          every test target (MassageNoteKit-Package scheme)
#        scripts/test.sh MNCoreTests              one test target; builds only it and its dependencies
#        scripts/test.sh MNCoreTests/MoneyTests   one suite or test inside a target
# A single target gets its own generated scheme (Test-<Target>), because `-only-testing` on the
# package scheme still compiles every test target, which fails while other modules are mid-edit.
source "$(dirname "$0")/common.sh"
SIM="$(simulator_id)"
cd "$PACKAGE_DIR"

write_test_scheme() {
  local target="$1"
  local dir="$PACKAGE_DIR/.swiftpm/xcode/xcshareddata/xcschemes"
  local file="$dir/Test-$target.xcscheme"
  [[ -f "$file" ]] && return
  mkdir -p "$dir"
  cat > "$file" <<SCHEME
<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion = "2700" version = "1.7">
   <BuildAction parallelizeBuildables = "YES" buildImplicitDependencies = "YES">
   </BuildAction>
   <TestAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv = "YES">
      <Testables>
         <TestableReference skipped = "NO">
            <BuildableReference BuildableIdentifier = "primary" BlueprintIdentifier = "$target" BuildableName = "$target" BlueprintName = "$target" ReferencedContainer = "container:">
            </BuildableReference>
         </TestableReference>
      </Testables>
   </TestAction>
   <LaunchAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle = "0" useCustomWorkingDirectory = "NO" ignoresPersistentStateOnLaunch = "NO" debugDocumentVersioning = "YES" debugServiceExtension = "internal" allowLocationSimulation = "YES">
   </LaunchAction>
</Scheme>
SCHEME
}

SCHEME="MassageNoteKit-Package"
ONLY=()
LOG="$BUILD_DIR/test.log"
if [[ $# -gt 0 ]]; then
  TARGET="${1%%/*}"
  for filter in "$@"; do
    if [[ "${filter%%/*}" != "$TARGET" ]]; then
      echo "Pass filters from one test target at a time (got $TARGET and ${filter%%/*})." >&2
      exit 2
    fi
    [[ "$filter" == */* ]] && ONLY+=("-only-testing:$filter")
  done
  write_test_scheme "$TARGET"
  SCHEME="Test-$TARGET"
  LOG="$BUILD_DIR/test-$TARGET.log"
fi

set +e
locked_xcodebuild -scheme "$SCHEME" -destination "id=$SIM" \
  CODE_SIGNING_ALLOWED=NO test ${ONLY[@]+"${ONLY[@]}"} > "$LOG" 2>&1
STATUS=$?
set -e
report_build_log "$LOG" 120 "$STATUS"
exit $STATUS
