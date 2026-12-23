/**
 * Demandes de compte.
 * - request : ouvert à tous (page de connexion). La réponse est toujours la même : on ne révèle pas qui a un compte.
 * - approve / refuse : réservé aux utilisateurs listés dans app_admins. « approve » envoie l'invitation Supabase.
 * Chaque demande prévient les administrateurs par email si le secret SMTP_PASS existe (mot de passe de la boîte SMTP_USER).
 * À déployer sans vérification JWT de la passerelle : les droits sont contrôlés ici.
 */
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SMTP_USER = Deno.env.get("SMTP_USER") ?? "ejoulie@lhib.io";
const SMTP_PASS = Deno.env.get("SMTP_PASS");
const SITE = "https://tv.lhib.io";
const MAX_PER_HOUR = 15;
const MAX_PENDING = 100;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const service = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" };
async function db(path: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...service, ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`base ${r.status}`);
  return r;
}
async function count(filter: string): Promise<number> {
  const r = await db(`account_requests?select=id&${filter}`, { method: "HEAD", headers: { Prefer: "count=exact" } });
  return Number(r.headers.get("content-range")?.split("/")[1] ?? 0);
}
interface Row {
  id: string;
  email: string;
  status: "pending" | "approved" | "refused";
}

/** Email aux administrateurs. Un échec est journalisé mais ne bloque jamais la demande. */
async function notify(email: string, name: string | null): Promise<void> {
  if (!SMTP_PASS) return;
  try {
    const admins = (await (await db("app_admins?select=user_id")).json()) as { user_id: string }[];
    const to: string[] = [];
    for (const a of admins) {
      const r = await fetch(`${URL_}/auth/v1/admin/users/${a.user_id}`, { headers: service });
      if (r.ok) to.push((await r.json()).email);
    }
    if (!to.length) return;
    // @ts-ignore module fourni par Deno
    const { default: nodemailer } = await import("npm:nodemailer@11.1.0");
    const port = Number(Deno.env.get("SMTP_PORT") ?? 465);
    const mail = nodemailer.createTransport({ host: Deno.env.get("SMTP_HOST") ?? "smtp.ionos.fr", port, secure: true, auth: { user: SMTP_USER, pass: SMTP_PASS } });
    await mail.sendMail({
      from: { name: "Marazuliptv", address: SMTP_USER },
      to,
      subject: `Demande de compte : ${email}`,
      text: `Nouvelle demande de compte sur MarazulIPTV.\n\nEmail : ${email}\nNom : ${name ?? "non précisé"}\n\nPour accepter ou refuser, ouvre ${SITE} puis « Mon compte ».\n`,
    });
    console.log("alerte envoyée");
  } catch (e) {
    console.error("alerte non envoyée :", e instanceof Error ? e.message : e);
  }
}
const inBackground = (p: Promise<unknown>) => typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil(p);

async function request(b: Record<string, unknown>): Promise<Response> {
  const email = String(b.email ?? "").trim().toLowerCase();
  const name = String(b.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || null;
  if (email.length > 254 || !/^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[a-z0-9-]{2,}$/.test(email)) return json(400, { error: "Adresse email invalide" });
  if (b.website) return json(200, { ok: true }); // champ piège, invisible pour un humain

  const [known] = (await (await db(`account_requests?select=id,email,status&email=eq.${encodeURIComponent(email)}`)).json()) as Row[];
  if (known) {
    // Invitation perdue ou expirée : la demande revient dans la liste. Un refus reste un refus.
    if (known.status === "approved") {
      await db(`account_requests?id=eq.${known.id}`, { method: "PATCH", body: JSON.stringify({ status: "pending", created_at: new Date().toISOString(), decided_at: null }) });
      inBackground(notify(email, name));
    }
    return json(200, { ok: true });
  }
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const [recent, pending] = await Promise.all([count(`created_at=gte.${encodeURIComponent(hourAgo)}`), count("status=eq.pending")]);
  if (recent >= MAX_PER_HOUR || pending >= MAX_PENDING) return json(429, { error: "Trop de demandes en ce moment. Réessaie plus tard." });
  await db("account_requests?on_conflict=email", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ email, name }) });
  inBackground(notify(email, name));
  return json(200, { ok: true });
}

/** null : session absente, expirée ou fermée. */
async function isAdmin(req: Request): Promise<boolean | null> {
  const u = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: ANON, Authorization: req.headers.get("Authorization") ?? "" } });
  if (u.status >= 500) throw new Error(`auth ${u.status}`);
  if (!u.ok) return null;
  const { id } = await u.json();
  if (!/^[0-9a-f-]{36}$/.test(String(id))) return false;
  return ((await (await db(`app_admins?select=user_id&user_id=eq.${id}`)).json()) as unknown[]).length === 1;
}

async function decide(id: string, approve: boolean): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return json(400, { error: "Demande inconnue" });
  const [row] = (await (await db(`account_requests?select=id,email,status&id=eq.${id}`)).json()) as Row[];
  if (!row) return json(404, { error: "Demande inconnue" });
  if (row.status !== "pending") return json(409, { error: "Demande déjà traitée" });
  let note: string | undefined;
  if (approve) {
    const r = await fetch(`${URL_}/auth/v1/invite`, { method: "POST", headers: service, body: JSON.stringify({ email: row.email }) });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      const code = String(e.error_code ?? e.code ?? "");
      if (code === "email_exists") note = "Cette personne a déjà un compte actif : aucune invitation envoyée. Elle peut utiliser « Mot de passe oublié ? ».";
      else if (code === "over_email_send_rate_limit") return json(429, { error: "Trop d'emails envoyés. Réessaie dans une heure." });
      else return json(502, { error: `Invitation non envoyée (${code || r.status}). La demande reste en attente.` });
    }
  }
  await db(`account_requests?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: approve ? "approved" : "refused", decided_at: new Date().toISOString() }) });
  return json(200, { ok: true, note });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const text = await req.text();
    if (text.length > 2000) return json(413, { error: "Demande trop longue" });
    const b = JSON.parse(text || "{}");
    if (b.action === "request") return await request(b);
    if (b.action !== "approve" && b.action !== "refuse") return json(400, { error: "Action inconnue" });
    const admin = await isAdmin(req);
    if (admin === null) return json(401, { error: "Ta session a expiré. Déconnecte-toi puis reconnecte-toi." });
    if (!admin) return json(403, { error: "Réservé à l'administrateur" });
    return await decide(String(b.id ?? ""), b.action === "approve");
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    return json(500, { error: "Erreur du serveur. Réessaie plus tard." });
  }
});
