'use strict';
// Outils communs : appels API, construction DOM sûre (textContent), en-tête et pied de page.
const MB = {};
MB.fcfa = (n) => new Intl.NumberFormat('fr-FR').format(n) + ' FCFA';
MB.duree = (m) => (m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') : '') : m + ' min');
MB.dateFr = (s) => new Date(s + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
MB.STATUT = { en_attente: 'En attente', confirme: 'Confirmé', termine: 'Terminé', annule: 'Annulé', absent: 'Absente' };
MB.MODE = { especes: 'Espèces', mtn_momo: 'MTN MoMo', orange_money: 'Orange Money' };
MB.LIEU = { salon: 'Au salon', domicile: 'À domicile', les_deux: 'Salon ou domicile' };
MB.aujourdhui = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Douala' }).format(new Date());

MB.api = async (method, url, body) => {
  const opt = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(url, opt); } catch { throw new Error('Connexion impossible. Vérifiez votre réseau.'); }
  let data = {};
  try { data = await r.json(); } catch { /* vide */ }
  if (!r.ok) { const e = new Error(data.erreur || 'Une erreur est survenue.'); e.status = r.status; throw e; }
  return data;
};

MB.h = (tag, attrs, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
};

MB.msg = (box, type, text) => { box.className = 'msg ' + (type || ''); box.textContent = text || ''; };

// Icônes de familles (SVG simples, aux couleurs de la marque via currentColor).
const P = (d) => `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
MB.ICONES = {
  'Soins de peau': P('<circle cx="32" cy="32" r="20"/><path d="M24 28h.01M40 28h.01M24 40c4 5 12 5 16 0"/><path d="M32 8v6M10 20l5 3M54 20l-5 3"/>'),
  'Soins de cheveux': P('<path d="M18 52c-6-14-4-34 14-40 18 6 20 26 14 40"/><path d="M26 22c0 10-2 20-6 30M38 22c0 10 2 20 6 30M32 14v38"/>'),
  Massage: P('<path d="M32 50c-12 0-20-8-20-18 8 0 14 3 20 10 6-7 12-10 20-10 0 10-8 18-20 18z"/><path d="M32 42c-4-8-4-16 0-24 4 8 4 16 0 24z"/>'),
  'Manucure et pédicure': P('<rect x="24" y="30" width="16" height="26" rx="4"/><rect x="28" y="20" width="8" height="10" rx="2"/><path d="M32 20V8M26 10l6-2 6 2"/>'),
};
MB.iconeDe = (nom) => {
  const d = document.createElement('div');
  d.innerHTML = MB.ICONES[nom] || MB.ICONES['Soins de peau']; // chaînes constantes, pas de données utilisateur
  return d.firstChild;
};

// Panier : simple confort par visiteuse, gardé dans le navigateur (le serveur revérifie prix et stock).
MB.panier = {
  lire() { try { const v = JSON.parse(localStorage.getItem('mb_panier') || '[]'); return Array.isArray(v) ? v.filter((l) => Number.isInteger(l.id) && Number.isInteger(l.qte) && l.qte > 0) : []; } catch { return []; } },
  ecrire(l) { try { localStorage.setItem('mb_panier', JSON.stringify(l)); } catch { /* navigation privée */ } },
  nb() { return this.lire().reduce((t, l) => t + l.qte, 0); },
  ajouter(id) { const l = this.lire(); const x = l.find((y) => y.id === id); if (x) x.qte = Math.min(x.qte + 1, 20); else l.push({ id, qte: 1 }); this.ecrire(l); },
  vider() { this.ecrire([]); },
};
MB.CMD = { en_attente_paiement: 'En attente de paiement', payee: 'Payée', expediee: 'Expédiée', livree: 'Livrée', annulee: 'Annulée' };
MB.PAIE = { mtn_momo: 'MTN MoMo', orange_money: 'Orange Money', especes_livraison: 'Espèces à la livraison' };

MB.page = async (actif, { exigeAdmin = false, exigeConnexion = false } = {}) => {
  let user = null;
  try { user = (await MB.api('GET', '/api/moi')).user; } catch { /* hors ligne */ }
  let cfg = { nom: 'Mora Beauty', whatsapp: '', adresse: '', horaires: {}, villes: ['Douala', 'Yaoundé'] };
  try { cfg = await MB.api('GET', '/api/config'); } catch { /* garde défauts */ }
  if ((exigeConnexion || exigeAdmin) && !user) { location.href = '/connexion.html?retour=' + encodeURIComponent(location.pathname); return null; }
  if (exigeAdmin && user.role !== 'admin') { location.href = '/'; return null; }
  const { h } = MB;
  const lien = (href, txt, cle) => h('a', { href, class: cle === actif ? 'actif' : '' }, txt);
  const menu = h('nav', { class: 'menu', 'aria-label': 'Navigation' },
    lien('/', 'Accueil', 'accueil'), lien('/services.html', 'Services', 'services'), lien('/reserver.html', 'Réserver', 'reserver'), lien('/boutique.html', 'Boutique', 'boutique'),
    lien('/panier.html', 'Panier' + (MB.panier.nb() ? ' (' + MB.panier.nb() + ')' : ''), 'panier'));
  if (user && user.role === 'admin') menu.append(lien('/admin.html', 'Espace gérante', 'admin'));
  else if (user) menu.append(lien('/mes-rendez-vous.html', 'Mes rendez-vous', 'rdv'), lien('/mes-commandes.html', 'Mes commandes', 'cmd'));
  if (user) {
    menu.append(h('a', { href: '#', onclick: async (e) => { e.preventDefault(); try { await MB.api('POST', '/api/auth/deconnexion', {}); } catch {} location.href = '/'; } }, 'Déconnexion'));
  } else menu.append(lien('/connexion.html', 'Connexion', 'connexion'), h('a', { href: '/inscription.html', class: 'btn or petit' }, 'Créer un compte'));
  const head = h('header', { class: 'top' }, h('div', { class: 'wrap' },
    h('a', { class: 'marque', href: '/' }, h('img', { src: '/img/logo.jpg', alt: '' }),
      h('span', {}, h('span', { class: 'mora' }, 'Mora'), h('br'), h('span', { class: 'beauty' }, 'Beauty'))), menu));
  const pied = h('footer', {}, h('div', {}, cfg.nom + ' · Sublimez votre beauté · Douala et Yaoundé'),
    cfg.adresse ? h('div', {}, cfg.adresse) : null,
    cfg.whatsapp ? h('div', {}, h('a', { href: 'https://wa.me/' + cfg.whatsapp, rel: 'noopener' }, 'Nous écrire sur WhatsApp')) : null);
  document.body.prepend(head);
  document.body.append(pied);
  return { user, cfg };
};

// Lien WhatsApp gratuit (wa.me) avec un message prérempli.
MB.wa = (numero, texte) => {
  const n = String(numero || '').replace(/\D/g, '');
  return 'https://wa.me/' + n + '?text=' + encodeURIComponent(texte);
};

// Numéro camerounais à 9 chiffres (6XXXXXXXX) -> format international 237...
MB.telIntl = (t) => { const d = String(t || '').replace(/\D/g, ''); return d.length === 9 ? '237' + d : d; };
