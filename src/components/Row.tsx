import { useRef, useState } from "react";
import type { Item } from "../lib/types";

const CHUNK = 40;

interface RowProps {
  title: string;
  items: Item[];
  onOpen: (it: Item) => void;
  /** Croix « retirer » sur chaque vignette (historique, Ma liste). */
  onRemove?: (it: Item) => void;
  removeLabel?: string;
  /** Avancement 0..1 affiché en barre sous la vignette. */
  progress?: (it: Item) => number | undefined;
  /** Sous-titre affiché sur la vignette (ex. « S2 E5 »). */
  caption?: (it: Item) => string | undefined;
  action?: { label: string; run: () => void };
}

export default function Row({ title, items, onOpen, onRemove, removeLabel = "Retirer", progress, caption, action }: RowProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(CHUNK);

  const scroll = (dir: number) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: "smooth" });
  };

  const onScroll = () => {
    const el = ref.current;
    if (el && el.scrollLeft + el.clientWidth > el.scrollWidth - 400 && shown < items.length) setShown((s) => s + CHUNK);
  };

  return (
    <section className="row">
      <h3>
        {title} <small>{items.length}</small>
        {action && (
          <button className="row-action" onClick={action.run}>
            {action.label}
          </button>
        )}
      </h3>
      <div className="row-wrap">
        <button className="row-arrow left" onClick={() => scroll(-1)} aria-label="Précédent">‹</button>
        <div className="row-track" ref={ref} onScroll={onScroll}>
          {items.slice(0, shown).map((it) => {
            const p = progress?.(it);
            const cap = caption?.(it);
            return (
              <div
                key={it.key}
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
                  <img src={it.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} />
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
          })}
        </div>
        <button className="row-arrow right" onClick={() => scroll(1)} aria-label="Suivant">›</button>
      </div>
    </section>
  );
}
