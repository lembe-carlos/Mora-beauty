'use strict';
// Stockage des photos de produits.
//  - Production : Supabase Storage (SUPABASE_URL + SUPABASE_SERVICE_KEY), bucket public « produits ».
//  - Local/tests : dossier sur disque, servi sous /uploads/.
const fs = require('node:fs');
const path = require('node:path');

const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

function creer({ dossier, supabaseUrl, cleService, bucket = 'produits', log = console.log } = {}) {
  if (supabaseUrl && cleService) {
    const base = supabaseUrl.replace(/\/+$/, '');
    const entetes = { Authorization: `Bearer ${cleService}`, apikey: cleService };
    return {
      mode: 'supabase',
      origine: new URL(base).origin,
      async preparer() {
        try {
          const r = await fetch(`${base}/storage/v1/bucket`, { method: 'POST', headers: { ...entetes, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: bucket, name: bucket, public: true }) });
          if (!r.ok && r.status !== 409 && !/already exists/i.test(await r.text())) log('[stockage] bucket non créé : créez-le à la main (public).', r.status);
        } catch (e) { log('[stockage] Supabase injoignable :', e.message); }
      },
      async enregistrer(nom, buffer, ext) {
        const r = await fetch(`${base}/storage/v1/object/${bucket}/${nom}`, { method: 'POST', headers: { ...entetes, 'Content-Type': TYPES[ext] }, body: buffer });
        if (!r.ok) { log('[stockage] échec envoi', r.status, await r.text()); throw new Error('Envoi de la photo impossible.'); }
        return `${base}/storage/v1/object/public/${bucket}/${nom}`;
      },
      async supprimer(url) {
        const nom = String(url || '').split(`/public/${bucket}/`)[1];
        if (!nom || nom.includes('/') || nom.includes('..')) return;
        try { await fetch(`${base}/storage/v1/object/${bucket}/${nom}`, { method: 'DELETE', headers: entetes }); } catch { /* sans gravité */ }
      },
    };
  }
  return {
    mode: 'disque',
    origine: null,
    dossier,
    async preparer() {},
    async enregistrer(nom, buffer) {
      fs.mkdirSync(dossier, { recursive: true });
      fs.writeFileSync(path.join(dossier, nom), buffer);
      return '/uploads/' + nom;
    },
    async supprimer(url) {
      if (url) fs.rm(path.join(dossier, path.basename(url)), () => {});
    },
  };
}
module.exports = { creer };
