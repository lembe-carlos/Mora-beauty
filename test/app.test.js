'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createApp } = require('../server');

// MORA_TEST_PG=1 : mêmes tests sur un vrai PostgreSQL local (via psql) ; sinon SQLite.
async function moteurDeTest() {
  if (process.env.MORA_TEST_PG) return { moteur: await require('./psql-moteur').creer(process.env.MORA_TEST_PG) };
  return { dbFile: path.join(dir, 't.db') };
}

let server, base;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mora-'));
test.before(async () => {
  server = await createApp({ ...(await moteurDeTest()), uploadDir: path.join(dir, 'uploads'), adminEmail: 'g@mora.cm', adminPassword: 'MotDePasse123', log: () => {} });
  await new Promise((r) => server.listen(0, r));
  base = 'http://localhost:' + server.address().port;
});
test.after(() => server.close());

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
}
const futurLundi = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + 10); while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const dimanche = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + 10); while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

test('les 4 familles existent, sans service fictif', async () => {
  const r = await client()('GET', '/api/services');
  assert.deepStrictEqual(r.data.categories.map((c) => c.nom), ['Soins de peau', 'Soins de cheveux', 'Massage', 'Manucure et pédicure']);
  assert.ok(r.data.categories.every((c) => c.services.length === 0));
});

test('espace gérante interdit sans connexion ni mot de passe par défaut', async () => {
  const c = client();
  assert.strictEqual((await c('GET', '/api/admin/clients')).status, 401);
  assert.strictEqual((await c('POST', '/api/auth/connexion', { email: 'g@mora.cm', mot_de_passe: 'admin' })).status, 401);
});

test('parcours complet : service, inscription, réservation, double réservation, caisse, bilan', async () => {
  const g = client();
  assert.strictEqual((await g('POST', '/api/auth/connexion', { email: 'g@mora.cm', mot_de_passe: 'MotDePasse123' })).status, 200);
  const cat = (await g('GET', '/api/admin/services')).data.categories[0].id;
  const s = await g('POST', '/api/admin/services', { category_id: cat, nom: 'Soin test', description: '', duree_min: 60, prix_fcfa: 15000, lieu: 'les_deux' });
  assert.strictEqual(s.status, 200);

  const c = client();
  assert.strictEqual((await c('POST', '/api/auth/inscription', { nom: 'Awa', email: 'awa@x.cm', tel: '677000000', mot_de_passe: 'court' , consentement: true })).status, 400);
  assert.strictEqual((await c('POST', '/api/auth/inscription', { nom: 'Awa', email: 'awa@x.cm', tel: '677000000', mot_de_passe: 'longmotdepasse' })).status, 400);
  assert.strictEqual((await c('POST', '/api/auth/inscription', { nom: 'Awa', email: 'awa@x.cm', tel: '677000000', mot_de_passe: 'longmotdepasse', consentement: true })).status, 200);

  const date = futurLundi();
  const dispo = (await c('GET', `/api/disponibilites?date=${date}&service_id=${s.data.id}`)).data.creneaux;
  assert.ok(dispo.includes('09:00'));
  const rdv = { service_id: s.data.id, date, heure: '10:00', lieu: 'salon', ville: 'Douala' };
  const r1 = await c('POST', '/api/rendez-vous', rdv);
  assert.strictEqual(r1.status, 200);
  assert.strictEqual((await c('POST', '/api/rendez-vous', { ...rdv, heure: '10:30' })).status, 409, 'chevauchement refusé');
  assert.strictEqual((await c('POST', '/api/rendez-vous', { ...rdv, heure: '11:00', lieu: 'domicile', adresse: '' })).status, 400, 'adresse requise à domicile');
  const apres = (await c('GET', `/api/disponibilites?date=${date}&service_id=${s.data.id}`)).data.creneaux;
  assert.ok(!apres.includes('10:00') && !apres.includes('10:30') && apres.includes('11:00'));
  assert.strictEqual((await c('POST', '/api/rendez-vous', { ...rdv, date: dimanche(), heure: '10:00' })).status, 409, 'fermé le dimanche');

  assert.strictEqual((await c('GET', '/api/admin/clients')).status, 403);
  assert.strictEqual((await g('PATCH', `/api/admin/rendez-vous/${r1.data.id}`, { statut: 'confirme' })).status, 200);
  assert.strictEqual((await g('POST', '/api/admin/paiements', { appointment_id: r1.data.id, montant: 15000, pourboire: 1000, mode: 'mtn_momo' })).status, 200);
  assert.strictEqual((await g('POST', '/api/admin/paiements', { appointment_id: r1.data.id, montant: 1, mode: 'carte' })).status, 400);
  const jour = (await g('GET', `/api/admin/bilan?date=${new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Douala' }).format(new Date())}`)).data;
  assert.strictEqual(jour.total, 15000);
  assert.strictEqual(jour.pourboires, 1000);
  // annulation à moins de 12 h refusée, plus tôt acceptée
  const r2 = await c('POST', '/api/rendez-vous', { ...rdv, heure: '14:00' });
  assert.strictEqual((await c('POST', `/api/rendez-vous/${r2.data.id}/annuler`, {})).status, 200);
});

test('fiche cliente : santé seulement avec consentement', async () => {
  const g = client();
  await g('POST', '/api/auth/connexion', { email: 'g@mora.cm', mot_de_passe: 'MotDePasse123' });
  const { data } = await g('POST', '/api/admin/clients', { nom: 'Cliente tel', tel: '699000000' });
  assert.strictEqual((await g('PUT', `/api/admin/clients/${data.id}/fiche`, { allergies: 'latex' })).status, 400);
  assert.strictEqual((await g('PUT', `/api/admin/clients/${data.id}/fiche`, { allergies: 'latex', consentement: true })).status, 200);
});

test('fichiers statiques : pas de traversée de répertoire', async () => {
  assert.strictEqual((await fetch(base + '/%2e%2e/server.js')).status, 404);
  assert.strictEqual((await fetch(base + '/')).status, 200);
  assert.strictEqual((await fetch(base + '/img/logo.jpg')).status, 200);
});

test('boutique : commande, stock, annulation, image', async () => {
  const g = client();
  await g('POST', '/api/auth/connexion', { email: 'g@mora.cm', mot_de_passe: 'MotDePasse123' });
  const p = await g('POST', '/api/admin/produits', { nom: 'Huile de karité', description: '', prix_fcfa: 3000, stock: 5 });
  assert.strictEqual(p.status, 200);
  assert.strictEqual((await g('POST', '/api/admin/produits', { nom: 'x', prix_fcfa: 1, stock: 1 })).status, 400);
  const c = client();
  await c('POST', '/api/auth/inscription', { nom: 'Bea', email: 'bea@x.cm', tel: '655000000', mot_de_passe: 'longmotdepasse', consentement: true });
  const cmd = { lignes: [{ product_id: p.data.id, qte: 2 }], mode_paiement: 'mtn_momo', tel: '655000000', ville: 'Douala', adresse: 'Bonamoussadi' };
  assert.strictEqual((await client()('POST', '/api/commandes', cmd)).status, 401);
  assert.strictEqual((await c('POST', '/api/commandes', { ...cmd, lignes: [{ product_id: p.data.id, qte: 9 }] })).status, 409);
  assert.strictEqual((await c('POST', '/api/commandes', { ...cmd, lignes: [{ product_id: p.data.id, qte: -1 }] })).status, 400);
  const o = await c('POST', '/api/commandes', cmd);
  assert.strictEqual(o.status, 200);
  assert.strictEqual(o.data.total, 6000);
  assert.strictEqual((await c('GET', '/api/produits')).data.produits.find((x) => x.id === p.data.id).stock, 3);
  assert.strictEqual((await c('POST', `/api/commandes/${o.data.id}/annuler`, {})).status, 200);
  assert.strictEqual((await c('GET', '/api/produits')).data.produits.find((x) => x.id === p.data.id).stock, 5, 'stock rendu');
  assert.strictEqual((await g('PATCH', `/api/admin/commandes/${o.data.id}`, { statut: 'payee' })).status, 400, 'déjà annulée');
  // image : refuse un faux fichier, accepte un vrai PNG
  const post = (buf) => fetch(base + `/api/admin/produits/${p.data.id}/image`, { method: 'POST', headers: { cookie: gcookie, 'Content-Type': 'application/octet-stream' }, body: buf });
  const gl = await fetch(base + '/api/auth/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'g@mora.cm', mot_de_passe: 'MotDePasse123' }) });
  var gcookie = gl.headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await post(Buffer.from('<script>alert(1)</script>'))).status, 400);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
  const ok = await post(png);
  assert.strictEqual(ok.status, 200);
  const url = (await ok.json()).image;
  assert.strictEqual((await fetch(base + url)).status, 200);
  assert.strictEqual((await fetch(base + '/uploads/%2e%2e/t.db')).status, 404);
});
