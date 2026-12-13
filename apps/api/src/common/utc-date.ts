export function dateAtUtc(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

/** Format a database calendar date without applying the server's local time zone. */
export function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}
