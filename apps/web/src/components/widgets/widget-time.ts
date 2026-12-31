/** A leaf, so that prayer-times.ts and widget-summary.ts can both use it without a cycle. */

/** "YYYY-MM-DDTHH:MM" wall time in `timeZone`, matching how sun times arrive from the server. */
export function clockIn(timeZone: string, now: Date): string {
  // sv-SE formats as "2026-11-25 09:30"
  const s = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return s.replace(' ', 'T');
}

export function duration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  if (h === 0 && m > 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** How long from now until `at`, in whole minutes rounded up, as Sunrise counts them. */
export const minutesLeft = (at: Date, now: Date) =>
  duration(Math.ceil((at.getTime() - now.getTime()) / 60_000));
