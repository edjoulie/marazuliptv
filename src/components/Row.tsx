import { useRef, useState } from "react";
import type { Item } from "../lib/types";
import Card from "./Card";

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
  /** Clic sur le titre : ouvre la page complète de la catégorie. */
  onTitle?: () => void;
  action?: { label: string; run: () => void };
}

export default function Row({ title, items, onOpen, onRemove, removeLabel, progress, caption, onTitle, action }: RowProps) {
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
        {onTitle ? (
          <button className="row-title" onClick={onTitle} title="Voir toute la catégorie">
            {title} <small>{items.length}</small>
            <span className="row-more">Tout voir ›</span>
          </button>
        ) : (
          <>
            {title} <small>{items.length}</small>
          </>
        )}
        {action && (
          <button className="row-action" onClick={action.run}>
            {action.label}
          </button>
        )}
      </h3>
      <div className="row-wrap">
        <button className="row-arrow left" onClick={() => scroll(-1)} aria-label="Précédent">‹</button>
        <div className="row-track" ref={ref} onScroll={onScroll}>
          {items.slice(0, shown).map((it) => (
            <Card key={it.key} item={it} onOpen={onOpen} onRemove={onRemove} removeLabel={removeLabel} progress={progress?.(it)} caption={caption?.(it)} />
          ))}
        </div>
        <button className="row-arrow right" onClick={() => scroll(1)} aria-label="Suivant">›</button>
      </div>
    </section>
  );
}
