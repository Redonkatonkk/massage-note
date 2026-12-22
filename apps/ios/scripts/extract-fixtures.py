#!/usr/bin/env python3
"""Copies the API responses the iOS decode tests need out of the web demo snapshot (tech spec 6.3).

Source: apps/web/demo/responses.json, synthetic data the real API produced from an isolated database. Each response
listed in FIXTURES_BY_NAME is written, pretty-printed, to Packages/MassageNoteKit/Sources/MNTestSupport/Fixtures/demo-<name>.json.
Files there without the `demo-` prefix are hand-written and left alone; stale `demo-` files are removed.

Never point this at the local development database or production: their data is realistic.

Usage: python3 apps/ios/scripts/extract-fixtures.py
"""

import json
import pathlib
import sys

IOS_ROOT = pathlib.Path(__file__).resolve().parent.parent
SNAPSHOT = IOS_ROOT.parent / "web" / "demo" / "responses.json"
FIXTURES = IOS_ROOT / "Packages" / "MassageNoteKit" / "Sources" / "MNTestSupport" / "Fixtures"
STORE = "/stores/10000000-0000-4000-8000-000000000001"

# fixture name -> snapshot key
FIXTURES_BY_NAME = {
    "me": "/me",
    "store-details": STORE,
    "catalog": f"{STORE}/catalog",
    "members": f"{STORE}/members",
    "business-day-current": f"{STORE}/business-days/current",
    "open-work-dates": f"{STORE}/business-days/open-work-dates?dateFrom=2026-10-01&dateTo=2026-10-31",
    "board-open": f"{STORE}/boards/2026-10-22",
    "board-closed": f"{STORE}/boards/2026-10-21",
    "closing-preview-warnings": f"{STORE}/closings/2026-10-22/preview",
    "closing-preview-closed": f"{STORE}/closings/2026-10-21/preview",
    "cash-settlements": f"{STORE}/cash-settlements/2026-10-22",
    "cash-settlements-closed": f"{STORE}/cash-settlements/2026-10-21",
    "gift-card-ledger": f"{STORE}/gift-card-sales",
    "analytics": f"{STORE}/finance/analytics?highlightFilter=ALL",
    "finance-summary": f"{STORE}/finance/summary?dateFrom=2026-10-01&dateTo=2026-10-22&highlightFilter=ALL",
}


def main() -> int:
    responses = json.loads(SNAPSHOT.read_text(encoding="utf-8"))["responses"]
    missing = [key for key in FIXTURES_BY_NAME.values() if key not in responses]
    if missing:
        print("missing from the snapshot:\n  " + "\n  ".join(missing), file=sys.stderr)
        return 1
    FIXTURES.mkdir(parents=True, exist_ok=True)
    wanted = {f"demo-{name}.json" for name in FIXTURES_BY_NAME}
    for stale in FIXTURES.glob("demo-*.json"):
        if stale.name not in wanted:
            stale.unlink()
    for name, key in FIXTURES_BY_NAME.items():
        text = json.dumps(responses[key], ensure_ascii=False, indent=2) + "\n"
        (FIXTURES / f"demo-{name}.json").write_text(text, encoding="utf-8")
    print(f"wrote {len(FIXTURES_BY_NAME)} fixtures to {FIXTURES.relative_to(IOS_ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
