import { apiRequest, refreshReadTimeoutMs } from "./api";
import type {
  BoardResponse,
  CatalogResponse,
  CurrentBusinessDay,
  MembershipSummary,
  StoreDetails,
  StoreMember,
} from "./types";

/**
 * Optional Worker response headers of the today page's store reads. The NAS, older Workers and the portfolio demo send
 * none, and every caller then behaves exactly as without them.
 *
 * `X-Massage-Store-Revision`: a lower bound of the store's realtime revision that the response body reflects (read in
 * the same D1 transaction as the data, or before it). `X-Massage-Weekly-Dispatch: settled` on a board read: applying
 * that date's weekly dispatch now would certainly change nothing.
 */
export const storeRevisionHeader = "X-Massage-Store-Revision";
export const weeklyDispatchHeader = "X-Massage-Weekly-Dispatch";

/** A response body with the store revision its response carried (undefined when it carried none). */
export interface Revisioned<T> {
  value: T;
  revision?: number | undefined;
}
export interface BoardRead extends Revisioned<BoardResponse> {
  weeklyDispatchSettled: boolean;
}

export function parseStoreRevision(value: string | null): number | undefined {
  if (value === null || !/^\d{1,16}$/.test(value.trim())) return undefined;
  const revision = Number(value.trim());
  return Number.isSafeInteger(revision) ? revision : undefined;
}

async function read<T>(
  path: string,
  onHeaders?: (headers: Headers) => void,
): Promise<Revisioned<T>> {
  let revision: number | undefined;
  const value = await apiRequest<T>(path, {
    timeoutMs: refreshReadTimeoutMs,
    responseHeaders: (headers) => {
      revision = parseStoreRevision(headers.get(storeRevisionHeader));
      onHeaders?.(headers);
    },
  });
  return { value, revision };
}

/** The smallest revision, or undefined when any is missing: the store state every one of the responses includes. */
export function minRevision(revisions: ReadonlyArray<number | undefined>): number | undefined {
  if (!revisions.length || revisions.some((revision) => revision === undefined)) return undefined;
  return Math.min(...(revisions as number[]));
}

const boardPathFor = (storeId: string, date: string) => `/stores/${storeId}/boards/${date}`;
async function readBoard(storeId: string, date: string): Promise<BoardRead> {
  let weeklyDispatchSettled = false;
  const board = await read<BoardResponse>(boardPathFor(storeId, date), (headers) => {
    weeklyDispatchSettled = headers.get(weeklyDispatchHeader)?.trim().toLowerCase() === "settled";
  });
  return { ...board, weeklyDispatchSettled };
}

/**
 * Reads a board, and with `apply` first brings that date's weekly dispatch up to date. The board read starts at once;
 * when it reports the dispatch settled (the usual case once a day's roster is applied) no apply is sent. Otherwise
 * (the first read of a day, a future date, the NAS, the demo) the apply follows, and a board it changed is read again.
 * The revision is the one of the board response returned.
 */
export async function loadBoardFor(
  storeId: string,
  date: string,
  apply: boolean,
): Promise<BoardRead> {
  const board = await readBoard(storeId, date);
  if (!apply || board.weeklyDispatchSettled) return board;
  // This automatic preparation is repeatable under the server's concurrency checks. If its response times out,
  // the next refresh reads the current board first, including any dispatch changes this request already committed.
  const result = await apiRequest<{ applied?: boolean } | null>(
    `${boardPathFor(storeId, date)}/apply-weekly-dispatch`,
    {
      method: "POST",
      idempotent: true,
      body: {},
      timeoutMs: refreshReadTimeoutMs,
    },
  );
  return result?.applied ? readBoard(storeId, date) : board;
}

export type StoreDetailsRead = [
  Revisioned<CatalogResponse>,
  Revisioned<StoreDetails>,
  Revisioned<StoreMember[]> | null,
];
export function loadDetailsFor(
  storeId: string,
  role: MembershipSummary["role"],
): Promise<StoreDetailsRead> {
  return Promise.all([
    read<CatalogResponse>(`/stores/${storeId}/catalog`),
    read<StoreDetails>(`/stores/${storeId}`),
    role !== "EMPLOYEE" ? read<StoreMember[]>(`/stores/${storeId}/members`) : Promise.resolve(null),
  ]);
}

export function loadCurrentDayFor(storeId: string): Promise<Revisioned<CurrentBusinessDay>> {
  return read<CurrentBusinessDay>(`/stores/${storeId}/business-days/current`);
}
