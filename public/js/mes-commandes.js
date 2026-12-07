'use strict';
(async () => {
  const ctx = await MB.page('cmd', { exigeConnexion: true });
  if (!ctx) return;
  const box = document.getElementById('liste');
  async function charger() {
    box.replaceChildren();
    try {
      const { commandes } = await MB.api('GET', '/api/mes-commandes');
      if (!commandes.length) box.append(MB.h('p', { class: 'vide' }, 'Aucune commande pour le moment.'));
      for (const c of commandes) {
        const m = MB.h('div', { class: 'msg', role: 'alert' });
        box.append(MB.h('div', { class: 'carte', style: 'margin-bottom:12px' },
          MB.h('strong', {}, 'Commande n° ' + c.id), ' ', MB.h('span', { class: 'badge ' + (c.statut === 'annulee' ? 'annule' : c.statut === 'en_attente_paiement' ? 'en_attente' : 'termine') }, MB.CMD[c.statut]),
          MB.h('ul', {}, c.lignes.map((l) => MB.h('li', {}, `${l.qte} × ${l.nom} — ${MB.fcfa(l.prix_fcfa * l.qte)}`))),
          MB.h('div', { class: 'petit-texte' }, `Total ${MB.fcfa(c.total)} (livraison ${MB.fcfa(c.frais_livraison)}) · ${MB.PAIE[c.mode_paiement]} · ${c.ville}, ${c.adresse}`),
          c.statut === 'en_attente_paiement' ? MB.h('button', { class: 'btn contour petit', style: 'margin-top:8px', onclick: async () => {
            if (!confirm('Annuler cette commande ?')) return;
            try { await MB.api('POST', `/api/commandes/${c.id}/annuler`, {}); charger(); } catch (e) { MB.msg(m, 'err', e.message); } } }, 'Annuler') : null, m));
      }
    } catch (e) { box.append(MB.h('p', { class: 'vide' }, e.message)); }
  }
  charger();
})();
