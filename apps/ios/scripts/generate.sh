#!/usr/bin/env bash
# Generates MassageNote.xcodeproj from project.yml (the project file is not committed).
source "$(dirname "$0")/common.sh"
if [[ ! -f "$IOS_ROOT/App/GoogleService-Info.plist" ]]; then
  echo "App/GoogleService-Info.plist is missing. Download it as README.md explains." >&2
  exit 1
fi
tool xcodegen generate --spec "$IOS_ROOT/project.yml" --project "$IOS_ROOT" --quiet
