import type { Catalog, Category, Section } from "./types";

/**
 * Source d'une catégorie (« [IN] Hindi Movies » → Inde), d'après son nom, sinon d'après les titres qu'elle contient.
 * Une source masquée est enregistrée sous la forme « src:movie:IN », à côté des catégories masquées :
 * une nouvelle catégorie de cette source reste donc masquée.
 */
export const SECTIONS: Section[] = ["movie", "series", "live"];
export const sourceKey = (section: Section, source: string) => `src:${section}:${source}`;
export const OTHER = "?";

/** code affiché, libellé, abréviations des fournisseurs, mots reconnus dans le nom. */
const KNOWN: [string, string, string, string][] = [
  ["IN", "Inde", "IN IND HI HIN TAM TEL MAL PUN", "inde|indian?|indien(?:ne)?s?|hindi|bollywood|tollywood|kollywood|tamil|telugu|punjabi|malayalam|kannada|bengali|marathi|gujarati"],
  ["PK", "Pakistan", "PK PAK UR", "pakistan|pakistani|urdu"],
  ["FR", "France", "FR FRA FRE VF VFF VFQ", "france|french|francais(?:e)?s?|vostfr"],
  ["EN", "Anglais (USA, Royaume-Uni)", "EN ENG UK GB US USA", "english|anglais|usa|united states|united kingdom|american"],
  ["AR", "Arabe", "AR ARA ARB MA DZ TN EG LB SA AE KSA UAE QA KW IQ SY", "arabic|arabe|arab|egypt|maroc|morocco|algerie|algeria|tunisie|tunisia|liban|lebanon|ramadan|ramadhan"],
  ["AF", "Afrique", "AFR AF CI SN CM NG", "africa|african|afrique|africain|nollywood|senegal|cameroun|nigeria"],
  ["TR", "Turquie", "TR TUR TK", "turkey|turkish|turquie|turc|turk"],
  ["DE", "Allemagne", "DE GER DEU AT", "germany|german|allemagne|allemand|deutsch"],
  ["ES", "Espagne", "ES ESP SPA SP", "spain|spanish|espagne|espagnol|espana|espanol"],
  ["LAT", "Amérique latine", "LAT LA LATAM MX CO CL PE", "latino|latin|mexico|mexique|colombia|argentina|chile|peru"],
  ["IT", "Italie", "IT ITA", "italy|italian|italie|italien|italia"],
  ["PT", "Portugal", "PT POR PRT", "portugal|portuguese|portugais"],
  ["BR", "Brésil", "BR BRA", "brazil|brasil|bresil"],
  ["NL", "Pays-Bas", "NL NLD DUT", "netherlands|dutch|nederland|pays bas"],
  ["BE", "Belgique", "BE BEL", "belgium|belgique|belge"],
  ["CH", "Suisse", "CH SUI", "switzerland|suisse"],
  ["PL", "Pologne", "PL POL", "poland|polish|pologne|polska"],
  ["RO", "Roumanie", "RO ROM ROU", "romania|romanian|roumanie"],
  ["RU", "Russie", "RU RUS", "russia|russian|russie|russe"],
  ["UA", "Ukraine", "UA UKR", "ukraine|ukrainian"],
  ["GR", "Grèce", "GR GRE ELL", "greece|greek|grece"],
  ["AL", "Albanie", "AL ALB", "albania|albanian|albanie|shqip"],
  ["YU", "Ex-Yougoslavie", "EX YU EXYU RS SRB HR CRO BA BIH SI SLO MK MKD", "ex yu|exyu|yugoslavia|serbia|croatia|bosnia|balkan"],
  ["BG", "Bulgarie", "BG BUL", "bulgaria|bulgarian|bulgarie"],
  ["HU", "Hongrie", "HU HUN", "hungary|hungarian|hongrie"],
  ["CZ", "Tchéquie et Slovaquie", "CZ CZE SK SVK", "czech|tcheque|slovak"],
  ["NORD", "Pays nordiques", "SE SWE SV NO NOR DK DNK DAN FI FIN IS SC SCA", "sweden|swedish|suede|norway|norwegian|norvege|denmark|danish|danemark|finland|finnish|finlande|nordic|scandinavia"],
  ["IR", "Iran", "IR IRN FA PER", "iran|iranian|persian|farsi"],
  ["KU", "Kurde", "KU KUR KRD", "kurd|kurdish|kurdistan|kurde"],
  ["IL", "Israël", "IL ISR HE HEB", "israel|israeli|hebrew"],
  ["KR", "Corée", "KR KOR KO", "korea|korean|coree|coreen|k drama|kdrama"],
  ["JP", "Japon", "JP JPN JA", "japan|japanese|japon|japonais"],
  ["CN", "Chine", "CN CHN ZH HK TW", "china|chinese|chine|chinois|hong kong|taiwan"],
  ["PH", "Philippines", "PH PHL TL", "philippines|filipino|pinoy|tagalog"],
  ["TH", "Thaïlande", "TH THA", "thailand|thai|thailande"],
  ["VN", "Viêt Nam", "VN VNM VI", "vietnam|vietnamese"],
  ["CA", "Canada", "CA CAN QC", "canada|quebec"],
];
const BY_CODE = new Map(KNOWN.flatMap(([id, , codes]) => codes.split(" ").map((c) => [c, id] as const)));
const LABELS = new Map(KNOWN.map(([id, label]) => [id, label]));
const BY_WORD = KNOWN.map(([id, , , words]) => [id, new RegExp(`\\b(?:${words})\\b`)] as const);

export const sourceLabel = (id: string) => (id === OTHER ? "Sans source reconnue" : (LABELS.get(id) ?? id));

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Abréviation en tête : « [FR] … », « |FR| … », « FR - … », « FR: … », « FR | … », « 4K-FR - … ». */
function codeOf(name: string): string | undefined {
  const flag = name.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u)?.[0];
  if (flag) {
    const code = [...flag].map((c) => String.fromCharCode(c.codePointAt(0)! - 0x1f1e6 + 65)).join("");
    if (BY_CODE.has(code)) return BY_CODE.get(code);
  }
  const head = name.match(/^\W*(?:[[|(]([^\]|)]{1,20})[\]|)]|([A-Z0-9][A-Z0-9 +/-]{1,11}?)\s*(?:[:|┃•»►]|\s[-–]\s))/u);
  for (const w of (head?.[1] ?? head?.[2] ?? "").toUpperCase().match(/[A-Z]{2,5}/g) ?? []) if (BY_CODE.has(w)) return BY_CODE.get(w);
}

export function sourceOfName(name: string): string | undefined {
  const p = plain(name);
  // « [FR] Bollywood » : ce sont des films indiens, même doublés.
  if (BY_WORD[0][1].test(p)) return "IN";
  return codeOf(name) ?? BY_WORD.find(([, re]) => re.test(p))?.[0];
}

const cache = new WeakMap<Catalog, Map<string, string>>();

/** Source de chaque catégorie du catalogue. */
export function categorySources(catalog: Catalog): Map<string, string> {
  const known = cache.get(catalog);
  if (known) return known;
  const out = new Map<string, string>();
  const open = new Map<string, { seen: number; votes: Map<string, number> }>();
  for (const c of catalog.categories) {
    const s = sourceOfName(c.name);
    out.set(c.id, s ?? OTHER);
    if (!s) open.set(c.id, { seen: 0, votes: new Map() });
  }
  // Nom muet (« Action », « Netflix ») : l'étiquette que porte la majorité de ses titres.
  if (open.size)
    for (const i of catalog.items) {
      const o = open.get(i.categoryId);
      if (!o || o.seen >= 60) continue;
      o.seen++;
      const s = codeOf(i.name);
      if (s) o.votes.set(s, (o.votes.get(s) ?? 0) + 1);
    }
  for (const [id, { seen, votes }] of open) {
    const [best] = [...votes].sort((a, b) => b[1] - a[1]);
    if (best && best[1] > seen / 2) out.set(id, best[0]);
  }
  cache.set(catalog, out);
  return out;
}

/** Toutes les catégories à masquer : celles décochées une à une, et celles des sources masquées. */
export function hiddenCategories(catalog: Catalog, hidden: string[]): string[] {
  if (!hidden.some((h) => h.startsWith("src:"))) return hidden;
  const set = new Set(hidden);
  const src = categorySources(catalog);
  return catalog.categories.filter((c) => set.has(c.id) || set.has(sourceKey(c.section, src.get(c.id)!))).map((c) => c.id);
}

/** Coche ou décoche une source entière, dans les rubriques données. */
export function setSource(hidden: Set<string>, categories: Category[], src: Map<string, string>, source: string, sections: Section[], visible: boolean): Set<string> {
  const n = new Set(hidden);
  for (const s of sections) visible ? n.delete(sourceKey(s, source)) : n.add(sourceKey(s, source));
  for (const c of categories) if (sections.includes(c.section) && src.get(c.id) === source) n.delete(c.id);
  return n;
}

/** Coche ou décoche une catégorie. Dans une source masquée, elle seule réapparaît. */
export function toggleCategory(hidden: Set<string>, categories: Category[], src: Map<string, string>, c: Category): Set<string> {
  const n = new Set(hidden);
  if (n.delete(sourceKey(c.section, src.get(c.id)!))) {
    for (const x of categories) if (x.section === c.section && src.get(x.id) === src.get(c.id)) n.add(x.id);
    n.delete(c.id);
  } else if (!n.delete(c.id)) n.add(c.id);
  return n;
}
