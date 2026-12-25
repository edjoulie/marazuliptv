/**
 * Demandes de compte, support et boîte à idées.
 * - request : ouvert à tous (page de connexion). La réponse est toujours la même : on ne révèle pas qui a un compte.
 * - approve / refuse : réservé aux utilisateurs listés dans app_admins. « approve » envoie l'invitation Supabase.
 * - message : question ou idée. Ouvert à tous aussi (on peut avoir besoin d'aide pour se connecter) ; avec une session, l'adresse est celle du compte.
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
const MAX_MESSAGES = { account: 10, visitors: 10 }; // par heure : par compte, et pour tous les visiteurs non connectés
const EMAIL = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[a-z0-9-]{2,}$/;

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
async function count(filter: string, table = "account_requests"): Promise<number> {
  const r = await db(`${table}?select=id&${filter}`, { method: "HEAD", headers: { Prefer: "count=exact" } });
  return Number(r.headers.get("content-range")?.split("/")[1] ?? 0);
}
interface Row {
  id: string;
  email: string;
  status: "pending" | "approved" | "refused";
}

/** Email aux administrateurs. Vrai s'il est parti ; un échec est journalisé. */
async function mailAdmins(subject: string, text: string, replyTo?: string): Promise<boolean> {
  if (!SMTP_PASS) return false;
  try {
    const admins = (await (await db("app_admins?select=user_id")).json()) as { user_id: string }[];
    const to: string[] = [];
    for (const a of admins) {
      const r = await fetch(`${URL_}/auth/v1/admin/users/${a.user_id}`, { headers: service });
      if (r.ok) to.push((await r.json()).email);
    }
    if (!to.length) return false;
    // @ts-ignore module fourni par Deno
    const { default: nodemailer } = await import("npm:nodemailer@11.1.0");
    const port = Number(Deno.env.get("SMTP_PORT") ?? 465);
    const mail = nodemailer.createTransport({ host: Deno.env.get("SMTP_HOST") ?? "smtp.ionos.fr", port, secure: true, auth: { user: SMTP_USER, pass: SMTP_PASS } });
    await mail.sendMail({
      from: { name: "Marazuliptv", address: SMTP_USER },
      to,
      ...(replyTo ? { replyTo } : {}),
      subject,
      text,
    });
    console.log("email envoyé");
    return true;
  } catch (e) {
    console.error("email non envoyé :", e instanceof Error ? e.message : e);
    return false;
  }
}
const notify = (email: string, name: string | null) =>
  mailAdmins(`Demande de compte : ${email}`, `Nouvelle demande de compte sur MarazulIPTV.\n\nEmail : ${email}\nNom : ${name ?? "non précisé"}\n\nPour accepter ou refuser, ouvre ${SITE} puis « Mon compte ».\n`);
const inBackground = (p: Promise<unknown>) => typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil(p);

async function request(b: Record<string, unknown>): Promise<Response> {
  const email = String(b.email ?? "").trim().toLowerCase();
  const name = String(b.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || null;
  if (email.length > 254 || !EMAIL.test(email)) return json(400, { error: "Adresse email invalide" });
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
async function currentUser(req: Request): Promise<{ id: string; email: string } | null> {
  const u = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: ANON, Authorization: req.headers.get("Authorization") ?? "" } });
  if (u.status >= 500) throw new Error(`auth ${u.status}`);
  if (!u.ok) return null;
  const { id, email } = await u.json();
  return /^[0-9a-f-]{36}$/.test(String(id)) ? { id, email: String(email ?? "") } : null;
}
async function isAdmin(req: Request): Promise<boolean | null> {
  const user = await currentUser(req);
  if (!user) return null;
  const { id } = user;
  return ((await (await db(`app_admins?select=user_id&user_id=eq.${id}`)).json()) as unknown[]).length === 1;
}

/** Support ou boîte à idées : gardé en base, puis envoyé par email. « Répondre » écrit directement à la personne. */
async function message(req: Request, b: Record<string, unknown>): Promise<Response> {
  const text = String(b.text ?? "").trim();
  if (!text || text.length > 3000) return json(400, { error: text ? "Message trop long (3 000 caractères au plus)" : "Écris ton message" });
  if (b.website) return json(200, { ok: true }); // champ piège, invisible pour un humain
  const kind = b.kind === "idea" ? "idea" : "support";
  const user = await currentUser(req);
  const email = user?.email || String(b.email ?? "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) return json(400, { error: "Adresse email invalide" });
  const device = String(b.device ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || null;

  const hourAgo = encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString());
  const recent = await count(`created_at=gte.${hourAgo}&user_id=${user ? `eq.${user.id}` : "is.null"}`, "messages");
  if (recent >= (user ? MAX_MESSAGES.account : MAX_MESSAGES.visitors)) return json(429, { error: "Trop de messages en ce moment. Réessaie dans une heure." });
  const id = crypto.randomUUID();
  await db("messages", { method: "POST", body: JSON.stringify({ id, user_id: user?.id ?? null, kind, email, body: text, device }) });

  const what = kind === "idea" ? "Idée" : "Support";
  const from = user ? email : `${email} (non connecté, adresse non vérifiée)`;
  const sent = await mailAdmins(`${what} MarazulIPTV : ${email}`, `${text}\n\n---\nDe : ${from}\nAppareil : ${device ?? "inconnu"}\n\nPour lui répondre, réponds simplement à cet email.\n`, email);
  if (!sent) return json(502, { error: "Ton message n'a pas pu être envoyé. Réessaie dans quelques minutes." });
  await db(`messages?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ mailed: true }) });
  return json(200, { ok: true });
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
    if (text.length > 8000) return json(413, { error: "Demande trop longue" });
    const b = JSON.parse(text || "{}");
    if (b.action === "request") return await request(b);
    if (b.action === "message") return await message(req, b);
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
