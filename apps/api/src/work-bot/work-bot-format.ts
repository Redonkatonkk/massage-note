import { BadRequestException } from "@nestjs/common";
import { parseWorkBotDollarValue, WorkBotRequestError } from "./work-bot-values.js";

export { formatWorkBotMoney, formatWorkBotTime } from "./work-bot-values.js";

/** Parse a user-provided dollar amount into integer cents without floating point. */
export function parseWorkBotDollars(value: string): bigint {
  try {
    return parseWorkBotDollarValue(value);
  } catch (error) {
    if (error instanceof WorkBotRequestError) throw new BadRequestException(error.response);
    throw error;
  }
}
