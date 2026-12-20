// ISO 639-2 (B and T) codes commonly found in MKV/MP4 files, mapped to ISO 639-1.
const TO_2: Record<string, string> = {
  fre: "fr", fra: "fr", eng: "en", spa: "es", ger: "de", deu: "de", ita: "it", por: "pt",
  ara: "ar", tur: "tr", jpn: "ja", kor: "ko", chi: "zh", zho: "zh", rus: "ru", dut: "nl",
  nld: "nl", pol: "pl", swe: "sv", nor: "no", nob: "nb", dan: "da", fin: "fi", gre: "el",
  ell: "el", heb: "he", hin: "hi", hun: "hu", cze: "cs", ces: "cs", rum: "ro", ron: "ro",
  ukr: "uk", vie: "vi", tha: "th", ind: "id", may: "ms", msa: "ms", per: "fa", fas: "fa",
  bul: "bg", hrv: "hr", srp: "sr", slo: "sk", slk: "sk", slv: "sl", cat: "ca", baq: "eu",
  eus: "eu", glg: "gl", lit: "lt", lav: "lv", est: "et", ice: "is", isl: "is",
};

/** Normalize any language tag to a comparable 2-letter code (or the original lowercase tag). */
export function normLang(code?: string | null): string | null {
  if (!code) return null;
  const c = code.toLowerCase().split(/[-_]/)[0];
  if (c === "und" || c === "unk" || c === "mul" || c === "zxx") return null;
  return TO_2[c] ?? c;
}

let dn: Intl.DisplayNames | null = null;
try {
  dn = new Intl.DisplayNames(["fr"], { type: "language" });
} catch {
  dn = null;
}

/** Human French label for a track, e.g. "Français", "Anglais (SDH)". */
export function langLabel(code?: string | null, label?: string | null): string {
  const n = normLang(code);
  let name = "";
  if (n) {
    try {
      name = dn?.of(n) ?? n;
    } catch {
      name = n;
    }
    name = name.charAt(0).toUpperCase() + name.slice(1);
  }
  const extra = label && label.trim() && label.trim().toLowerCase() !== name.toLowerCase() ? label.trim() : "";
  if (name && extra) return `${name} (${extra})`;
  return name || extra || "Inconnu";
}
