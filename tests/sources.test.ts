import { test } from "node:test";
import assert from "node:assert/strict";
import { categorySources, hiddenCategories, setSource, sourceOfName, toggleCategory } from "../src/lib/sources.ts";
import type { Catalog } from "../src/lib/types.ts";

test("source d'après le nom de la catégorie", () => {
  const is = (n: string, s?: string) => assert.equal(sourceOfName(n), s, n);
  is("[FR] Films récents", "FR");
  is("|IN| HINDI MOVIES", "IN");
  is("|FR| BOLLYWOOD", "IN"); // films indiens, même doublés
  is("UK| SKY CINEMA", "EN");
  is("4K-FR - DUNE", "FR");
  is("AR: MBC", "AR");
  is("Turkish Series", "TR");
  is("Netflix", undefined);
  is("Indiana Jones", undefined);
  is("Indie films", undefined);
});

const cat = (id: string, name: string, section: "movie" | "series" | "live" = "movie") => ({ id, name, section });
const it = (id: string, name: string, categoryId: string) => ({ key: id, id, name, categoryId, section: "movie" as const });
const catalog: Catalog = {
  categories: [cat("a", "[FR] Action"), cat("b", "[IN] Hindi"), cat("c", "Tamil 2025"), cat("d", "Action"), cat("e", "Divers"), cat("s", "[IN] Series", "series")],
  items: [it("1", "|IN| Un", "d"), it("2", "|IN| Deux", "d"), it("3", "|FR| Trois", "d"), it("4", "Quatre", "e")],
};
const src = categorySources(catalog);

test("nom muet : la source de la majorité des titres, sinon inconnue", () => {
  assert.deepEqual([...src.values()], ["FR", "IN", "IN", "IN", "?", "IN"]);
});

test("masquer une source masque toutes ses catégories, y compris les futures", () => {
  const h = setSource(new Set(["b", "a"]), catalog.categories, src, "IN", ["movie"], false);
  assert.deepEqual([...h].sort(), ["a", "src:movie:IN"]);
  assert.deepEqual(hiddenCategories(catalog, [...h]), ["a", "b", "c", "d"]);
  const later = { ...catalog, categories: [...catalog.categories, cat("z", "|IN| Nouveautés")] };
  assert.ok(hiddenCategories(later, [...h]).includes("z"));
  assert.deepEqual([...setSource(h, catalog.categories, src, "IN", ["movie"], true)], ["a"]);
});

test("recocher une catégorie d'une source masquée ne montre qu'elle", () => {
  const h = toggleCategory(new Set(["src:movie:IN"]), catalog.categories, src, catalog.categories[1]);
  assert.deepEqual(hiddenCategories(catalog, [...h]).sort(), ["c", "d"]);
  assert.deepEqual(hiddenCategories(catalog, ["a"]), ["a"]);
});
