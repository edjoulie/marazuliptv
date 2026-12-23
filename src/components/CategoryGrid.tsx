import { useEffect, useRef, useState } from "react";
import type { Item } from "../lib/types";
import Card from "./Card";

const CHUNK = 60;

interface Props {
  title: string;
  items: Item[];
  onOpen: (it: Item) => void;
  onBack: () => void;
}

/** Page d'une catégorie : tous ses titres en grille, ajoutés au fil du défilement. */
export default function CategoryGrid({ title, items, onOpen, onBack }: Props) {
  const [shown, setShown] = useState(CHUNK);
  const end = useRef<HTMLDivElement>(null);

  // Réobservé après chaque ajout : si la fin est encore visible (grand écran), on continue.
  useEffect(() => {
    if (!end.current || shown >= items.length) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setShown((s) => s + CHUNK), { rootMargin: "800px" });
    io.observe(end.current);
    return () => io.disconnect();
  }, [shown, items.length]);

  return (
    <section className="cat-page">
      <header>
        <button className="ghost small" onClick={onBack}>‹ Retour</button>
        <h2>
          {title} <small>{items.length}</small>
        </h2>
      </header>
      <div className={`cat-grid ${items[0]?.section ?? ""}`}>
        {items.slice(0, shown).map((it) => (
          <Card key={it.key} item={it} onOpen={onOpen} />
        ))}
      </div>
      <div ref={end} />
    </section>
  );
}
