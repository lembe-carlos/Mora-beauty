# Mora Beauty

Sublimez votre beauté. Site de réservation, boutique en ligne et espace gérante (agenda, clientes, services, produits, commandes, caisse, réglages).

## Variables d'environnement
| Variable | Rôle |
|---|---|
| `DATABASE_URL` | Chaîne de connexion PostgreSQL de Supabase (Session pooler). Sans elle, l'appli utilise un fichier SQLite local (développement). |
| `SUPABASE_URL` | URL du projet, ex. `https://xxxx.supabase.co` (photos des produits). |
| `SUPABASE_SERVICE_KEY` | Clé « service_role » (secrète, serveur uniquement). Sans elle, les photos vont sur le disque local. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Compte gérante créé au premier démarrage. Sans mot de passe, un mot de passe aléatoire est affiché une seule fois. |
| `NODE_ENV=production` | Cookies « Secure ». |
| `NODE_VERSION=22` | Pour Render. |
| `PORT`, `DATA_DIR` | Port et dossier local (SQLite/photos en développement). |

## Déploiement : Supabase + Render
### 1. Supabase
1. Créez un projet sur supabase.com (région proche, par ex. Europe), notez le mot de passe de la base.
2. **Connect > Session pooler** : copiez la chaîne `postgresql://postgres.xxxx:[MOT-DE-PASSE]@...pooler.supabase.com:5432/postgres` (le Session pooler fonctionne en IPv4, ce que Render exige). Remplacez `[MOT-DE-PASSE]`.
3. **Project Settings > API** : copiez l'URL du projet et la clé `service_role`.
Les tables sont créées automatiquement au premier démarrage, avec la sécurité par ligne activée (la clé publique « anon » ne peut rien lire). Le bucket public `produits` est créé automatiquement ; sinon créez-le à la main (Storage > New bucket > public).

### 2. Render
1. Mettez le dossier sur GitHub (dépôt privé ; `.gitignore` fourni).
2. Render > New > Web Service, reliez le dépôt. **Build Command : `npm install`**, **Start Command : `node server.js`**, plan gratuit possible (aucun disque nécessaire).
3. Ajoutez les variables du tableau ci-dessus.
4. Déployez, puis ouvrez le site et connectez-vous avec `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
Sur le plan gratuit, le site se met en veille après inactivité (premier chargement lent) ; les données, elles, restent sur Supabase.

## Développement et tests
    node server.js            # SQLite local, http://localhost:3000
    npm test                  # tests sur SQLite
    MORA_TEST_PG=hote:port:base npm test   # mêmes tests sur un vrai PostgreSQL local (via psql)

## Premiers pas
1. Espace gérante > Réglages : nom, adresse, WhatsApp (237…), numéros MTN MoMo / Orange Money, livraison, horaires.
2. Services et Boutique : ajoutez vos vrais services, produits, prix et photos (aucune donnée fictive n'est créée).
3. Les clientes réservent ou commandent ; vous confirmez, encaissez et suivez dans l'espace gérante.
