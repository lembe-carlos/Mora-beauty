'use strict';
(async () => {
  await MB.page('connexion');
  const m = document.getElementById('m');
  document.getElementById('f').addEventListener('submit', async (e) => {
    e.preventDefault();
    MB.msg(m, '', '');
    try {
      const { user } = await MB.api('POST', '/api/auth/connexion', { email: email.value, mot_de_passe: mdp.value });
      const retour = new URLSearchParams(location.search).get('retour');
      location.href = retour && /^\/[a-z0-9\-.]*$/i.test(retour) ? retour : user.role === 'admin' ? '/admin.html' : '/mes-rendez-vous.html';
    } catch (err) { MB.msg(m, 'err', err.message); }
  });
})();
