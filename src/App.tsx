import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { authLink, supabase, supabaseConfigured } from "./lib/supabase";
import { pendingRequests, type AccountRequest } from "./lib/accounts";
import { listPlaylists } from "./lib/store";
import type { Playlist } from "./lib/types";
import Login from "./pages/Login";
import Playlists from "./pages/Playlists";
import Browse from "./pages/Browse";
import Help from "./pages/Help";
import Account, { SetPassword } from "./pages/Account";

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem("mz.active"));
  const [view, setView] = useState<"browse" | "playlists" | "account" | "help">("browse");
  const [managing, setManaging] = useState(false);
  const [settingPassword, setSettingPassword] = useState(authLink.type !== null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  // Demandes de compte : relues au retour sur l'onglet, pour que la pastille reste juste.
  const [requests, setRequests] = useState<AccountRequest[] | null>(null);
  const loadRequests = async () => setRequests(await pendingRequests());
  useEffect(() => {
    setRequests(null);
    if (!session) return;
    const load = () => document.visibilityState === "visible" && void loadRequests().catch(console.warn);
    load();
    document.addEventListener("visibilitychange", load);
    return () => document.removeEventListener("visibilitychange", load);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id]);

  const refresh = async () => {
    const list = await listPlaylists();
    setPlaylists(list);
    if (!list.find((p) => p.id === activeId)) setActiveId(list[0]?.id ?? null);
    if (list.length === 0) setView("playlists");
  };

  useEffect(() => {
    if (session) refresh().catch(console.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id]);

  useEffect(() => {
    if (activeId) localStorage.setItem("mz.active", activeId);
  }, [activeId]);

  if (!supabaseConfigured)
    return (
      <div className="center-msg">
        <h1 className="logo">marazul<span>iptv</span></h1>
        <p>Configuration manquante : renseigne VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY.</p>
      </div>
    );

  if (session === undefined) return <div className="center-msg">Chargement…</div>;
  if (settingPassword && (session || authLink.token)) return <SetPassword email={session?.user.email} onDone={() => setSettingPassword(false)} />;
  if (!session) return <Login />;

  const active = playlists.find((p) => p.id === activeId) ?? null;

  return (
    <div className="app">
      <header className="topbar">
        <h1
          className="logo"
          onClick={() => {
            setView("browse");
            if (location.hash) location.hash = "";
          }}
        >
          marazul<span>iptv</span>
        </h1>
        {playlists.length > 1 && view === "browse" && (
          <select value={activeId ?? ""} onChange={(e) => setActiveId(e.target.value)} className="pl-select">
            {playlists.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <div className="spacer" />
        <button className="ghost" onClick={() => {
            setManaging(false);
            setView(view === "browse" ? "playlists" : "browse");
          }}>
          {view === "browse" ? "Mes abonnements" : "Retour"}
        </button>
        {view !== "account" && (
          <button className="ghost" onClick={() => setView("account")}>
            Mon compte
            {!!requests?.length && <span className="badge" title="Demandes de compte en attente">{requests.length}</span>}
          </button>
        )}
        {view !== "help" && <button className="ghost" onClick={() => setView("help")}>Aide</button>}
      </header>
      {view === "help" ? (
        <Help email={session.user.email} />
      ) : view === "account" ? (
        <Account email={session.user.email} requests={requests} onRequestsChanged={loadRequests} />
      ) : view === "playlists" || !active ? (
        <Playlists
          playlists={playlists}
          onChanged={refresh}
          onOpen={(id) => {
            setActiveId(id);
            setManaging(false);
            setView("browse");
          }}
          onSources={(id) => {
            setActiveId(id);
            setManaging(true);
            setView("browse");
          }}
        />
      ) : (
        <Browse key={active.id} playlist={active} manage={managing} />
      )}
    </div>
  );
}
