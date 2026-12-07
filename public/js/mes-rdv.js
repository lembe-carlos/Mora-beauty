'use strict';
(async () => {
  const ctx = await MB.page('rdv', { exigeConnexion: true });
  if (!ctx) return;
  const box = document.getElementById('liste');
  async function charger() {
    box.replaceChildren();
    try {
      const { rendez_vous } = await MB.api('GET', '/api/mes-rendez-vous');
      if (!rendez_vous.length) box.append(MB.h('p', { class: 'vide' }, 'Vous n’avez pas encore de rendez-vous.'));
      for (const r of rendez_vous) {
        const actif = ['en_attente', 'confirme'].includes(r.statut);
        const m = MB.h('div', { class: 'msg', role: 'alert' });
        box.append(MB.h('div', { class: 'carte', style: 'margin-bottom:12px' },
          MB.h('div', {}, MB.h('strong', {}, r.service_nom), ' ', MB.h('span', { class: 'badge ' + r.statut }, MB.STATUT[r.statut])),
          MB.h('div', {}, MB.dateFr(r.date) + ' à ' + r.heure + ' · ' + MB.duree(r.duree_min)),
          MB.h('div', { class: 'petit-texte' }, (r.lieu === 'domicile' ? 'À domicile : ' + r.adresse + ', ' : 'Au salon, ') + r.ville + ' · ' + MB.fcfa(r.prix_fcfa)),
          actif ? MB.h('button', { class: 'btn contour petit', style: 'margin-top:8px', onclick: async () => {
            if (!confirm('Annuler ce rendez-vous ?')) return;
            try { await MB.api('POST', `/api/rendez-vous/${r.id}/annuler`, {}); charger(); } catch (e) { MB.msg(m, 'err', e.message); }
          } }, 'Annuler') : null, m));
      }
    } catch (e) { box.append(MB.h('p', { class: 'vide' }, e.message)); }
  }
  charger();
})();
