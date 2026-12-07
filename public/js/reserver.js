'use strict';
(async () => {
  const ctx = await MB.page('reserver');
  const { h } = MB;
  const zone = document.getElementById('zone');
  if (!ctx.user) {
    zone.append(h('p', {}, 'Pour réserver, connectez-vous ou créez un compte gratuit.'),
      h('a', { class: 'btn', href: '/connexion.html?retour=/reserver.html' }, 'Me connecter'), ' ',
      h('a', { class: 'btn contour', href: '/inscription.html' }, 'Créer un compte'));
    return;
  }
  let categories = [];
  try { categories = (await MB.api('GET', '/api/services')).categories; } catch (e) { zone.append(h('p', { class: 'vide' }, e.message)); return; }
  const tous = categories.flatMap((c) => c.services.map((s) => ({ ...s, famille: c.nom })));
  if (!tous.length) { zone.append(h('p', { class: 'vide' }, 'Les prestations ne sont pas encore publiées. Revenez bientôt !')); return; }

  const selS = h('select', { id: 'service' }, categories.filter((c) => c.services.length).map((c) =>
    h('optgroup', { label: c.nom }, c.services.map((s) => h('option', { value: s.id }, `${s.nom} — ${MB.fcfa(s.prix_fcfa)} (${MB.duree(s.duree_min)})`)))));
  const pre = new URLSearchParams(location.search).get('service');
  if (pre && tous.some((s) => String(s.id) === pre)) selS.value = pre;
  const date = h('input', { id: 'date', type: 'date', min: MB.aujourdhui() });
  const selLieu = h('select', { id: 'lieu' });
  const selVille = h('select', { id: 'ville' }, ctx.cfg.villes.map((v) => h('option', {}, v)));
  const adresse = h('input', { id: 'adresse', maxlength: 300, placeholder: 'Quartier, rue, repère' });
  const adresseBox = h('div', {}, h('label', { for: 'adresse' }, 'Adresse à domicile'), adresse);
  const note = h('textarea', { id: 'note', rows: 2, maxlength: 500 });
  const crenBox = h('div', { class: 'creneaux', role: 'group', 'aria-label': 'Créneaux' });
  const m = h('div', { class: 'msg', role: 'alert' });
  const ok = h('button', { class: 'btn', type: 'submit', style: 'margin-top:14px' }, 'Demander ce rendez-vous');
  let heure = null;

  const service = () => tous.find((s) => String(s.id) === selS.value);
  function majLieux() {
    const s = service();
    const opts = s.lieu === 'les_deux' ? ['salon', 'domicile'] : [s.lieu];
    selLieu.replaceChildren(...opts.map((o) => h('option', { value: o }, MB.LIEU[o])));
    adresseBox.style.display = selLieu.value === 'domicile' ? '' : 'none';
  }
  async function majCreneaux() {
    heure = null; crenBox.replaceChildren();
    if (!date.value) return;
    try {
      const { creneaux } = await MB.api('GET', `/api/disponibilites?date=${date.value}&service_id=${selS.value}`);
      if (!creneaux.length) crenBox.append(h('span', { class: 'petit-texte' }, 'Aucun créneau libre ce jour-là. Essayez une autre date.'));
      for (const c of creneaux) crenBox.append(h('button', { type: 'button', onclick: (e) => {
        heure = c; crenBox.querySelectorAll('button').forEach((b) => b.classList.remove('choisi')); e.currentTarget.classList.add('choisi');
      } }, c));
    } catch (e) { MB.msg(m, 'err', e.message); }
  }
  selS.addEventListener('change', () => { majLieux(); majCreneaux(); });
  selLieu.addEventListener('change', majLieux);
  date.addEventListener('change', majCreneaux);
  majLieux();

  const form = h('form', {},
    h('label', { for: 'service' }, 'Service'), selS,
    h('label', { for: 'date' }, 'Date'), date,
    h('label', {}, 'Heure'), crenBox,
    h('label', { for: 'lieu' }, 'Lieu'), selLieu,
    h('label', { for: 'ville' }, 'Ville'), selVille, adresseBox,
    h('label', { for: 'note' }, 'Précisions (facultatif)'), note, m, ok);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); MB.msg(m, '', '');
    if (!date.value || !heure) return MB.msg(m, 'err', 'Choisissez une date et une heure.');
    try {
      await MB.api('POST', '/api/rendez-vous', { service_id: Number(selS.value), date: date.value, heure, lieu: selLieu.value, ville: selVille.value, adresse: adresse.value, note: note.value });
      const s = service();
      zone.replaceChildren(h('div', { class: 'msg ok' }, 'Demande envoyée ! Mora Beauty confirmera votre rendez-vous.'),
        ctx.cfg.whatsapp ? h('p', {}, h('a', { class: 'btn', rel: 'noopener', href: MB.wa(ctx.cfg.whatsapp, `Bonjour, j’ai demandé un rendez-vous « ${s.nom} » le ${date.value} à ${heure}.`) }, 'Prévenir sur WhatsApp')) : null,
        h('a', { href: '/mes-rendez-vous.html' }, 'Voir mes rendez-vous'));
    } catch (err) { MB.msg(m, 'err', err.message); if (err.status === 409) majCreneaux(); }
  });
  zone.append(form);
})();
