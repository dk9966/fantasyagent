import type { IntelBullet } from "../api";

function age(iso: string): string {
  const hours = Math.max(0, (Date.now() - new Date(iso).getTime()) / 3_600_000);
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 24) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

/** Compact list of news facts. `lead` prefixes each line, e.g. the player's name on a league-wide feed. */
export function IntelList({ facts, lead }: { facts: Array<IntelBullet & { playerName?: string }>; lead?: boolean }) {
  if (!facts.length) return null;
  return (
    <ul className="intel">
      {facts.map((f) => (
        <li key={f.id} className={`intel__item intel__item--${f.direction}`}>
          <span className="intel__kind">{f.kind.replace("_", " ")}</span>
          <span className="intel__text">
            {lead && f.playerName ? <strong>{f.playerName}: </strong> : null}
            {f.summary}
          </span>
          <span className="intel__meta">
            {f.url ? (
              <a className="intel__link" href={f.url} target="_blank" rel="noreferrer">
                {f.source}
              </a>
            ) : (
              f.source
            )}{" "}
            · {age(f.publishedAt)}
            {f.confidence < 0.5 ? " · low confidence" : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}
