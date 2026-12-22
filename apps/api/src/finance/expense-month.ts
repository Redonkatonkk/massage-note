import type { Prisma } from "@massage-note/database";
import { expenseMonthResponse } from "./expense-values.js";

export const include = {
  rules: { orderBy: { startDate: "asc" as const }, include: { periods: true } },
};
export type Item = Prisma.ExpenseItemGetPayload<{ include: typeof include }>;
/** Authorization belongs to the caller; never expose store costs to employee views. */
export async function readExpenseMonth(
  database: Pick<Prisma.TransactionClient, "expenseItem">,
  storeId: string,
  month: string,
) {
  const items = await database.expenseItem.findMany({
    where: { storeId },
    include,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  return expenseMonthResponse(month, items);
}
