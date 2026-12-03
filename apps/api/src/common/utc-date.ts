export function dateAtUtc(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}
