import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { authLink, supabase, supabaseConfigured } from "./lib/supabase";
import { listPlaylists } from "./lib/store";
import type { Playlist } from "./lib/types";
import Login from "./pages/Login";
import Playlists from "./pages/Playlists";
import Browse from "./pages/Browse";
import Account, { SetPassword } from "./pages/Account";

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem("mz.active"));
  const [view, setView] = useState<"browse" | "playlists" | "account">("browse");
  const [settingPassword, setSettingPassword] = useState(authLink.type !== null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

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

  if (location.protocol === "https:" && location.hostname !== "localhost")
    return (
      <div className="center-msg">
        <h1 className="logo">marazul<span>iptv</span></h1>
        <p>
          Le site est ouvert en HTTPS : le navigateur bloquera les flux HTTP de ton fournisseur.
          <br />
          Ouvre plutôt <a href={`http://${location.host}${location.pathname}`}>la version HTTP</a>.
        </p>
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
        <button className="ghost" onClick={() => setView(view === "browse" ? "playlists" : "browse")}>
          {view === "browse" ? "Mes playlists" : "Retour"}
        </button>
        {view !== "account" && (
          <button className="ghost" onClick={() => setView("account")}>
            Mon compte
          </button>
        )}
      </header>
      {view === "account" ? (
        <Account email={session.user.email} />
      ) : view === "playlists" || !active ? (
        <Playlists
          playlists={playlists}
          onChanged={refresh}
          onOpen={(id) => {
            setActiveId(id);
            setView("browse");
          }}
        />
      ) : (
        <Browse key={active.id} playlist={active} />
      )}
    </div>
  );
}
