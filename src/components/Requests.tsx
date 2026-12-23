import { useState } from "react";
import { decideRequest, type AccountRequest } from "../lib/accounts";

/** Demandes de compte en attente (administrateur). */
export default function Requests({ requests, onChanged }: { requests: AccountRequest[]; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const decide = async (r: AccountRequest, approve: boolean) => {
    if (!approve && !window.confirm(`Refuser la demande de ${r.email} ? Cette adresse ne pourra plus faire de demande.`)) return;
    setBusy(r.id);
    setMsg(null);
    try {
      const { note } = await decideRequest(r.id, approve);
      setMsg({ ok: true, text: note ?? (approve ? `Invitation envoyée à ${r.email}.` : `Demande de ${r.email} refusée.`) });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    await onChanged().catch(() => undefined);
    setBusy(null);
  };

  return (
    <section className="pl-form">
      <h3>Demandes de compte</h3>
      {msg && <p className={msg.ok ? "ok" : "error"}>{msg.text}</p>}
      {!requests.length && <p className="hint">Aucune demande en attente.</p>}
      {requests.map((r) => (
        <div key={r.id} className="request">
          <div>
            <strong>{r.email}</strong>
            <small>
              {r.name && `${r.name} · `}
              {new Date(r.created_at).toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
            </small>
          </div>
          <div className="row-actions">
            <button className="primary" disabled={busy !== null} onClick={() => decide(r, true)}>{busy === r.id ? "Envoi…" : "Accepter"}</button>
            <button className="ghost" disabled={busy !== null} onClick={() => decide(r, false)}>Refuser</button>
          </div>
        </div>
      ))}
    </section>
  );
}
