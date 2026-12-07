'use strict';
(async () => {
  await MB.page('services');
  const box = document.getElementById('liste');
  try {
    const { categories } = await MB.api('GET', '/api/services');
    for (const c of categories) {
      const carte = MB.h('section', { class: 'carte', id: 'c' + c.id, style: 'margin-bottom:16px' }, MB.h('h2', {}, c.nom));
      if (!c.services.length) carte.append(MB.h('p', { class: 'petit-texte' }, 'Les prestations de cette famille seront bientôt publiées.'));
      for (const s of c.services) carte.append(MB.h('div', { class: 'service' },
        MB.h('div', {}, MB.h('strong', {}, s.nom), s.description ? MB.h('div', { class: 'desc' }, s.description) : null,
          MB.h('div', { class: 'desc' }, MB.duree(s.duree_min) + ' · ' + MB.LIEU[s.lieu])),
        MB.h('div', {}, MB.h('div', { class: 'prix' }, MB.fcfa(s.prix_fcfa)),
          MB.h('a', { class: 'btn petit', href: '/reserver.html?service=' + s.id }, 'Réserver'))));
      box.append(carte);
    }
  } catch (e) { box.append(MB.h('p', { class: 'vide' }, e.message)); }
})();
