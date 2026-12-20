import { useRef, useState } from "react";
import type { Item } from "../lib/types";

const CHUNK = 40;

export default function Row({ title, items, onOpen }: { title: string; items: Item[]; onOpen: (it: Item) => void }) {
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
      </h3>
      <div className="row-wrap">
        <button className="row-arrow left" onClick={() => scroll(-1)} aria-label="Précédent">‹</button>
        <div className="row-track" ref={ref} onScroll={onScroll}>
          {items.slice(0, shown).map((it) => (
            <button key={it.key} className={`card ${it.section}`} onClick={() => onOpen(it)} title={it.name}>
              {it.image ? (
                <img src={it.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} />
              ) : null}
              <span className="card-title">{it.name}</span>
            </button>
          ))}
        </div>
        <button className="row-arrow right" onClick={() => scroll(1)} aria-label="Suivant">›</button>
      </div>
    </section>
  );
}
