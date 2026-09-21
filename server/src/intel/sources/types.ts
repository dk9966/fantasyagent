/** A news item as fetched, before storage or extraction. */
export type RawItem = {
  externalId: string;
  url: string | null;
  title: string;
  body: string;
  author: string | null;
  publishedAt: Date;
};

export type PoolPlayer = { playerKey: string; name: string; team: string; espnId: string | null; adp: number | null };

export type SourceContext = {
  now: Date;
  /** Draftable pool ordered by market rank, for per-player sources. */
  pool: PoolPlayer[];
  /** Persisted per-source scratch (cursors, daily counters). */
  meta: Record<string, unknown>;
};

export type SourceResult = { items: RawItem[]; meta?: Record<string, unknown> };

export type Source = {
  id: string;
  cadenceMs: number;
  enabled: () => boolean;
  fetch: (ctx: SourceContext) => Promise<SourceResult>;
};

export const MINUTE = 60_000;

/** Keep bodies short; the model reads hundreds of these. */
export function clip(text: string, max = 700): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
