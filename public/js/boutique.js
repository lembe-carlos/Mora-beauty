'use strict';
(async () => {
  await MB.page('boutique');
  const box = document.getElementById('liste');
  try {
    const { produits } = await MB.api('GET', '/api/produits');
    if (!produits.length) box.append(MB.h('p', { class: 'vide' }, 'Les produits seront bientôt disponibles.'));
    for (const p of produits) {
      const m = MB.h('div', { class: 'petit-texte', role: 'status' });
      box.append(MB.h('div', { class: 'carte produit' },
        p.image ? MB.h('img', { src: p.image, alt: p.nom, loading: 'lazy' }) : MB.h('div', { class: 'sans-image' }, 'Photo à venir'),
        MB.h('strong', {}, p.nom), p.description ? MB.h('div', { class: 'desc' }, p.description) : null,
        MB.h('div', { class: 'prix' }, MB.fcfa(p.prix_fcfa)),
        p.stock > 0 ? MB.h('button', { class: 'btn petit', style: 'margin-top:8px', onclick: () => { MB.panier.ajouter(p.id); m.textContent = 'Ajouté au panier.'; } }, 'Ajouter au panier')
          : MB.h('div', { class: 'petit-texte' }, 'Épuisé'), m));
    }
  } catch (e) { box.append(MB.h('p', { class: 'vide' }, e.message)); }
})();
