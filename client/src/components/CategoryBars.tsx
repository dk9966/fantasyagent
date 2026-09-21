import type { Category } from "../api";

const CLIP = 2;

/** Nine small bars, one per category, centred on zero. Positive is good in every category (TO is already flipped). */
export function CategoryBars({
  scores,
  categories,
  punt = [],
  scale = CLIP,
}: {
  scores: Record<Category, number>;
  categories: Category[];
  punt?: Category[];
  scale?: number;
}) {
  return (
    <div className="catbars">
      {categories.map((cat) => {
        const value = Math.max(-scale, Math.min(scale, scores[cat] ?? 0));
        const pct = (Math.abs(value) / scale) * 50;
        const cls = ["catbars__cell"];
        if (punt.includes(cat)) cls.push("catbars__cell--punted");
        return (
          <div key={cat} className={cls.join(" ")} title={`${cat}: ${(scores[cat] ?? 0).toFixed(2)}`}>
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
