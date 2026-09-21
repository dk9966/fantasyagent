const ZONE = "America/New_York";

export function todayInNewYork(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function hourInNewYork(now = new Date()): number {
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE,
    hour: "numeric",
    hourCycle: "h23",
  }).format(now);
  return Number(hour);
}

export function compactDate(isoDate: string): string {
  return isoDate.replaceAll("-", "");
}

export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Yahoo NBA fantasy weeks run Monday through Sunday. */
export function weekEndSunday(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  const day = d.getUTCDay();
  const untilSunday = day === 0 ? 0 : 7 - day;
  return addDays(isoDate, untilSunday);
}

export function datesBetween(fromIso: string, toIso: string): string[] {
  const out: string[] = [];
  let cursor = fromIso;
  while (cursor <= toIso) {
    out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

export function weeksBetween(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T12:00:00Z`).getTime();
  const to = new Date(`${toIso}T12:00:00Z`).getTime();
  return Math.max(0, (to - from) / (7 * 24 * 60 * 60 * 1000));
}
