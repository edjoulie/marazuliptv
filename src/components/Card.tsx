import type { Item } from "../lib/types";
import { imageSrc } from "../lib/relay";

export interface CardProps {
  item: Item;
  onOpen: (it: Item) => void;
  /** Croix « retirer » sur la vignette (historique, Ma liste). */
  onRemove?: (it: Item) => void;
  removeLabel?: string;
  /** Avancement 0..1 affiché en barre sous la vignette. */
  progress?: number;
  /** Sous-titre affiché sur la vignette (ex. « S2 E5 »). */
  caption?: string;
}

/** Vignette d'un film, d'une série ou d'une chaîne (rangées et page catégorie). */
export default function Card({ item: it, onOpen, onRemove, removeLabel = "Retirer", progress: p, caption: cap }: CardProps) {
  return (
    <div
      className={`card ${it.section}`}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(it)}
      onKeyDown={(e) => e.key === "Enter" && onOpen(it)}
      title={it.name}
    >
      {onRemove && (
        <button
          className="card-remove"
          aria-label={`${removeLabel} : ${it.name}`}
          title={removeLabel}
          onClick={(e) => {
            e.stopPropagation();
            onRemove(it);
          }}
        >
          ✕
        </button>
      )}
      {it.image ? (
        <img src={imageSrc(it.image)} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} />
      ) : null}
      <span className="card-title">
        {cap && <em>{cap}</em>}
        {it.name}
      </span>
      {p !== undefined && p > 0 && (
        <span className="card-progress" aria-label={`Vu à ${Math.round(p * 100)} %`}>
          <span style={{ width: `${Math.min(100, Math.max(3, p * 100))}%` }} />
        </span>
      )}
    </div>
  );
}
