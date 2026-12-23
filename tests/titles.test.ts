import { test } from "node:test";
import assert from "node:assert/strict";
import { findInCatalog, parseTitle } from "../src/lib/titles.ts";

test("parseTitle retire langue, qualité et année", () => {
  const t = (n: string) => {
    const p = parseTitle(n);
    return [p.title, p.year, p.lang];
  };
  assert.deepEqual(t("FR - Inception (2010) 4K"), ["Inception", 2010, "FR"]);
  assert.deepEqual(t("[FR] Le Parrain VOSTFR"), ["Le Parrain", undefined, "FR"]);
  assert.deepEqual(t("|EN| Heat - 1995"), ["Heat", 1995, "EN"]);
  assert.deepEqual(t("4K-FR - Dune [MULTI]"), ["Dune", undefined, "FR"]);
  assert.deepEqual(t("WALL-E"), ["WALL-E", undefined, undefined]);
  assert.deepEqual(t("1917"), ["1917", undefined, undefined]);
  assert.deepEqual(t("Blade Runner 2049"), ["Blade Runner 2049", undefined, undefined]);
});

test("findInCatalog : langue, année, catégories masquées", () => {
  const it = (id: string, name: string, categoryId: string) => ({ key: id, id, name, categoryId, section: "movie" as const });
  const cat = {
    categories: [{ id: "f", name: "[FR] Films", section: "movie" as const }, { id: "e", name: "[EN] Films", section: "movie" as const }],
    items: [it("1", "Dune (1984)", "f"), it("2", "Dune (2021)", "e"), it("3", "Dune (2021)", "f")],
  };
  const dune = { id: 1, type: "movie" as const, title: "Dune : Première partie", original: "Dune", year: 2021 };
  assert.equal(findInCatalog(cat, dune, new Set(), "FR")?.id, "3");
  assert.equal(findInCatalog(cat, dune, new Set(["f"]), "FR")?.id, "2");
  assert.equal(findInCatalog(cat, { ...dune, year: 2000 }, new Set()), undefined);
});
