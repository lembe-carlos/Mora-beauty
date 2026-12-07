'use strict';
// Couche base de données de Mora Beauty.
// Même interface asynchrone pour deux moteurs :
//  - PostgreSQL (Supabase) en production, via le pilote « pg » (variable DATABASE_URL) ;
//  - SQLite intégré à Node, pour le développement local et les tests.
// Le SQL de l'application utilise des « ? » ; l'adaptateur PostgreSQL les convertit en $1, $2...
const path = require('node:path');
const fs = require('node:fs');

const TABLES = (d) => `
CREATE TABLE IF NOT EXISTS users (
  id ${d.id},
  nom TEXT NOT NULL,
  email TEXT UNIQUE,
  tel TEXT,
  pass_hash TEXT,
  role TEXT NOT NULL DEFAULT 'client' CHECK (role IN ('client','admin')),
  consent_at TEXT,
  created_at TEXT NOT NULL DEFAULT ${d.now}
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id ${d.id},
  nom TEXT NOT NULL UNIQUE,
  ordre INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS services (
  id ${d.id},
  category_id INTEGER NOT NULL REFERENCES categories(id),
  nom TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  duree_min INTEGER NOT NULL CHECK (duree_min BETWEEN 5 AND 600),
  prix_fcfa BIGINT NOT NULL CHECK (prix_fcfa >= 0),
  lieu TEXT NOT NULL DEFAULT 'les_deux' CHECK (lieu IN ('salon','domicile','les_deux')),
  actif INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS appointments (
  id ${d.id},
  user_id INTEGER NOT NULL REFERENCES users(id),
  service_id INTEGER NOT NULL REFERENCES services(id),
  date TEXT NOT NULL,
  heure TEXT NOT NULL,
  debut_min INTEGER NOT NULL,
  fin_min INTEGER NOT NULL,
  duree_min INTEGER NOT NULL,
  prix_fcfa BIGINT NOT NULL,
  lieu TEXT NOT NULL CHECK (lieu IN ('salon','domicile')),
  ville TEXT NOT NULL,
  adresse TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  statut TEXT NOT NULL DEFAULT 'en_attente'
    CHECK (statut IN ('en_attente','confirme','termine','annule','absent')),
  created_at TEXT NOT NULL DEFAULT ${d.now}
);
CREATE INDEX IF NOT EXISTS idx_appt_date ON appointments(date);
CREATE INDEX IF NOT EXISTS idx_appt_user ON appointments(user_id);
CREATE TABLE IF NOT EXISTS client_files (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  allergies TEXT NOT NULL DEFAULT '',
  tests_cutanes TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  consent_fiche_at TEXT
);
CREATE TABLE IF NOT EXISTS payments (
  id ${d.id},
  appointment_id INTEGER NOT NULL REFERENCES appointments(id),
  montant BIGINT NOT NULL CHECK (montant >= 0),
  pourboire BIGINT NOT NULL DEFAULT 0 CHECK (pourboire >= 0),
  mode TEXT NOT NULL CHECK (mode IN ('especes','mtn_momo','orange_money')),
  jour TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT ${d.now}
);
CREATE INDEX IF NOT EXISTS idx_pay_jour ON payments(jour);
CREATE TABLE IF NOT EXISTS products (
  id ${d.id},
  nom TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  prix_fcfa BIGINT NOT NULL CHECK (prix_fcfa >= 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  image TEXT NOT NULL DEFAULT '',
  actif INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS orders (
  id ${d.id},
  user_id INTEGER NOT NULL REFERENCES users(id),
  statut TEXT NOT NULL DEFAULT 'en_attente_paiement'
    CHECK (statut IN ('en_attente_paiement','payee','expediee','livree','annulee')),
  sous_total BIGINT NOT NULL,
  frais_livraison BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL,
  mode_paiement TEXT NOT NULL CHECK (mode_paiement IN ('mtn_momo','orange_money','especes_livraison')),
  reference_paiement TEXT NOT NULL DEFAULT '',
  tel TEXT NOT NULL,
  ville TEXT NOT NULL,
  adresse TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT ${d.now}
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE TABLE IF NOT EXISTS order_items (
  id ${d.id},
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  nom TEXT NOT NULL,
  prix_fcfa BIGINT NOT NULL,
  qte INTEGER NOT NULL CHECK (qte > 0)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;
const TABLE_NAMES = ['users', 'sessions', 'categories', 'services', 'appointments', 'client_files', 'payments', 'products', 'orders', 'order_items', 'settings'];

const SCHEMA_SQLITE = TABLES({ id: 'INTEGER PRIMARY KEY AUTOINCREMENT', now: "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))" });
// Sur Supabase, les tables du schéma « public » sont lisibles avec la clé publique (anon) :
// on active la sécurité par ligne SANS aucune règle, donc seul le serveur (rôle postgres) peut y accéder.
const SCHEMA_PG = TABLES({ id: 'SERIAL PRIMARY KEY', now: `(to_char(now() at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))` })
  + TABLE_NAMES.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join('\n');

// Les quatre familles demandées. Aucun service ni prix fictif : la gérante les ajoute.
const CATEGORIES = ['Soins de peau', 'Soins de cheveux', 'Massage', 'Manucure et pédicure'];
const DEFAULT_SETTINGS = {
  nom_salon: 'Mora Beauty',
  adresse_salon: '',
  whatsapp: '',
  numero_mtn: '',
  numero_orange: '',
  frais_livraison: '0',
  pas_min: '30',
  horaires: JSON.stringify({ 0: null, 1: ['09:00', '18:00'], 2: ['09:00', '18:00'], 3: ['09:00', '18:00'], 4: ['09:00', '18:00'], 5: ['09:00', '18:00'], 6: ['09:00', '18:00'] }),
};

// Interface commune, construite au-dessus de 3 primitives du moteur : query(sql, params) -> {rows, changes}.
function façade(moteur) {
  const api = {
    dialecte: moteur.dialecte,
    async get(sql, params = []) { return (await moteur.query(sql, params)).rows[0]; },
    async all(sql, params = []) { return (await moteur.query(sql, params)).rows; },
    async run(sql, params = []) { return { changes: (await moteur.query(sql, params)).changes }; },
    async insert(sql, params = []) { return (await moteur.query(sql + ' RETURNING id', params)).rows[0].id; },
    async tx(fn) { return moteur.tx(async (m) => fn(façade(m))); },
    async lock(cle) { if (moteur.lock) await moteur.lock(cle); }, // verrou valable jusqu'à la fin de la transaction
    async getSetting(key) { const r = await api.get('SELECT value FROM settings WHERE key = ?', [key]); return r ? r.value : null; },
    async setSetting(key, value) {
      await api.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, String(value)]);
    },
    close: () => moteur.close && moteur.close(),
  };
  return api;
}

async function amorcer(db) {
  const n = (await db.get('SELECT COUNT(*) AS n FROM categories')).n;
  if (Number(n) === 0) {
    for (let i = 0; i < CATEGORIES.length; i++) await db.run('INSERT INTO categories (nom, ordre) VALUES (?, ?) ON CONFLICT (nom) DO NOTHING', [CATEGORIES[i], i + 1]);
  }
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING', [k, v]);
}

// ---------- SQLite (développement, tests) ----------
function moteurSqlite(file) {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const sq = new DatabaseSync(file);
  sq.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  sq.exec(SCHEMA_SQLITE);
  let queue = Promise.resolve();
  const exclusif = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };
  const direct = {
    dialecte: 'sqlite',
    async query(sql, params) {
      const st = sq.prepare(sql);
      if (/^\s*(SELECT|WITH)/i.test(sql) || /\bRETURNING\b/i.test(sql)) return { rows: st.all(...params), changes: 0 };
      return { rows: [], changes: Number(st.run(...params).changes) };
    },
  };
  return {
    dialecte: 'sqlite',
    query: (sql, params) => exclusif(() => direct.query(sql, params)),
    tx: (fn) => exclusif(async () => {
      sq.exec('BEGIN IMMEDIATE');
      try { const r = await fn(direct); sq.exec('COMMIT'); return r; } catch (e) { sq.exec('ROLLBACK'); throw e; }
    }),
    close: () => sq.close(),
  };
}

// ---------- PostgreSQL / Supabase ----------
const versPg = (sql) => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
function moteurPg(url, { ssl } = {}) {
  const pg = require('pg'); // installé par « npm install » au déploiement
  pg.types.setTypeParser(20, Number); // bigint (COUNT, SUM, colonnes BIGINT) -> nombre
  pg.types.setTypeParser(1700, Number);
  const pool = new pg.Pool({ connectionString: url, max: 5, ssl: ssl === false ? false : { rejectUnauthorized: false } });
  const sur = (c) => ({
    dialecte: 'pg',
    async query(sql, params) { const r = await c.query(versPg(sql), params); return { rows: r.rows, changes: r.rowCount || 0 }; },
    async lock(cle) { await c.query('SELECT pg_advisory_xact_lock($1)', [cle]); },
  });
  return {
    dialecte: 'pg',
    ...sur(pool),
    async init() { await pool.query(SCHEMA_PG); },
    async tx(fn) {
      const c = await pool.connect();
      try { await c.query('BEGIN'); const r = await fn(sur(c)); await c.query('COMMIT'); return r; }
      catch (e) { try { await c.query('ROLLBACK'); } catch { /* connexion perdue */ } throw e; }
      finally { c.release(); }
    },
    close: () => pool.end(),
  };
}

// cible : « postgres://… » (Supabase) ou chemin d'un fichier SQLite. Un moteur déjà prêt peut aussi être fourni (tests).
async function open(cible) {
  const moteur = typeof cible === 'object' ? cible
    : /^postgres(ql)?:\/\//.test(cible) ? moteurPg(cible, { ssl: process.env.PGSSL === 'disable' ? false : undefined })
      : moteurSqlite(cible);
  if (moteur.init) await moteur.init();
  const db = façade(moteur);
  await amorcer(db);
  return db;
}

module.exports = { open, façade, versPg, SCHEMA_PG, SCHEMA_SQLITE, TABLE_NAMES };
