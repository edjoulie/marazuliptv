import { test } from "node:test";
import assert from "node:assert/strict";
import { parseM3U } from "../src/lib/m3u.ts";
import { langLabel, normLang } from "../src/lib/lang.ts";

const sample = `#EXTM3U
#EXTINF:-1 tvg-id="tf1.fr" tvg-name="TF1 HD" tvg-logo="http://x/tf1.png" group-title="FR | Généralistes",TF1 HD
http://srv:8080/live/u/p/101.ts
#EXTINF:-1 tvg-name="Dune, Part Two (2024)" tvg-logo="http://x/dune.jpg" group-title="Films | Nouveautés",Dune, Part Two (2024)
http://srv:8080/movie/u/p/555.mkv
#EXTINF:-1 group-title="Séries | Drame",The Wire S01 E01
http://srv:8080/series/u/p/777.mp4
http://orphan/url-without-extinf
`;

test("parses sections, groups, logos and titles with commas", () => {
  const c = parseM3U(sample);
  assert.equal(c.items.length, 3);
  assert.deepEqual(c.items.map((i) => i.section), ["live", "movie", "series"]);
  assert.equal(c.items[1].name, "Dune, Part Two (2024)");
  assert.equal(c.items[0].image, "http://x/tf1.png");
  assert.equal(c.categories.length, 3);
  assert.equal(c.items[1].categoryId, "movie:Films | Nouveautés");
});

test("language codes from MKV are normalized and labelled in French", () => {
  assert.equal(normLang("fre"), "fr");
  assert.equal(normLang("fra"), "fr");
  assert.equal(normLang("und"), null);
  assert.equal(langLabel("eng", "SDH"), "Anglais (SDH)");
  assert.equal(langLabel("fre"), "Français");
  assert.equal(langLabel(null, "Commentary"), "Commentary");
});
