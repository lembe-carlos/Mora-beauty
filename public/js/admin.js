'use strict';
(async () => {
  const ctx = await MB.page('admin', { exigeAdmin: true });
  if (!ctx) return;
  const { h } = MB;
  const vue = document.getElementById('vue');
  const tabs = document.getElementById('tabs');
  const VUES = { agenda: 'Agenda', clientes: 'Clientes', services: 'Services', boutique: 'Boutique', commandes: 'Commandes', caisse: 'Caisse du jour', reglages: 'Réglages' };
  const champ = (lab, el) => h('div', {}, h('label', {}, lab), el);
  const info = () => h('div', { class: 'msg', role: 'alert' });
  const act = (m, fn) => async () => { try { await fn(); } catch (e) { MB.msg(m, 'err', e.message); } };

  // ---------- Agenda ----------
  async function agenda() {
    const date = h('input', { type: 'date', value: MB.aujourdhui() });
    const liste = h('div'); const m = info();
    const cree = h('div');
    async function charger() {
      liste.replaceChildren();
      const { rendez_vous } = await MB.api('GET', `/api/admin/rendez-vous?de=${date.value}`);
      if (!rendez_vous.length) liste.append(h('p', { class: 'vide' }, 'Aucun rendez-vous ce jour.'));
      else liste.append(h('table', {}, h('thead', {}, h('tr', {}, ['Heure', 'Cliente', 'Service', 'Lieu', 'Statut', 'Actions'].map((t) => h('th', {}, t)))),
        h('tbody', {}, rendez_vous.map((r) => h('tr', {},
          h('td', {}, r.heure), h('td', {}, r.client_nom, h('div', { class: 'petit-texte' }, r.client_tel || '')),
          h('td', {}, r.service_nom, h('div', { class: 'petit-texte' }, MB.fcfa(r.prix_fcfa))),
          h('td', {}, r.lieu === 'domicile' ? `Domicile : ${r.adresse}, ${r.ville}` : 'Salon, ' + r.ville),
          h('td', {}, h('span', { class: 'badge ' + r.statut }, MB.STATUT[r.statut])),
          h('td', {}, h('div', { class: 'actions' },
            r.statut === 'en_attente' ? h('button', { class: 'btn petit', onclick: act(m, async () => { await MB.api('PATCH', `/api/admin/rendez-vous/${r.id}`, { statut: 'confirme' }); charger(); }) }, 'Confirmer') : null,
            ['en_attente', 'confirme'].includes(r.statut) ? [
              h('button', { class: 'btn contour petit', onclick: act(m, async () => { await MB.api('PATCH', `/api/admin/rendez-vous/${r.id}`, { statut: 'absent' }); charger(); }) }, 'Absente'),
              h('button', { class: 'btn contour petit', onclick: act(m, async () => { if (confirm('Annuler ce rendez-vous ?')) { await MB.api('PATCH', `/api/admin/rendez-vous/${r.id}`, { statut: 'annule' }); charger(); } }) }, 'Annuler')] : null,
            r.client_tel && ctx.cfg ? h('a', { class: 'btn contour petit', rel: 'noopener', href: MB.wa(MB.telIntl(r.client_tel), `Bonjour ${r.client_nom}, rappel de votre rendez-vous Mora Beauty (${r.service_nom}) le ${MB.dateFr(r.date)} à ${r.heure}.`) }, 'Rappel WhatsApp') : null)))))));
    }
    date.addEventListener('change', act(m, charger));
    cree.append(await formNouveauRdv(m, () => { date.value = date.value; charger(); }, date));
    vue.replaceChildren(champ('Jour', date), m, liste, h('h2', { style: 'margin-top:28px' }, 'Réserver pour une cliente (téléphone, WhatsApp)'), cree);
    await charger();
  }
  async function formNouveauRdv(m, apres, dateJour) {
    const [{ clients }, { categories }] = await Promise.all([MB.api('GET', '/api/admin/clients'), MB.api('GET', '/api/services')]);
    const svcs = categories.flatMap((c) => c.services);
    if (!clients.length || !svcs.length) return h('p', { class: 'petit-texte' }, 'Ajoutez d’abord une cliente (onglet Clientes) et au moins un service.');
    const cl = h('select', {}, clients.map((c) => h('option', { value: c.id }, `${c.nom} (${c.tel || ''})`)));
    const sv = h('select', {}, svcs.map((s) => h('option', { value: s.id }, `${s.nom} — ${MB.fcfa(s.prix_fcfa)}`)));
    const d = h('input', { type: 'date', value: dateJour.value });
    const hr = h('select'); const lieu = h('select', {}, h('option', { value: 'salon' }, 'Salon'), h('option', { value: 'domicile' }, 'Domicile'));
    const ville = h('select', {}, ctx.cfg.villes.map((v) => h('option', {}, v))); const adr = h('input', { placeholder: 'Adresse si domicile' });
    async function maj() {
      hr.replaceChildren();
      if (!d.value) return;
      const s = svcs.find((x) => String(x.id) === sv.value);
      const { creneaux } = await MB.api('GET', `/api/disponibilites?date=${d.value}&service_id=${s.id}`);
      hr.append(...(creneaux.length ? creneaux : ['']).map((c) => h('option', { value: c }, c || 'Aucun créneau')));
    }
    d.addEventListener('change', act(m, maj)); sv.addEventListener('change', act(m, maj)); await maj();
    return h('div', { class: 'carte' }, h('div', { class: 'ligne' }, champ('Cliente', cl), champ('Service', sv), champ('Date', d), champ('Heure', hr)),
      h('div', { class: 'ligne' }, champ('Lieu', lieu), champ('Ville', ville), champ('Adresse', adr)),
      h('button', { class: 'btn', style: 'margin-top:12px', onclick: act(m, async () => {
        await MB.api('POST', '/api/admin/rendez-vous', { client_id: Number(cl.value), service_id: Number(sv.value), date: d.value, heure: hr.value, lieu: lieu.value, ville: ville.value, adresse: adr.value });
        MB.msg(m, 'ok', 'Rendez-vous créé.'); apres();
      }) }, 'Créer le rendez-vous'));
  }

  // ---------- Clientes ----------
  async function clientes() {
    const q = h('input', { type: 'search', placeholder: 'Rechercher nom, téléphone, e-mail' }); const liste = h('div'); const m = info(); const fiche = h('div');
    async function charger() {
      const { clients } = await MB.api('GET', '/api/admin/clients?q=' + encodeURIComponent(q.value));
      liste.replaceChildren(clients.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Nom', 'Téléphone', 'RDV', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, clients.map((c) => h('tr', {}, h('td', {}, c.nom), h('td', {}, c.tel || ''), h('td', {}, c.nb_rdv),
          h('td', {}, h('button', { class: 'btn petit', onclick: act(m, () => ouvrir(c.id)) }, 'Fiche')))))) : h('p', { class: 'vide' }, 'Aucune cliente.'));
    }
    async function ouvrir(id) {
      const { client, fiche: f, rendez_vous } = await MB.api('GET', '/api/admin/clients/' + id);
      const al = h('textarea', { rows: 2 }, ''); al.value = f.allergies; const te = h('textarea', { rows: 2 }); te.value = f.tests_cutanes; const no = h('textarea', { rows: 3 }); no.value = f.notes;
      const cs = h('input', { type: 'checkbox' }); cs.checked = !!f.consent_fiche_at; cs.disabled = !!f.consent_fiche_at; const fm = info();
      fiche.replaceChildren(h('div', { class: 'carte', style: 'margin-top:16px' }, h('h2', {}, client.nom), h('p', { class: 'petit-texte' }, `${client.tel || ''} ${client.email || ''}`),
        champ('Allergies', al), champ('Tests cutanés', te), champ('Notes de soin', no),
        h('label', { class: 'case' }, cs, 'La cliente a consenti à l’enregistrement de ses informations de santé' + (f.consent_fiche_at ? ' (enregistré)' : '')),
        fm, h('button', { class: 'btn', onclick: act(fm, async () => { await MB.api('PUT', `/api/admin/clients/${id}/fiche`, { allergies: al.value, tests_cutanes: te.value, notes: no.value, consentement: cs.checked }); MB.msg(fm, 'ok', 'Fiche enregistrée.'); }) }, 'Enregistrer'),
        h('h3', { style: 'margin-top:18px' }, 'Historique'), rendez_vous.length ? h('ul', {}, rendez_vous.map((r) => h('li', {}, `${r.date} ${r.heure} · ${r.service_nom} · ${MB.STATUT[r.statut]}`))) : h('p', { class: 'petit-texte' }, 'Aucun rendez-vous.')));
    }
    q.addEventListener('input', act(m, charger));
    const n = h('input', { placeholder: 'Nom' }); const t = h('input', { placeholder: 'Téléphone', type: 'tel' });
    vue.replaceChildren(h('div', { class: 'carte', style: 'margin-bottom:16px' }, h('strong', {}, 'Ajouter une cliente (sans compte)'),
      h('div', { class: 'ligne' }, champ('Nom', n), champ('Téléphone', t), h('button', { class: 'btn', onclick: act(m, async () => { await MB.api('POST', '/api/admin/clients', { nom: n.value, tel: t.value }); n.value = t.value = ''; MB.msg(m, 'ok', 'Cliente ajoutée.'); charger(); }) }, 'Ajouter'))),
      q, m, liste, fiche);
    await charger();
  }

  // ---------- Services ----------
  async function services() {
    const m = info(); const liste = h('div');
    async function charger() {
      const { categories, services: svcs } = await MB.api('GET', '/api/admin/services');
      const nom = h('input'); const desc = h('input'); const duree = h('input', { type: 'number', min: 5, max: 600, step: 5 }); const prix = h('input', { type: 'number', min: 0, step: 500 });
      const cat = h('select', {}, categories.map((c) => h('option', { value: c.id }, c.nom))); const lieu = h('select', {}, Object.entries(MB.LIEU).map(([k, v]) => h('option', { value: k }, v)));
      const nc = h('input', { placeholder: 'Nouvelle famille (ex. Maquillage)' });
      liste.replaceChildren(
        h('div', { class: 'carte' }, h('strong', {}, 'Ajouter un service'),
          h('div', { class: 'ligne' }, champ('Famille', cat), champ('Nom', nom), champ('Durée (min)', duree), champ('Prix (FCFA)', prix)),
          h('div', { class: 'ligne' }, champ('Description', desc), champ('Lieu', lieu), h('button', { class: 'btn', onclick: act(m, async () => {
            await MB.api('POST', '/api/admin/services', { category_id: Number(cat.value), nom: nom.value, description: desc.value, duree_min: duree.value, prix_fcfa: prix.value, lieu: lieu.value }); MB.msg(m, 'ok', 'Service ajouté.'); charger();
          }) }, 'Ajouter'))),
        h('div', { class: 'ligne', style: 'margin:14px 0' }, nc, h('button', { class: 'btn contour', onclick: act(m, async () => { await MB.api('POST', '/api/admin/categories', { nom: nc.value }); charger(); }) }, 'Ajouter la famille')),
        svcs.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Service', 'Famille', 'Durée', 'Prix', 'Actif', ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, svcs.map((s) => h('tr', {}, h('td', {}, s.nom), h('td', {}, categories.find((c) => c.id === s.category_id)?.nom), h('td', {}, MB.duree(s.duree_min)), h('td', {}, MB.fcfa(s.prix_fcfa)), h('td', {}, s.actif ? 'Oui' : 'Non'),
            h('td', {}, h('div', { class: 'actions' },
              h('button', { class: 'btn contour petit', onclick: act(m, async () => {
                const p = prompt('Nouveau prix (FCFA) :', s.prix_fcfa); if (p === null) return;
                await MB.api('PUT', '/api/admin/services/' + s.id, { ...s, actif: !!s.actif, prix_fcfa: p }); charger(); }) }, 'Prix'),
              h('button', { class: 'btn contour petit', onclick: act(m, async () => { await MB.api('PUT', '/api/admin/services/' + s.id, { ...s, actif: !s.actif }); charger(); }) }, s.actif ? 'Masquer' : 'Réactiver'),
              h('button', { class: 'btn contour petit', onclick: act(m, async () => { if (confirm('Supprimer ce service ?')) { await MB.api('DELETE', '/api/admin/services/' + s.id); charger(); } }) }, 'Supprimer')))))))
          : h('p', { class: 'vide' }, 'Aucun service. Ajoutez vos prestations et vos prix ci-dessus.'));
    }
    vue.replaceChildren(m, liste); await charger();
  }

  // ---------- Boutique (produits) ----------
  async function boutique() {
    const m = info(); const liste = h('div');
    async function charger() {
      const { produits } = await MB.api('GET', '/api/admin/produits');
      const nom = h('input'); const desc = h('input'); const prix = h('input', { type: 'number', min: 0, step: 500 }); const stock = h('input', { type: 'number', min: 0, value: 0 });
      liste.replaceChildren(
        h('div', { class: 'carte' }, h('strong', {}, 'Ajouter un produit'),
          h('div', { class: 'ligne' }, champ('Nom', nom), champ('Prix (FCFA)', prix), champ('Stock', stock)),
          h('div', { class: 'ligne' }, champ('Description', desc), h('button', { class: 'btn', onclick: act(m, async () => {
            await MB.api('POST', '/api/admin/produits', { nom: nom.value, description: desc.value, prix_fcfa: prix.value, stock: stock.value }); MB.msg(m, 'ok', 'Produit ajouté. Ajoutez sa photo dans la liste.'); charger(); }) }, 'Ajouter'))),
        produits.length ? h('table', { style: 'margin-top:14px' }, h('thead', {}, h('tr', {}, ['Photo', 'Produit', 'Prix', 'Stock', 'Actif', ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, produits.map((p) => {
            const fic = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', 'aria-label': 'Photo de ' + p.nom, onchange: act(m, async () => {
              const f = fic.files[0]; if (!f) return;
              if (f.size > 2 * 1024 * 1024) throw new Error('Image trop volumineuse (2 Mo au plus).');
              const r = await fetch(`/api/admin/produits/${p.id}/image`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
              const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erreur || 'Envoi impossible.'); charger(); }) });
            const modif = (champ2, invite) => act(m, async () => { const v = prompt(invite, p[champ2]); if (v === null) return; await MB.api('PUT', '/api/admin/produits/' + p.id, { ...p, actif: !!p.actif, [champ2]: v }); charger(); });
            return h('tr', {}, h('td', {}, p.image ? h('img', { src: p.image, alt: '', style: 'width:56px;height:56px;object-fit:cover;border-radius:8px' }) : '—', fic),
              h('td', {}, p.nom), h('td', {}, MB.fcfa(p.prix_fcfa)), h('td', {}, p.stock), h('td', {}, p.actif ? 'Oui' : 'Non'),
              h('td', {}, h('div', { class: 'actions' }, h('button', { class: 'btn contour petit', onclick: modif('prix_fcfa', 'Nouveau prix (FCFA) :') }, 'Prix'), h('button', { class: 'btn contour petit', onclick: modif('stock', 'Nouveau stock :') }, 'Stock'),
                h('button', { class: 'btn contour petit', onclick: act(m, async () => { await MB.api('PUT', '/api/admin/produits/' + p.id, { ...p, actif: !p.actif }); charger(); }) }, p.actif ? 'Masquer' : 'Réactiver'),
                h('button', { class: 'btn contour petit', onclick: act(m, async () => { if (confirm('Supprimer ce produit ?')) { await MB.api('DELETE', '/api/admin/produits/' + p.id); charger(); } }) }, 'Supprimer'))));
          }))) : h('p', { class: 'vide' }, 'Aucun produit. Ajoutez vos produits ci-dessus.'));
    }
    vue.replaceChildren(m, liste); await charger();
  }

  // ---------- Commandes ----------
  async function commandes() {
    const m = info(); const zone = h('div');
    async function charger() {
      const { commandes: cs } = await MB.api('GET', '/api/admin/commandes');
      zone.replaceChildren(cs.length ? h('table', {}, h('thead', {}, h('tr', {}, ['N°', 'Cliente', 'Articles', 'Total / paiement', 'Livraison', 'Statut'].map((t) => h('th', {}, t)))),
        h('tbody', {}, cs.map((c) => { const sel = h('select', { 'aria-label': 'Statut commande ' + c.id, onchange: act(m, async () => { await MB.api('PATCH', '/api/admin/commandes/' + c.id, { statut: sel.value }); charger(); }) }, Object.entries(MB.CMD).map(([k, v]) => h('option', { value: k }, v))); sel.value = c.statut; sel.disabled = c.statut === 'annulee';
          return h('tr', {}, h('td', {}, c.id), h('td', {}, c.client_nom, h('div', { class: 'petit-texte' }, c.tel)), h('td', {}, c.lignes.map((l) => h('div', {}, `${l.qte} × ${l.nom}`))),
            h('td', {}, MB.fcfa(c.total), h('div', { class: 'petit-texte' }, MB.PAIE[c.mode_paiement] + (c.reference_paiement ? ' · réf. ' + c.reference_paiement : ''))),
            h('td', {}, `${c.ville}, ${c.adresse}`, c.note ? h('div', { class: 'petit-texte' }, c.note) : null,
              h('a', { class: 'btn contour petit', rel: 'noopener', href: MB.wa(MB.telIntl(c.tel), `Bonjour ${c.client_nom}, votre commande Mora Beauty n° ${c.id} : ${MB.CMD[c.statut].toLowerCase()}.`) }, 'WhatsApp')), h('td', {}, sel)); }))) : h('p', { class: 'vide' }, 'Aucune commande.'));
    }
    vue.replaceChildren(m, zone); await charger();
  }

  // ---------- Caisse ----------
  async function caisse() {
    const date = h('input', { type: 'date', value: MB.aujourdhui() }); const m = info(); const zone = h('div');
    async function charger() {
      zone.replaceChildren();
      const [{ rendez_vous }, bilan] = await Promise.all([MB.api('GET', `/api/admin/rendez-vous?de=${date.value}`), MB.api('GET', `/api/admin/bilan?date=${date.value}`)]);
      zone.append(h('div', { class: 'grille', style: 'margin:14px 0' },
        h('div', { class: 'carte' }, h('div', { class: 'petit-texte' }, 'Encaissé'), h('div', { class: 'kpi' }, MB.fcfa(bilan.total))),
        h('div', { class: 'carte' }, h('div', { class: 'petit-texte' }, 'Pourboires'), h('div', { class: 'kpi' }, MB.fcfa(bilan.pourboires))),
        bilan.par_mode.map((p) => h('div', { class: 'carte' }, h('div', { class: 'petit-texte' }, MB.MODE[p.mode]), h('div', { class: 'kpi' }, MB.fcfa(p.montant))))));
      const aEnc = rendez_vous.filter((r) => ['en_attente', 'confirme', 'termine'].includes(r.statut));
      zone.append(aEnc.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Heure', 'Cliente', 'Service', 'Prix', 'Encaissé', 'Encaisser'].map((t) => h('th', {}, t)))),
        h('tbody', {}, aEnc.map((r) => {
          const montant = h('input', { type: 'number', min: 0, value: Math.max(r.prix_fcfa - r.encaisse, 0) }); const pb = h('input', { type: 'number', min: 0, value: 0, placeholder: 'Pourboire' });
          const mode = h('select', {}, Object.entries(MB.MODE).map(([k, v]) => h('option', { value: k }, v)));
          return h('tr', {}, h('td', {}, r.heure), h('td', {}, r.client_nom), h('td', {}, r.service_nom), h('td', {}, MB.fcfa(r.prix_fcfa)), h('td', {}, MB.fcfa(r.encaisse)),
            h('td', {}, h('div', { class: 'actions' }, montant, pb, mode, h('button', { class: 'btn petit', onclick: act(m, async () => { await MB.api('POST', '/api/admin/paiements', { appointment_id: r.id, montant: montant.value, pourboire: pb.value, mode: mode.value }); charger(); }) }, 'Valider'))));
        }))) : h('p', { class: 'vide' }, 'Aucun rendez-vous à encaisser ce jour.'));
    }
    date.addEventListener('change', act(m, charger));
    vue.replaceChildren(champ('Jour', date), m, zone); await charger();
  }

  // ---------- Réglages ----------
  async function reglages() {
    const r = await MB.api('GET', '/api/admin/reglages'); const m = info();
    const nom = h('input', { value: r.nom_salon }); const adr = h('input', { value: r.adresse_salon }); const wa = h('input', { value: r.whatsapp, placeholder: '2376XXXXXXXX' });
    const mtn = h('input', { value: r.numero_mtn, placeholder: '2376XXXXXXXX' }); const orng = h('input', { value: r.numero_orange, placeholder: '2376XXXXXXXX' }); const liv = h('input', { type: 'number', min: 0, step: 500, value: r.frais_livraison });
    const pas = h('input', { type: 'number', min: 10, max: 120, value: r.pas_min });
    const JOURS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
    const lignes = JOURS.map((j, i) => { const hh = r.horaires[i]; const on = h('input', { type: 'checkbox' }); on.checked = !!hh; const a = h('input', { type: 'time', value: hh ? hh[0] : '09:00' }); const b = h('input', { type: 'time', value: hh ? hh[1] : '18:00' });
      return { on, a, b, el: h('div', { class: 'ligne' }, h('label', { class: 'case' }, on, j), a, b) }; });
    vue.replaceChildren(h('div', { class: 'carte formbox' }, champ('Nom du salon', nom), champ('Adresse', adr), champ('Numéro WhatsApp (avec indicatif 237)', wa), champ('Pas des créneaux (minutes)', pas), champ('Numéro MTN MoMo (boutique)', mtn), champ('Numéro Orange Money (boutique)', orng), champ('Frais de livraison (FCFA)', liv),
      h('h3', { style: 'margin-top:16px' }, 'Horaires d’ouverture'), lignes.map((l) => l.el), m,
      h('button', { class: 'btn', style: 'margin-top:12px', onclick: act(m, async () => {
        const horaires = {}; lignes.forEach((l, i) => { horaires[i] = l.on.checked ? [l.a.value, l.b.value] : null; });
        await MB.api('PUT', '/api/admin/reglages', { nom_salon: nom.value, adresse_salon: adr.value, whatsapp: wa.value, numero_mtn: mtn.value, numero_orange: orng.value, frais_livraison: liv.value, pas_min: pas.value, horaires }); MB.msg(m, 'ok', 'Réglages enregistrés.');
      }) }, 'Enregistrer')));
  }

  const fonctions = { agenda, clientes, services, boutique, commandes, caisse, reglages };
  async function aller(k) {
    for (const b of tabs.children) b.classList.toggle('actif', b.dataset.k === k);
    try { await fonctions[k](); } catch (e) { vue.replaceChildren(h('p', { class: 'msg err' }, e.message)); }
  }
  for (const [k, v] of Object.entries(VUES)) tabs.append(h('button', { 'data-k': k, onclick: () => aller(k) }, v));
  aller('agenda');
})();
