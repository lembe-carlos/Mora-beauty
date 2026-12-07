'use strict';
// Serveur de Mora Beauty : pages statiques + API JSON, sans dépendance externe.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { open } = require('./db');
const { creer: creerStockage } = require('./storage');

const PUBLIC_DIR = path.join(__dirname, 'public');
const VILLES = ['Douala', 'Yaoundé'];
const MODES = ['especes', 'mtn_momo', 'orange_money'];
const STATUTS = ['en_attente', 'confirme', 'termine', 'annule', 'absent'];
const LIEUX = ['salon', 'domicile', 'les_deux'];
const TZ = 'Africa/Douala';
const SESSION_DAYS = 30;
const MAX_BODY = 100 * 1024;
const HORIZON_JOURS = 90;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (m) => new HttpError(400, m);

// ---------- Outils ----------
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [saltHex, keyHex] = stored.split(':');
  const key = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  const ref = Buffer.from(keyHex, 'hex');
  return key.length === ref.length && crypto.timingSafeEqual(key, ref);
}

const fmtLocal = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function nowLocal(d = new Date()) {
  const p = Object.fromEntries(fmtLocal.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const weekday = (s) => new Date(`${s}T12:00:00Z`).getUTCDay();
function addDays(s, n) {
  const d = new Date(`${s}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// Instant du rendez-vous (Douala = UTC+1, sans heure d'été).
const instant = (date, heure) => new Date(`${date}T${heure}:00+01:00`);

function str(v, { min = 0, max = 200, nom = 'champ' } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(`Le champ « ${nom} » est invalide.`);
  const t = v.trim();
  if (t.length < min) throw bad(`Le champ « ${nom} » est obligatoire.`);
  if (t.length > max) throw bad(`Le champ « ${nom} » est trop long (${max} caractères au plus).`);
  return t;
}
function int(v, { min = 0, max = 100000000, nom = 'champ' } = {}) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`Le champ « ${nom} » doit être un entier entre ${min} et ${max}.`);
  return n;
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TEL_RE = /^[+\d][\d\s.-]{5,19}$/;

// ---------- Disponibilités ----------
async function freeSlots(db, date, duree, { ignorerPasse = false } = {}) {
  const horaires = JSON.parse(await db.getSetting('horaires'));
  const h = horaires[String(weekday(date))];
  if (!h) return [];
  const ouv = toMin(h[0]);
  const fer = toMin(h[1]);
  const pas = Number(await db.getSetting('pas_min')) || 30;
  const occupes = await db.all("SELECT debut_min, fin_min FROM appointments WHERE date = ? AND statut NOT IN ('annule','absent')", [date]);
  const now = nowLocal();
  const out = [];
  for (let s = ouv; s + duree <= fer; s += pas) {
    if (!ignorerPasse) {
      if (date < now.date) break;
      if (date === now.date && s < now.min + 60) continue;
    }
    if (occupes.some((o) => s < o.fin_min && s + duree > o.debut_min)) continue;
    out.push(fromMin(s));
  }
  return out;
}

async function creerRendezVous(db, b, { admin = false } = {}) {
  const service = await db.get('SELECT * FROM services WHERE id = ? AND actif = 1', [b.service_id]);
  if (!service) throw bad('Ce service n’existe pas ou n’est plus proposé.');
  if (!validDate(b.date)) throw bad('La date est invalide.');
  const now = nowLocal();
  if (!admin && b.date < now.date) throw bad('Cette date est passée.');
  if (!admin && b.date > addDays(now.date, HORIZON_JOURS)) throw bad(`On ne peut pas réserver plus de ${HORIZON_JOURS} jours à l’avance.`);
  if (typeof b.heure !== 'string' || !/^\d{2}:\d{2}$/.test(b.heure)) throw bad('L’heure est invalide.');
  const lieu = b.lieu;
  if (!['salon', 'domicile'].includes(lieu)) throw bad('Choisissez « au salon » ou « à domicile ».');
  if (service.lieu !== 'les_deux' && service.lieu !== lieu) {
    throw bad(service.lieu === 'salon' ? 'Ce service se fait uniquement au salon.' : 'Ce service se fait uniquement à domicile.');
  }
  if (!VILLES.includes(b.ville)) throw bad('Choisissez Douala ou Yaoundé.');
  const adresse = str(b.adresse, { max: 300, nom: 'adresse', min: lieu === 'domicile' ? 5 : 0 });
  const note = str(b.note, { max: 500, nom: 'note' });
  return db.tx(async (t) => {
    await t.lock(1001); // une seule réservation à la fois : pas de double réservation du même créneau
    const libres = await freeSlots(t, b.date, service.duree_min, { ignorerPasse: admin });
    if (!libres.includes(b.heure)) throw new HttpError(409, 'Ce créneau n’est plus disponible. Choisissez-en un autre.');
    const debut = toMin(b.heure);
    return t.insert(
      `INSERT INTO appointments (user_id, service_id, date, heure, debut_min, fin_min, duree_min, prix_fcfa, lieu, ville, adresse, note, statut)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [b.user_id, service.id, b.date, b.heure, debut, debut + service.duree_min, service.duree_min,
        service.prix_fcfa, lieu, b.ville, adresse, note, admin ? 'confirme' : 'en_attente']);
  });
}

const RDV_SELECT = `
  SELECT a.id, a.date, a.heure, a.duree_min, a.prix_fcfa, a.lieu, a.ville, a.adresse, a.note, a.statut,
         a.user_id, s.nom AS service_nom, u.nom AS client_nom, u.tel AS client_tel,
         COALESCE((SELECT SUM(p.montant + p.pourboire) FROM payments p WHERE p.appointment_id = a.id), 0) AS encaisse
  FROM appointments a
  JOIN services s ON s.id = a.service_id
  JOIN users u ON u.id = a.user_id`;

// ---------- Application ----------
// cible : URL PostgreSQL (Supabase) ou fichier SQLite ; ou « moteur » déjà prêt (tests).
async function createApp({ cible, dbFile, moteur, adminEmail, adminPassword, secureCookies = false, stockage, uploadDir, log = console.log } = {}) {
  const db = await open(moteur || cible || dbFile);
  const photos = stockage || creerStockage({
    dossier: uploadDir || path.join(path.dirname(dbFile || cible || '.'), 'uploads'),
    supabaseUrl: process.env.SUPABASE_URL, cleService: process.env.SUPABASE_SERVICE_KEY, log,
  });
  await photos.preparer();

  // Compte gérante : jamais de mot de passe par défaut connu.
  if (!(await db.get("SELECT 1 AS x FROM users WHERE role = 'admin'"))) {
    const email = (adminEmail || 'gerante@mora-beauty.local').toLowerCase();
    const pw = adminPassword || crypto.randomBytes(9).toString('base64url');
    await db.run('INSERT INTO users (nom, email, pass_hash, role, consent_at) VALUES (?,?,?,?,?)',
      ['Gérante', email, hashPassword(pw), 'admin', new Date().toISOString()]);
    log(`[Mora Beauty] Compte gérante créé : ${email}`);
    if (!adminPassword) log(`[Mora Beauty] Mot de passe généré (affiché une seule fois) : ${pw}`);
  }

  const tentatives = new Map(); // limitation des essais de connexion
  function limiter(cle) {
    const maintenant = Date.now();
    const t = (tentatives.get(cle) || []).filter((x) => maintenant - x < 15 * 60 * 1000);
    tentatives.set(cle, t);
    return t.length >= 10;
  }

  const sessionCookie = (token, maxAge, req) => {
    const secure = secureCookies || req.headers['x-forwarded-proto'] === 'https';
    return `mb_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  };
  async function userFromReq(req) {
    const m = /(?:^|;\s*)mb_session=([a-f0-9]{64})/.exec(req.headers.cookie || '');
    if (!m) return null;
    const row = await db.get('SELECT u.id, u.nom, u.email, u.tel, u.role, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?', [sha256(m[1])]);
    if (!row || Number(row.expires_at) < Date.now()) return null;
    return { id: row.id, nom: row.nom, email: row.email, tel: row.tel, role: row.role };
  }
  async function ouvrirSession(userId, req, res) {
    const token = crypto.randomBytes(32).toString('hex');
    await db.run('DELETE FROM sessions WHERE expires_at < ?', [Date.now()]);
    await db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)', [sha256(token), userId, Date.now() + SESSION_DAYS * 86400000]);
    res.setHeader('Set-Cookie', sessionCookie(token, SESSION_DAYS * 86400, req));
  }

  const routes = [];
  const route = (method, pattern, access, handler) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '(\\d+)')) + '$');
    routes.push({ method, re, keys, access, handler });
  };

  // --- Public ---
  route('GET', '/api/config', null, async () => ({
    nom: await db.getSetting('nom_salon'),
    adresse: await db.getSetting('adresse_salon'),
    whatsapp: await db.getSetting('whatsapp'),
    numero_mtn: await db.getSetting('numero_mtn'),
    numero_orange: await db.getSetting('numero_orange'),
    frais_livraison: Number(await db.getSetting('frais_livraison')),
    horaires: JSON.parse(await db.getSetting('horaires')),
    villes: VILLES,
  }));

  route('GET', '/api/services', null, async () => {
    const cats = await db.all('SELECT id, nom FROM categories ORDER BY ordre, id');
    const svcs = await db.all('SELECT id, category_id, nom, description, duree_min, prix_fcfa, lieu FROM services WHERE actif = 1 ORDER BY nom');
    return { categories: cats.map((c) => ({ ...c, services: svcs.filter((s) => s.category_id === c.id) })) };
  });

  route('GET', '/api/disponibilites', null, async ({ url }) => {
    const date = url.searchParams.get('date');
    const sid = Number(url.searchParams.get('service_id'));
    if (!validDate(date)) throw bad('La date est invalide.');
    const s = Number.isInteger(sid) ? await db.get('SELECT duree_min FROM services WHERE id = ? AND actif = 1', [sid]) : null;
    if (!s) throw bad('Service inconnu.');
    if (date > addDays(nowLocal().date, HORIZON_JOURS)) return { creneaux: [] };
    return { creneaux: await freeSlots(db, date, s.duree_min) };
  });

  route('GET', '/api/moi', null, ({ user }) => ({ user }));

  route('POST', '/api/auth/inscription', null, async ({ body, req, res }) => {
    const nom = str(body.nom, { min: 2, max: 80, nom: 'nom' });
    const email = str(body.email, { min: 3, max: 120, nom: 'e-mail' }).toLowerCase();
    if (!EMAIL_RE.test(email)) throw bad('L’adresse e-mail est invalide.');
    const tel = str(body.tel, { min: 6, max: 20, nom: 'téléphone' });
    if (!TEL_RE.test(tel)) throw bad('Le numéro de téléphone est invalide.');
    const pw = typeof body.mot_de_passe === 'string' ? body.mot_de_passe : '';
    if (pw.length < 8 || pw.length > 200) throw bad('Le mot de passe doit contenir au moins 8 caractères.');
    if (body.consentement !== true) throw bad('Vous devez accepter l’utilisation de vos données pour créer un compte.');
    if (await db.get('SELECT id FROM users WHERE email = ?', [email])) throw new HttpError(409, 'Un compte existe déjà avec cette adresse e-mail.');
    let id;
    try {
      id = await db.insert('INSERT INTO users (nom, email, tel, pass_hash, role, consent_at) VALUES (?,?,?,?,?,?)',
        [nom, email, tel, hashPassword(pw), 'client', new Date().toISOString()]);
    } catch { throw new HttpError(409, 'Un compte existe déjà avec cette adresse e-mail.'); }
    await ouvrirSession(id, req, res);
    return { user: { id, nom, email, tel, role: 'client' } };
  });

  route('POST', '/api/auth/connexion', null, async ({ body, req, res }) => {
    const email = str(body.email, { max: 120, nom: 'e-mail' }).toLowerCase();
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const cle = `${ip}|${email}`;
    if (limiter(cle)) throw new HttpError(429, 'Trop de tentatives. Réessayez dans quelques minutes.');
    const u = await db.get('SELECT id, nom, email, tel, role, pass_hash FROM users WHERE email = ?', [email]);
    const ok = u && verifyPassword(typeof body.mot_de_passe === 'string' ? body.mot_de_passe : '', u.pass_hash);
    if (!ok) {
      tentatives.get(cle).push(Date.now());
      throw new HttpError(401, 'E-mail ou mot de passe incorrect.');
    }
    await ouvrirSession(u.id, req, res);
    return { user: { id: u.id, nom: u.nom, email: u.email, tel: u.tel, role: u.role } };
  });

  route('POST', '/api/auth/deconnexion', null, async ({ req, res }) => {
    const m = /(?:^|;\s*)mb_session=([a-f0-9]{64})/.exec(req.headers.cookie || '');
    if (m) await db.run('DELETE FROM sessions WHERE token_hash = ?', [sha256(m[1])]);
    res.setHeader('Set-Cookie', sessionCookie('', 0, req));
    return { ok: true };
  });

  // --- Cliente ---
  route('POST', '/api/rendez-vous', 'client', async ({ body, user }) => {
    const id = await creerRendezVous(db, {
      user_id: user.id, service_id: Number(body.service_id), date: body.date, heure: body.heure,
      lieu: body.lieu, ville: body.ville, adresse: body.adresse, note: body.note,
    });
    return { id, statut: 'en_attente' };
  });

  route('GET', '/api/mes-rendez-vous', 'client', async ({ user }) => ({
    rendez_vous: await db.all(`${RDV_SELECT} WHERE a.user_id = ? ORDER BY a.date DESC, a.heure DESC`, [user.id]),
  }));

  route('POST', '/api/rendez-vous/:id/annuler', 'client', async ({ params, user }) => {
    const a = await db.get('SELECT * FROM appointments WHERE id = ? AND user_id = ?', [params.id, user.id]);
    if (!a) throw new HttpError(404, 'Rendez-vous introuvable.');
    if (!['en_attente', 'confirme'].includes(a.statut)) throw bad('Ce rendez-vous ne peut plus être annulé.');
    const reste = instant(a.date, a.heure).getTime() - Date.now();
    if (reste < 12 * 3600000) throw bad('L’annulation en ligne n’est possible que jusqu’à 12 h avant le rendez-vous. Contactez le salon.');
    await db.run("UPDATE appointments SET statut = 'annule' WHERE id = ?", [a.id]);
    return { ok: true };
  });

  // --- Gérante : agenda ---
  route('GET', '/api/admin/rendez-vous', 'admin', async ({ url }) => {
    const de = url.searchParams.get('de');
    const a = url.searchParams.get('a') || de;
    if (!validDate(de) || !validDate(a)) throw bad('Dates invalides.');
    return { rendez_vous: await db.all(`${RDV_SELECT} WHERE a.date BETWEEN ? AND ? ORDER BY a.date, a.heure`, [de, a]) };
  });

  route('POST', '/api/admin/rendez-vous', 'admin', async ({ body }) => {
    const client = await db.get("SELECT id FROM users WHERE id = ? AND role = 'client'", [Number(body.client_id) || 0]);
    if (!client) throw bad('Cliente introuvable.');
    const id = await creerRendezVous(db, { ...body, user_id: client.id, service_id: Number(body.service_id) }, { admin: true });
    return { id };
  });

  route('PATCH', '/api/admin/rendez-vous/:id', 'admin', async ({ params, body }) => {
    if (!STATUTS.includes(body.statut)) throw bad('Statut invalide.');
    const r = await db.run('UPDATE appointments SET statut = ? WHERE id = ?', [body.statut, params.id]);
    if (!r.changes) throw new HttpError(404, 'Rendez-vous introuvable.');
    return { ok: true };
  });

  // --- Gérante : caisse ---
  route('POST', '/api/admin/paiements', 'admin', async ({ body }) => {
    const a = await db.get('SELECT id, statut FROM appointments WHERE id = ?', [Number(body.appointment_id) || 0]);
    if (!a) throw new HttpError(404, 'Rendez-vous introuvable.');
    if (a.statut === 'annule') throw bad('Ce rendez-vous est annulé.');
    const montant = int(body.montant, { nom: 'montant' });
    const pourboire = int(body.pourboire ?? 0, { nom: 'pourboire' });
    if (!MODES.includes(body.mode)) throw bad('Mode de paiement invalide.');
    await db.tx(async (t) => {
      await t.run('INSERT INTO payments (appointment_id, montant, pourboire, mode, jour) VALUES (?,?,?,?,?)', [a.id, montant, pourboire, body.mode, nowLocal().date]);
      await t.run("UPDATE appointments SET statut = 'termine' WHERE id = ?", [a.id]);
    });
    return { ok: true };
  });

  route('GET', '/api/admin/bilan', 'admin', async ({ url }) => {
    const date = url.searchParams.get('date') || nowLocal().date;
    if (!validDate(date)) throw bad('Date invalide.');
    const parMode = (await db.all('SELECT mode, SUM(montant) AS montant, SUM(pourboire) AS pourboire, COUNT(*) AS nb FROM payments WHERE jour = ? GROUP BY mode', [date]))
      .map((m) => ({ ...m, montant: Number(m.montant), pourboire: Number(m.pourboire), nb: Number(m.nb) }));
    const statuts = (await db.all('SELECT statut, COUNT(*) AS nb FROM appointments WHERE date = ? GROUP BY statut', [date])).map((s) => ({ ...s, nb: Number(s.nb) }));
    const total = parMode.reduce((t, m) => t + m.montant, 0);
    const pourboires = parMode.reduce((t, m) => t + m.pourboire, 0);
    return { date, total, pourboires, par_mode: parMode, statuts };
  });

  // --- Gérante : clientes ---
  route('GET', '/api/admin/clients', 'admin', async ({ url }) => {
    const q = `%${(url.searchParams.get('q') || '').trim()}%`;
    return {
      clients: (await db.all(
        `SELECT u.id, u.nom, u.email, u.tel, u.created_at,
                (SELECT COUNT(*) FROM appointments a WHERE a.user_id = u.id) AS nb_rdv
         FROM users u WHERE u.role = 'client' AND (LOWER(u.nom) LIKE LOWER(?) OR COALESCE(u.tel,'') LIKE ? OR LOWER(COALESCE(u.email,'')) LIKE LOWER(?))
         ORDER BY u.nom LIMIT 200`, [q, q, q])).map((c) => ({ ...c, nb_rdv: Number(c.nb_rdv) })),
    };
  });

  route('POST', '/api/admin/clients', 'admin', async ({ body }) => {
    const nom = str(body.nom, { min: 2, max: 80, nom: 'nom' });
    const tel = str(body.tel, { min: 6, max: 20, nom: 'téléphone' });
    if (!TEL_RE.test(tel)) throw bad('Le numéro de téléphone est invalide.');
    return { id: await db.insert("INSERT INTO users (nom, tel, role) VALUES (?,?, 'client')", [nom, tel]) };
  });

  route('GET', '/api/admin/clients/:id', 'admin', async ({ params }) => {
    const client = await db.get("SELECT id, nom, email, tel, created_at, consent_at FROM users WHERE id = ? AND role = 'client'", [params.id]);
    if (!client) throw new HttpError(404, 'Cliente introuvable.');
    const fiche = (await db.get('SELECT allergies, tests_cutanes, notes, consent_fiche_at FROM client_files WHERE user_id = ?', [client.id]))
      || { allergies: '', tests_cutanes: '', notes: '', consent_fiche_at: null };
    const rdv = await db.all(`${RDV_SELECT} WHERE a.user_id = ? ORDER BY a.date DESC, a.heure DESC`, [client.id]);
    return { client, fiche, rendez_vous: rdv };
  });

  route('PUT', '/api/admin/clients/:id/fiche', 'admin', async ({ params, body }) => {
    if (!(await db.get("SELECT 1 AS x FROM users WHERE id = ? AND role = 'client'", [params.id]))) throw new HttpError(404, 'Cliente introuvable.');
    const allergies = str(body.allergies, { max: 1000, nom: 'allergies' });
    const tests = str(body.tests_cutanes, { max: 1000, nom: 'tests cutanés' });
    const notes = str(body.notes, { max: 3000, nom: 'notes' });
    const ancien = await db.get('SELECT consent_fiche_at FROM client_files WHERE user_id = ?', [params.id]);
    let consent = ancien ? ancien.consent_fiche_at : null;
    if (body.consentement === true && !consent) consent = new Date().toISOString();
    if ((allergies || tests) && !consent) {
      throw bad('Cochez le consentement de la cliente avant d’enregistrer des informations de santé (allergies, tests cutanés).');
    }
    await db.run(
      `INSERT INTO client_files (user_id, allergies, tests_cutanes, notes, consent_fiche_at) VALUES (?,?,?,?,?)
       ON CONFLICT (user_id) DO UPDATE SET allergies = excluded.allergies, tests_cutanes = excluded.tests_cutanes,
         notes = excluded.notes, consent_fiche_at = excluded.consent_fiche_at`,
      [params.id, allergies, tests, notes, consent]);
    return { ok: true };
  });

  // --- Gérante : services ---
  async function lireService(body) {
    const cat = await db.get('SELECT id FROM categories WHERE id = ?', [Number(body.category_id) || 0]);
    if (!cat) throw bad('Choisissez une famille de services.');
    if (!LIEUX.includes(body.lieu)) throw bad('Lieu invalide.');
    return {
      category_id: cat.id,
      nom: str(body.nom, { min: 2, max: 100, nom: 'nom' }),
      description: str(body.description, { max: 500, nom: 'description' }),
      duree_min: int(body.duree_min, { min: 5, max: 600, nom: 'durée (minutes)' }),
      prix_fcfa: int(body.prix_fcfa, { min: 0, max: 10000000, nom: 'prix (FCFA)' }),
      lieu: body.lieu,
    };
  }
  route('GET', '/api/admin/services', 'admin', async () => ({
    categories: await db.all('SELECT id, nom FROM categories ORDER BY ordre, id'),
    services: await db.all('SELECT * FROM services ORDER BY category_id, nom'),
  }));
  route('POST', '/api/admin/services', 'admin', async ({ body }) => {
    const s = await lireService(body);
    return { id: await db.insert('INSERT INTO services (category_id, nom, description, duree_min, prix_fcfa, lieu) VALUES (?,?,?,?,?,?)',
      [s.category_id, s.nom, s.description, s.duree_min, s.prix_fcfa, s.lieu]) };
  });
  route('PUT', '/api/admin/services/:id', 'admin', async ({ params, body }) => {
    const s = await lireService(body);
    const r = await db.run('UPDATE services SET category_id=?, nom=?, description=?, duree_min=?, prix_fcfa=?, lieu=?, actif=? WHERE id=?',
      [s.category_id, s.nom, s.description, s.duree_min, s.prix_fcfa, s.lieu, body.actif === false ? 0 : 1, params.id]);
    if (!r.changes) throw new HttpError(404, 'Service introuvable.');
    return { ok: true };
  });
  route('DELETE', '/api/admin/services/:id', 'admin', async ({ params }) => {
    if (await db.get('SELECT 1 AS x FROM appointments WHERE service_id = ? LIMIT 1', [params.id])) {
      await db.run('UPDATE services SET actif = 0 WHERE id = ?', [params.id]);
      return { ok: true, desactive: true };
    }
    await db.run('DELETE FROM services WHERE id = ?', [params.id]);
    return { ok: true, desactive: false };
  });
  route('POST', '/api/admin/categories', 'admin', async ({ body }) => {
    const nom = str(body.nom, { min: 2, max: 60, nom: 'nom' });
    if (await db.get('SELECT 1 AS x FROM categories WHERE nom = ?', [nom])) throw new HttpError(409, 'Cette famille existe déjà.');
    const ordre = Number((await db.get('SELECT COALESCE(MAX(ordre),0)+1 AS n FROM categories')).n);
    return { id: await db.insert('INSERT INTO categories (nom, ordre) VALUES (?,?)', [nom, ordre]) };
  });

  // --- Gérante : réglages ---
  route('GET', '/api/admin/reglages', 'admin', async () => ({
    nom_salon: await db.getSetting('nom_salon'),
    adresse_salon: await db.getSetting('adresse_salon'),
    whatsapp: await db.getSetting('whatsapp'),
    numero_mtn: await db.getSetting('numero_mtn'),
    numero_orange: await db.getSetting('numero_orange'),
    frais_livraison: Number(await db.getSetting('frais_livraison')),
    pas_min: Number(await db.getSetting('pas_min')),
    horaires: JSON.parse(await db.getSetting('horaires')),
  }));
  route('PUT', '/api/admin/reglages', 'admin', async ({ body }) => {
    const nom = str(body.nom_salon, { min: 2, max: 60, nom: 'nom du salon' });
    const adresse = str(body.adresse_salon, { max: 200, nom: 'adresse' });
    const wa = str(body.whatsapp, { max: 20, nom: 'WhatsApp' }).replace(/[\s+.-]/g, '');
    if (wa && !/^\d{8,15}$/.test(wa)) throw bad('Le numéro WhatsApp doit contenir 8 à 15 chiffres, avec l’indicatif du pays (ex. 2376…).');
    const chiffres = (v, nomChamp) => { const t = str(v, { max: 20, nom: nomChamp }).replace(/[\s+.-]/g, ''); if (t && !/^\d{8,15}$/.test(t)) throw bad(`Le numéro « ${nomChamp} » doit contenir 8 à 15 chiffres.`); return t; };
    const mtn = chiffres(body.numero_mtn, 'MTN MoMo');
    const orange = chiffres(body.numero_orange, 'Orange Money');
    const frais = int(body.frais_livraison ?? 0, { max: 1000000, nom: 'frais de livraison' });
    const pas = int(body.pas_min, { min: 10, max: 120, nom: 'pas des créneaux' });
    const horaires = {};
    for (let j = 0; j <= 6; j++) {
      const h = body.horaires && body.horaires[j];
      if (!h) { horaires[j] = null; continue; }
      if (!Array.isArray(h) || h.length !== 2 || !/^\d{2}:\d{2}$/.test(h[0]) || !/^\d{2}:\d{2}$/.test(h[1]) || toMin(h[0]) >= toMin(h[1])) {
        throw bad('Les horaires sont invalides : l’ouverture doit précéder la fermeture.');
      }
      horaires[j] = [h[0], h[1]];
    }
    await db.tx(async (t) => {
      await t.setSetting('nom_salon', nom);
      await t.setSetting('adresse_salon', adresse);
      await t.setSetting('numero_mtn', mtn);
      await t.setSetting('numero_orange', orange);
      await t.setSetting('frais_livraison', frais);
      await t.setSetting('whatsapp', wa);
      await t.setSetting('pas_min', pas);
      await t.setSetting('horaires', JSON.stringify(horaires));
    });
    return { ok: true };
  });

  // ---------- Boutique ----------
  const STATUTS_CMD = ['en_attente_paiement', 'payee', 'expediee', 'livree', 'annulee'];
  const MODES_CMD = ['mtn_momo', 'orange_money', 'especes_livraison'];
  const CMD_SELECT = 'SELECT o.*, u.nom AS client_nom FROM orders o JOIN users u ON u.id = o.user_id';
  const nombres = (o) => ({ ...o, sous_total: Number(o.sous_total), frais_livraison: Number(o.frais_livraison), total: Number(o.total) });
  async function avecLignes(o) {
    const lignes = (await db.all('SELECT product_id, nom, prix_fcfa, qte FROM order_items WHERE order_id = ? ORDER BY id', [o.id])).map((l) => ({ ...l, prix_fcfa: Number(l.prix_fcfa) }));
    return { ...nombres(o), lignes };
  }

  route('GET', '/api/produits', null, async () => ({
    produits: (await db.all('SELECT id, nom, description, prix_fcfa, stock, image FROM products WHERE actif = 1 ORDER BY nom')).map((p) => ({ ...p, prix_fcfa: Number(p.prix_fcfa) })),
  }));

  route('POST', '/api/commandes', 'client', async ({ body, user }) => {
    if (!Array.isArray(body.lignes) || !body.lignes.length || body.lignes.length > 30) throw bad('Votre panier est vide.');
    if (!MODES_CMD.includes(body.mode_paiement)) throw bad('Choisissez un mode de paiement.');
    if (!VILLES.includes(body.ville)) throw bad('Choisissez Douala ou Yaoundé.');
    const tel = str(body.tel, { min: 6, max: 20, nom: 'téléphone' });
    if (!TEL_RE.test(tel)) throw bad('Le numéro de téléphone est invalide.');
    const adresse = str(body.adresse, { min: 5, max: 300, nom: 'adresse de livraison' });
    const note = str(body.note, { max: 500, nom: 'note' });
    const ref = str(body.reference_paiement, { max: 60, nom: 'référence de paiement' });
    const demandes = body.lignes.map((l) => ({ pid: int(l.product_id, { min: 1, nom: 'produit' }), qte: int(l.qte, { min: 1, max: 20, nom: 'quantité' }) }));
    if (new Set(demandes.map((d) => d.pid)).size !== demandes.length) throw bad('Un produit apparaît deux fois dans le panier.');
    return db.tx(async (t) => {
      let sous = 0;
      const lignes = [];
      for (const { pid, qte } of demandes) {
        const p = await t.get('SELECT * FROM products WHERE id = ? AND actif = 1', [pid]);
        if (!p) throw bad('Un produit de votre panier n’est plus disponible.');
        // Décrément atomique : jamais de stock négatif, même avec deux commandes simultanées.
        const r = await t.run('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?', [qte, pid, qte]);
        if (!r.changes) throw new HttpError(409, `Stock insuffisant pour « ${p.nom} » (reste ${p.stock}).`);
        sous += Number(p.prix_fcfa) * qte;
        lignes.push({ p, qte });
      }
      const frais = Number(await t.getSetting('frais_livraison')) || 0;
      const id = await t.insert(`INSERT INTO orders (user_id, sous_total, frais_livraison, total, mode_paiement, reference_paiement, tel, ville, adresse, note)
        VALUES (?,?,?,?,?,?,?,?,?,?)`, [user.id, sous, frais, sous + frais, body.mode_paiement, ref, tel, body.ville, adresse, note]);
      for (const { p, qte } of lignes) {
        await t.run('INSERT INTO order_items (order_id, product_id, nom, prix_fcfa, qte) VALUES (?,?,?,?,?)', [id, p.id, p.nom, p.prix_fcfa, qte]);
      }
      return { id, total: sous + frais };
    });
  });

  route('GET', '/api/mes-commandes', 'client', async ({ user }) => ({
    commandes: await Promise.all((await db.all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC', [user.id])).map(avecLignes)),
  }));

  async function changerStatutCommande(id, statut) {
    await db.tx(async (t) => {
      const o = await t.get('SELECT * FROM orders WHERE id = ?', [id]);
      if (!o) throw new HttpError(404, 'Commande introuvable.');
      if (o.statut === 'annulee') throw bad('Cette commande est déjà annulée.');
      if (statut === 'annulee') {
        for (const l of await t.all('SELECT product_id, qte FROM order_items WHERE order_id = ?', [id])) {
          await t.run('UPDATE products SET stock = stock + ? WHERE id = ?', [l.qte, l.product_id]);
        }
      }
      await t.run('UPDATE orders SET statut = ? WHERE id = ?', [statut, id]);
    });
  }
  route('POST', '/api/commandes/:id/annuler', 'client', async ({ params, user }) => {
    const o = await db.get('SELECT user_id, statut FROM orders WHERE id = ?', [params.id]);
    if (!o || o.user_id !== user.id) throw new HttpError(404, 'Commande introuvable.');
    if (o.statut !== 'en_attente_paiement') throw bad('Cette commande ne peut plus être annulée en ligne. Contactez le salon.');
    await changerStatutCommande(params.id, 'annulee');
    return { ok: true };
  });

  route('GET', '/api/admin/commandes', 'admin', async () => ({
    commandes: await Promise.all((await db.all(`${CMD_SELECT} ORDER BY o.id DESC LIMIT 300`)).map(avecLignes)),
  }));
  route('PATCH', '/api/admin/commandes/:id', 'admin', async ({ params, body }) => {
    if (!STATUTS_CMD.includes(body.statut)) throw bad('Statut invalide.');
    await changerStatutCommande(params.id, body.statut);
    return { ok: true };
  });

  function lireProduit(body) {
    return {
      nom: str(body.nom, { min: 2, max: 100, nom: 'nom' }),
      description: str(body.description, { max: 800, nom: 'description' }),
      prix_fcfa: int(body.prix_fcfa, { min: 0, max: 10000000, nom: 'prix (FCFA)' }),
      stock: int(body.stock, { min: 0, max: 100000, nom: 'stock' }),
    };
  }
  route('GET', '/api/admin/produits', 'admin', async () => ({
    produits: (await db.all('SELECT * FROM products ORDER BY nom')).map((p) => ({ ...p, prix_fcfa: Number(p.prix_fcfa) })),
  }));
  route('POST', '/api/admin/produits', 'admin', async ({ body }) => {
    const p = lireProduit(body);
    return { id: await db.insert('INSERT INTO products (nom, description, prix_fcfa, stock) VALUES (?,?,?,?)', [p.nom, p.description, p.prix_fcfa, p.stock]) };
  });
  route('PUT', '/api/admin/produits/:id', 'admin', async ({ params, body }) => {
    const p = lireProduit(body);
    const r = await db.run('UPDATE products SET nom=?, description=?, prix_fcfa=?, stock=?, actif=? WHERE id=?',
      [p.nom, p.description, p.prix_fcfa, p.stock, body.actif === false ? 0 : 1, params.id]);
    if (!r.changes) throw new HttpError(404, 'Produit introuvable.');
    return { ok: true };
  });
  route('DELETE', '/api/admin/produits/:id', 'admin', async ({ params }) => {
    if (await db.get('SELECT 1 AS x FROM order_items WHERE product_id = ? LIMIT 1', [params.id])) {
      await db.run('UPDATE products SET actif = 0 WHERE id = ?', [params.id]);
      return { ok: true, desactive: true };
    }
    const p = await db.get('SELECT image FROM products WHERE id = ?', [params.id]);
    await db.run('DELETE FROM products WHERE id = ?', [params.id]);
    if (p && p.image) await photos.supprimer(p.image);
    return { ok: true, desactive: false };
  });
  // Photo du produit : corps binaire (jpeg, png ou webp), 2 Mo max, type vérifié sur le contenu.
  route('POST', '/api/admin/produits/:id/image', 'admin', async ({ params, raw }) => {
    const p = await db.get('SELECT image FROM products WHERE id = ?', [params.id]);
    if (!p) throw new HttpError(404, 'Produit introuvable.');
    let ext = null;
    if (raw.length > 12 && raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff) ext = 'jpg';
    else if (raw.length > 12 && raw.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = 'png';
    else if (raw.length > 12 && raw.subarray(0, 4).toString() === 'RIFF' && raw.subarray(8, 12).toString() === 'WEBP') ext = 'webp';
    if (!ext) throw bad('Image invalide : utilisez un fichier JPG, PNG ou WebP.');
    const nom = `p${params.id}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
    let image;
    try { image = await photos.enregistrer(nom, raw, ext); } catch (e) { throw new HttpError(502, e.message); }
    await db.run('UPDATE products SET image = ? WHERE id = ?', [image, params.id]);
    if (p.image) await photos.supprimer(p.image);
    return { image };
  });

  // ---------- HTTP ----------
  const MIME = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp',
  };
  const SECURITY = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy':
      `default-src 'self'; img-src 'self' data:${photos.origine ? ' ' + photos.origine : ''}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'`,
  };

  function send(res, status, obj) {
    const data = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(data);
  }
  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { reject(new HttpError(413, 'Requête trop volumineuse.')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!size) return resolve({});
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return reject(new HttpError(415, 'Format non accepté.'));
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('x');
          resolve(v);
        } catch { reject(bad('Le contenu envoyé est invalide.')); }
      });
      req.on('error', reject);
    });
  }

  function readRaw(req, max) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > max) { reject(new HttpError(413, 'Image trop volumineuse (2 Mo au plus).')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  async function api(req, res, url) {
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      const user = await userFromReq(req);
      if (r.access === 'client' && !user) throw new HttpError(401, 'Connectez-vous pour continuer.');
      if (r.access === 'admin' && (!user || user.role !== 'admin')) throw new HttpError(user ? 403 : 401, 'Accès réservé à la gérante.');
      const params = Object.fromEntries(r.keys.map((k, i) => [k, Number(m[i + 1])]));
      const brut = /\/image$/.test(url.pathname) && req.method === 'POST';
      const raw = brut ? await readRaw(req, 2 * 1024 * 1024) : null;
      const body = !brut && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : {};
      const out = await r.handler({ req, res, url, user, params, body, raw });
      return send(res, 200, out);
    }
    throw new HttpError(404, 'Introuvable.');
  }

  function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Méthode non autorisée.');
    let p;
    try { p = decodeURIComponent(url.pathname); } catch { throw bad('Adresse invalide.'); }
    if (p === '/') p = '/index.html';
    const disque = p.startsWith('/uploads/') && photos.mode === 'disque';
    const racine = disque ? photos.dossier : PUBLIC_DIR;
    if (disque) p = p.slice('/uploads'.length);
    const file = path.normalize(path.join(racine, p));
    if (!file.startsWith(racine + path.sep) || path.basename(file).startsWith('.')) throw new HttpError(404, 'Page introuvable.');
    let st;
    try { st = fs.statSync(file); } catch { throw new HttpError(404, 'Page introuvable.'); }
    if (!st.isFile()) throw new HttpError(404, 'Page introuvable.');
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else serveStatic(req, res, url);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) log('[erreur]', e);
      if (res.headersSent) return res.end();
      if (req.url.startsWith('/api/')) send(res, status, { erreur: status === 500 ? 'Erreur interne du serveur.' : e.message });
      else {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(status === 404 ? 'Page introuvable.' : e.message);
      }
    }
  });
  server.on('close', () => db.close());
  return server;
}

module.exports = { createApp };

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
  // DATABASE_URL (Supabase PostgreSQL) en production ; à défaut, un fichier SQLite local.
  createApp({
    cible: process.env.DATABASE_URL || path.join(dataDir, 'mora-beauty.db'),
    uploadDir: path.join(dataDir, 'uploads'),
    adminEmail: process.env.ADMIN_EMAIL,
    adminPassword: process.env.ADMIN_PASSWORD,
    secureCookies: process.env.NODE_ENV === 'production',
  }).then((server) => {
    server.listen(PORT, () => console.log(`Mora Beauty : http://localhost:${PORT}`));
  }).catch((e) => { console.error('Démarrage impossible :', e.message); process.exit(1); });
}
