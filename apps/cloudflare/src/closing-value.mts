import type { ClosingPreviewState } from "../../api/src/finance/closing-values.ts";
import { camelize, prismaDate } from "./d1-values.mts";

export function serializeClosing(row: Record<string, unknown>) {
  return camelize({
    ...row, business_date: prismaDate(row.business_date as string), is_forced: Boolean(row.is_forced),
    warning_snapshot_json: JSON.parse(row.warning_snapshot_json as string), totals_snapshot_json: JSON.parse(row.totals_snapshot_json as string),
  }) as ClosingPreviewState & Record<string, unknown>;
}
