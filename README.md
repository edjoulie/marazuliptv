# marazuliptv

Lecteur IPTV web type Netflix, multi-utilisateurs : chacun se connecte avec email + mot de passe et gère ses propres playlists (Xtream Codes ou lien M3U). Le point fort : un vrai menu **Audio & sous-titres** qui lit les pistes intégrées aux fichiers MKV/MP4 et mémorise tes langues préférées.

- Front : Vite + React + TypeScript, site 100 % statique (GitHub Pages)
- Comptes et playlists : Supabase (Auth + Postgres avec Row Level Security)
- Lecteur : [movi-player](https://www.npmjs.com/package/movi-player) (FFmpeg compilé en WebAssembly), avec repli sur le lecteur natif du navigateur

## Passer en HTTPS
Le site fonctionne en `http://` comme en `https://` avec le même code. En HTTPS, le navigateur bloque tout ce qui est en HTTP : catalogue, fiches, guide TV et affiches passent alors par le relais, lui-même en HTTPS (Caddy, certificat Let's Encrypt automatique). Si le relais est éteint, le catalogue ne s'affiche plus.

À faire dans cet ordre :
1. Box : rediriger le port externe **443 (TCP)** vers le port **8443** de la machine du relais.
2. Mettre le relais à jour (`relay/update.sh`), puis vérifier que `https://relay.lhib.io/health` répond.
3. DNS : supprimer l'enregistrement **CAA** de `tv` s'il interdit les certificats (`0 issue ";"`).
4. GitHub → Settings → Pages : attendre le certificat, tester `https://tv.lhib.io`, puis cocher **Enforce HTTPS**. (Si le certificat n'arrive pas : retirer puis remettre le domaine.)
5. Supabase → Authentication → URL Configuration → Site URL : `https://tv.lhib.io`.

Retour arrière : décocher « Enforce HTTPS ».

## Limites tant que le site reste en HTTP

Les serveurs Xtream envoient en `http://`. Une page en `https://` n'a pas le droit de les lire directement (contenu mixte). Sans relais en HTTPS, le site doit donc rester **en HTTP**.

Conséquences :
1. **Sécurité** : le login part en HTTPS vers Supabase, mais la page elle-même peut être modifiée sur un réseau piégé (Wi-Fi public). Utilise un mot de passe unique pour ce site.
2. **Décodage** : hors HTTPS, le navigateur désactive WebCodecs. Le lecteur décode alors en logiciel (WebAssembly). C'est testé et fonctionnel, mais plus gourmand en CPU (OK en 1080p H.264, à vérifier en 4K/HEVC).
3. **Chrome 154+** essaie d'abord le HTTPS et affiche un avertissement avant un site HTTP. Clique « Continuer vers le site » la première fois ; Chrome ne redemande plus pour un site visité régulièrement.

## Prérequis côté fournisseur IPTV : CORS

Le catalogue et la lecture avancée passent par JavaScript : le serveur doit renvoyer `Access-Control-Allow-Origin`. Test depuis un terminal :

```bash
curl -sI -H "Origin: http://test.com" "http://SERVEUR:PORT/player_api.php?username=USER&password=PASS" | grep -i -E "access-control|HTTP/"
```

Sans cet en-tête, aucun lecteur web sans serveur ne peut charger le catalogue.

## Mise en place (une seule fois)

### 1. Supabase
1. Crée un projet sur supabase.com (offre gratuite suffisante).
2. SQL Editor → colle et exécute `supabase/schema.sql`.
3. Authentication → Providers → Email : **désactive « Allow new users to sign up »** (site privé).
4. Authentication → Emails : SMTP personnalisé, puis coller `supabase/templates/invite.html` (Invite user) et `recovery.html` (Reset password).
5. Authentication → Users → **Invite user** pour chaque personne (elle choisit son mot de passe).
6. Acteurs et recommandations : déployer `supabase/functions/tmdb` (sans vérification JWT) et créer le secret `TMDB_KEY`.
7. Demandes de compte : déployer `supabase/functions/accounts` (sans vérification JWT) et ajouter l'administrateur dans `app_admins` (dernière ligne de `schema.sql`). Il accepte ou refuse depuis « Mon compte ». Pour être prévenu par email : secret `SMTP_PASS` (mot de passe de la boîte d'envoi, `SMTP_USER` si ce n'est pas celle par défaut).
8. Authentication → URL Configuration → Site URL : `http://tv.lhib.io`.
9. Project Settings → API : note l'URL du projet et la clé `anon`.

### 2. GitHub
1. Crée le repo `marazuliptv` et pousse ce code sur `main`.
2. La config Supabase est dans `.env.production` (clé publishable, publique par conception).
3. Settings → Pages → Source : **GitHub Actions**.
4. Modifie `public/CNAME` avec ton sous-domaine (`tv.lhib.io`).
5. Settings → Pages → Custom domain : saisis le même sous-domaine, et laisse **« Enforce HTTPS » décoché**.

### 3. DNS chez IONOS
- Enregistrements **A** : `tv` → `185.199.108.153` et `185.199.109.153` (IP GitHub Pages). Pas de CNAME : il est incompatible avec le CAA sur le même nom.
- Optionnel mais recommandé : un enregistrement **CAA** sur `tv` avec la valeur `0 issue ";"`. Il empêche l'émission d'un certificat pour ce sous-domaine, donc le navigateur ne pourra pas basculer en HTTPS (ce qui casserait la lecture). À tester après déploiement.
- Évite les extensions `.dev`, `.app`, `.page` : elles imposent le HTTPS.

Doc GitHub : https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site

## Développement

```bash
cp .env.example .env    # renseigne l'URL et la clé anon Supabase
npm install
npm run dev
npm test
npm run build
```

## Limites connues
- Les sous-titres et pistes doivent être **intégrés** au fichier (MKV/MP4). Les flux live HLS exposent leurs pistes s'ils en déclarent.
- Le mode « compatibilité » (repli natif) s'active si le serveur refuse CORS sur les vidéos : la lecture marche, mais le choix des pistes est limité.
- L'historique « Reprendre » est stocké dans le navigateur ; les préférences de langue sont synchronisées via Supabase.
- Les identifiants Xtream sont stockés dans Supabase, lisibles uniquement par leur propriétaire (RLS).

## Hébergement IONOS (recommandé, plan B)
GitHub Pages délivre automatiquement un certificat HTTPS, et Chrome bascule alors le site en HTTPS, ce qui bloque les flux HTTP. Sur IONOS :
1. `npm run build`, puis copie le contenu de `dist/` (y compris `.htaccess`) dans le dossier du sous-domaine.
2. Ne rattache **aucun certificat SSL** au sous-domaine dans IONOS, et vérifie qu'aucun certificat générique `*.lhib.io` ne le couvre.

## Relais (son Dolby/DTS, pistes et sous-titres)
Le fournisseur n'autorise pas le CORS sur les fichiers vidéo : le navigateur ne peut ni choisir les pistes ni décoder l'AC3/DTS.
Le dossier `relay/` contient un petit service (Node + ffmpeg, Docker) qui :
- lit le flux côté serveur (pas de CORS), copie la vidéo et convertit la piste audio choisie en AAC stéréo ;
- extrait les sous-titres texte en WebVTT ;
- n'accepte que les utilisateurs connectés à marazuliptv, et seulement vers les serveurs de leurs propres playlists.

Installation sur une VM Ubuntu (ex. Oracle Cloud Always Free, ARM) :
```bash
curl -fsSL https://raw.githubusercontent.com/edjoulie/marazuliptv/main/relay/install.sh | bash
```
Puis renseigner `VITE_RELAY_URL=http://relay.lhib.io` dans `.env.production`.
