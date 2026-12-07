'use strict';
(async () => {
  await MB.page('connexion');
  const m = document.getElementById('m');
  document.getElementById('f').addEventListener('submit', async (e) => {
    e.preventDefault();
    MB.msg(m, '', '');
    try {
      await MB.api('POST', '/api/auth/inscription', { nom: nom.value, email: email.value, tel: tel.value, mot_de_passe: mdp.value, consentement: consent.checked });
      location.href = '/reserver.html';
    } catch (err) { MB.msg(m, 'err', err.message); }
  });
})();
