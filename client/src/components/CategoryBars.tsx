import type { Category, StatLine } from "../api";

const CLIP = 2;

/** Counting stats as a per-game average. Percentages as .574, matching the prep table. */
function formatStat(cat: Category, line: StatLine): string {
  if (cat === "FG%" || cat === "FT%") {
    const made = cat === "FG%" ? "FGM" : "FTM";
    const attempts = cat === "FG%" ? "FGA" : "FTA";
    const rate = line[attempts] > 0 ? line[made] / line[attempts] : 0;
    return rate.toFixed(3).replace(/^0/, "");
  }
  return line[cat].toFixed(1);
}

/** Nine small bars, one per category, centred on zero. Positive is good in every category (TO is already flipped). */
export function CategoryBars({
  scores,
  categories,
  line,
  games,
  punt = [],
  scale = CLIP,
}: {
  scores: Record<Category, number>;
  categories: Category[];
  /** Projected per-game line. Shown above each bar when this is one player. */
  line?: StatLine;
  /** Projected games. Shown beside the per-game numbers. */
  games?: number;
  punt?: Category[];
  scale?: number;
}) {
  return (
    <div className="catbars">
      {line != null && games != null ? (
        <div className="catbars__cell" title={`${Math.round(games)} projected games`}>
          <span className="catbars__value">{Math.round(games)}</span>
          <div className="catbars__track catbars__track--empty" />
          <span className="catbars__label">GP</span>
        </div>
      ) : null}
      {categories.map((cat) => {
        const raw = scores[cat] ?? 0;
        const value = Math.max(-scale, Math.min(scale, raw));
        const pct = (Math.abs(value) / scale) * 50;
        const stat = line ? formatStat(cat, line) : null;
        const cls = ["catbars__cell"];
        if (punt.includes(cat)) cls.push("catbars__cell--punted");
        return (
          <div key={cat} className={cls.join(" ")} title={stat ? `${cat} ${stat}` : `${cat}: ${raw.toFixed(2)}`}>
            {stat ? <span className="catbars__value">{stat}</span> : null}
            <div className="catbars__track">
              <div
                className={value >= 0 ? "catbars__fill catbars__fill--up" : "catbars__fill catbars__fill--down"}
                style={value >= 0 ? { left: "50%", width: `${pct}%` } : { right: "50%", width: `${pct}%` }}
              />
            </div>
            <span className="catbars__label">{cat}</span>
          </div>
        );
      })}
    </div>
  );
}
