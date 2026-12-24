import type { Item } from "../lib/types";
import { getRating, rate } from "../lib/library";

/** Pouces « J'ai aimé » / « Pas aimé ». Un second appui retire l'avis. */
export default function Rate({ item, tmdbId, compact, onDone }: { item: Item; tmdbId?: number; compact?: boolean; onDone?: () => void }) {
  const liked = getRating(item)?.liked;
  const button = (value: boolean, icon: string, label: string) => (
    <button
      type="button"
      className={liked === value ? "ghost rate on" : "ghost rate"}
      aria-pressed={liked === value}
      aria-label={compact ? `${label} : ${item.name}` : undefined}
      title={label}
      onClick={() => {
        rate(item, liked === value ? null : value, tmdbId);
        onDone?.();
      }}
    >
      {icon}{!compact && ` ${label}`}
    </button>
  );
  return (
    <>
      {button(true, "👍", "J'ai aimé")}
      {button(false, "👎", "Pas aimé")}
    </>
  );
}
