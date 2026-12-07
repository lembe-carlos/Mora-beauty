'use strict';
(async () => {
  const ctx = await MB.page('panier');
  const { h } = MB; const zone = document.getElementById('zone');
  let produits = [];
  try { produits = (await MB.api('GET', '/api/produits')).produits; } catch (e) { zone.append(h('p', { class: 'vide' }, e.message)); return; }
  function rendre() {
    zone.replaceChildren();
    const lignes = MB.panier.lire().map((l) => ({ ...l, p: produits.find((p) => p.id === l.id) })).filter((l) => l.p);
    MB.panier.ecrire(lignes.map(({ id, qte }) => ({ id, qte })));
    if (!lignes.length) { zone.append(h('p', { class: 'vide' }, 'Votre panier est vide.'), h('a', { class: 'btn', href: '/boutique.html' }, 'Voir la boutique')); return; }
    const sous = lignes.reduce((t, l) => t + l.p.prix_fcfa * l.qte, 0), frais = ctx.cfg.frais_livraison || 0;
    zone.append(...lignes.map((l) => h('div', { class: 'service' },
      h('div', {}, h('strong', {}, l.p.nom), h('div', { class: 'desc' }, MB.fcfa(l.p.prix_fcfa))),
      h('div', { class: 'qte' }, h('input', { type: 'number', min: 1, max: Math.min(20, l.p.stock), value: l.qte, 'aria-label': 'Quantité ' + l.p.nom, onchange: (e) => {
        const v = Math.max(1, Math.min(Number(e.target.value) || 1, l.p.stock, 20)); MB.panier.ecrire(MB.panier.lire().map((x) => x.id === l.id ? { ...x, qte: v } : x)); rendre(); } }),
        h('button', { class: 'btn contour petit', onclick: () => { MB.panier.ecrire(MB.panier.lire().filter((x) => x.id !== l.id)); rendre(); } }, 'Retirer')))),
      h('p', {}, 'Sous-total : ', h('strong', {}, MB.fcfa(sous)), h('br'), 'Livraison : ', MB.fcfa(frais), h('br'), 'Total : ', h('strong', { class: 'prix' }, MB.fcfa(sous + frais))));
    if (!ctx.user) { zone.append(h('p', {}, 'Connectez-vous pour commander.'), h('a', { class: 'btn', href: '/connexion.html?retour=/panier.html' }, 'Me connecter'), ' ', h('a', { class: 'btn contour', href: '/inscription.html' }, 'Créer un compte')); return; }
    const tel = h('input', { type: 'tel', value: ctx.user.tel || '' }), ville = h('select', {}, ctx.cfg.villes.map((v) => h('option', {}, v)));
    const adr = h('input', { maxlength: 300, placeholder: 'Quartier, rue, repère' }), note = h('textarea', { rows: 2, maxlength: 500 });
    const modes = [['mtn_momo', 'MTN MoMo', ctx.cfg.numero_mtn], ['orange_money', 'Orange Money', ctx.cfg.numero_orange], ['especes_livraison', 'Espèces à la livraison', '']];
    const mode = h('select', {}, modes.map(([k, v]) => h('option', { value: k }, v)));
    const consigne = h('div', { class: 'petit-texte' }); const ref = h('input', { maxlength: 60, placeholder: 'Référence de la transaction (facultatif)' });
    const refBox = h('div', {}, h('label', {}, 'Référence de paiement'), ref);
    const maj = () => { const x = modes.find((m) => m[0] === mode.value); refBox.style.display = x[2] !== '' || x[0] === 'especes_livraison' ? (x[0] === 'especes_livraison' ? 'none' : '') : '';
      consigne.textContent = x[0] === 'especes_livraison' ? 'Vous payez à la réception.' : x[2] ? `Envoyez ${MB.fcfa(sous + frais)} au ${x[2]} (${x[1]}), puis indiquez la référence reçue. Votre commande sera validée après vérification.` : `Le numéro ${x[1]} n’est pas encore renseigné : choisissez un autre mode ou contactez le salon.`; };
    mode.addEventListener('change', maj); maj();
    const m = h('div', { class: 'msg', role: 'alert' });
    const f = h('form', { class: 'carte' }, h('h2', {}, 'Livraison et paiement'), h('label', {}, 'Téléphone'), tel, h('label', {}, 'Ville'), ville, h('label', {}, 'Adresse de livraison'), adr,
      h('label', {}, 'Mode de paiement'), mode, consigne, refBox, h('label', {}, 'Précisions (facultatif)'), note, m, h('button', { class: 'btn', type: 'submit', style: 'margin-top:12px' }, 'Passer la commande'));
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); MB.msg(m, '', '');
      try {
        const r = await MB.api('POST', '/api/commandes', { lignes: lignes.map((l) => ({ product_id: l.id, qte: l.qte })), mode_paiement: mode.value, reference_paiement: ref.value, tel: tel.value, ville: ville.value, adresse: adr.value, note: note.value });
        MB.panier.vider();
        zone.replaceChildren(h('div', { class: 'msg ok' }, `Commande n° ${r.id} enregistrée (${MB.fcfa(r.total)}).`),
          ctx.cfg.whatsapp ? h('p', {}, h('a', { class: 'btn', rel: 'noopener', href: MB.wa(ctx.cfg.whatsapp, `Bonjour, je viens de passer la commande n° ${r.id} (${MB.fcfa(r.total)}).`) }, 'Prévenir sur WhatsApp')) : null,
          h('a', { href: '/mes-commandes.html' }, 'Suivre mes commandes'));
      } catch (err) { MB.msg(m, 'err', err.message); }
    });
    zone.append(f);
  }
  rendre();
})();
