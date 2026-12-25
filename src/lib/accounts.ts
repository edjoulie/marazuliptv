import { supabase } from "./supabase";

/* Demandes de compte, via la fonction Supabase « accounts ». */

export interface AccountRequest {
  id: string;
  email: string;
  name: string | null;
  created_at: string;
}

async function call(body: Record<string, unknown>): Promise<{ note?: string }> {
  const { data, error } = await supabase.functions.invoke("accounts", { body });
  if (error) {
    const res = (error as { context?: unknown }).context;
    const detail = res instanceof Response ? await res.json().catch(() => null) : null;
    throw new Error(detail?.error ?? "Service injoignable. Réessaie plus tard.");
  }
  return data ?? {};
}

export const requestAccount = (email: string, name: string, website: string) => call({ action: "request", email, name, website });
/** Support ou boîte à idées. Sans session, l'adresse est obligatoire. */
export const sendMessage = (m: { kind: "support" | "idea"; text: string; email: string; website: string }) =>
  call({ action: "message", ...m, device: navigator.userAgent });
export const decideRequest = (id: string, approve: boolean) => call({ action: approve ? "approve" : "refuse", id });

/** null si l'utilisateur n'est pas administrateur. */
export async function pendingRequests(): Promise<AccountRequest[] | null> {
  const admin = await supabase.from("app_admins").select("user_id");
  if (admin.error || !admin.data.length) return null;
  const { data, error } = await supabase.from("account_requests").select("id,email,name,created_at").eq("status", "pending").order("created_at");
  if (error) throw error;
  return data as AccountRequest[];
}
