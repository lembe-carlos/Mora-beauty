'use strict';
(async () => {
  await MB.page('accueil');
  const box = document.getElementById('familles');
  try {
    const { categories } = await MB.api('GET', '/api/services');
    for (const c of categories) box.append(MB.h('a', { class: 'carte famille', href: '/services.html#c' + c.id, style: 'text-decoration:none' }, MB.iconeDe(c.nom), MB.h('h3', {}, c.nom)));
  } catch (e) { box.append(MB.h('p', { class: 'vide' }, e.message)); }
})();
