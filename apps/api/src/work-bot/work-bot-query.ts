import { businessDateFor } from "../common/device-time.js";
import { BadRequestException } from "@nestjs/common";
import type { WorkBotParsedIntent } from "@massage-note/contracts";
import { workBotDateRangeFrom, WorkBotRequestError } from "./work-bot-values.js";

export function workBotDateRange(
  intent: Extract<WorkBotParsedIntent, { kind: "QUERY" }>,
  store: { timezone: string },
  now: Date,
) {
  try {
    return workBotDateRangeFrom(
      intent,
      businessDateFor({ startAt: now, timezone: store.timezone }),
    );
  } catch (error) {
    if (error instanceof WorkBotRequestError) throw new BadRequestException(error.response);
    throw error;
  }
}
