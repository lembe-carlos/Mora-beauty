'use strict';
// Moteur de TEST uniquement : exécute le SQL de l'application sur un vrai PostgreSQL via une session psql.
// Il sert à vérifier le dialecte PostgreSQL (schéma, requêtes, ON CONFLICT, RETURNING, bigint...) sans le pilote « pg ».
// Cible : "hote:port:base" (hote = dossier du socket ou nom d'hôte).
const { spawn } = require('node:child_process');
const { SCHEMA_PG } = require('../db');

const FIN = '@@FIN@@';
const litteral = (v) => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('nombre invalide'); return String(v); }
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return `'${String(v).replace(/'/g, "''")}'`;
};
const inline = (sql, params) => { let i = 0; return sql.replace(/\?/g, () => litteral(params[i++])); };

async function creer(cible) {
  const [hote, port, base] = cible.split(':');
  const p = spawn('psql', ['-X', '-q', '-A', '-t', '-h', hote, '-p', port, '-U', 'postgres', base], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '', attente = null;
  const verifier = () => {
    if (!attente || !out.includes(FIN + '\n') || !err.includes(FIN + '\n')) return;
    const sortie = out.slice(0, out.indexOf(FIN)).trim();
    const erreurs = err.slice(0, err.indexOf(FIN)).split('\n').filter((l) => /^(psql:.*)?ERROR:/.test(l) || l.startsWith('ERROR:'));
    out = out.slice(out.indexOf(FIN) + FIN.length + 1); err = err.slice(err.indexOf(FIN) + FIN.length + 1);
    const a = attente; attente = null;
    if (erreurs.length) a.reject(Object.assign(new Error(erreurs[0].replace(/^(psql:\S+ )?ERROR:\s*/, '')), { pg: true }));
    else a.resolve(sortie);
  };
  p.stdout.on('data', (d) => { out += d; verifier(); });
  p.stderr.on('data', (d) => { err += d; verifier(); });
  const envoyer = (texte) => new Promise((resolve, reject) => { attente = { resolve, reject }; p.stdin.write(`${texte}\n\\echo ${FIN}\n\\warn ${FIN}\n`); });
  let file = Promise.resolve();
  const exclusif = (fn) => { const r = file.then(fn); file = r.catch(() => {}); return r; };

  async function requete(sql, params = []) {
    const s = inline(sql, params).trim().replace(/;\s*$/, '');
    if (/^(SELECT|WITH)\b/i.test(s) && !/^WITH\b[\s\S]*\b(INSERT|UPDATE|DELETE)\b/i.test(s)) {
      const r = await envoyer(`SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) FROM (${s}) t;`);
      return { rows: JSON.parse(r), changes: 0 };
    }
    if (/\bRETURNING\b/i.test(s)) {
      const r = await envoyer(`WITH r AS (${s}) SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) FROM r;`);
      const rows = JSON.parse(r);
      return { rows, changes: rows.length };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK|SELECT pg_advisory)/i.test(s)) { await envoyer(s + ';'); return { rows: [], changes: 0 }; }
    const r = await envoyer(`WITH r AS (${s} RETURNING 1) SELECT count(*) FROM r;`);
    return { rows: [], changes: Number(r) };
  }
  const direct = { dialecte: 'pg', query: requete, lock: (cle) => requete('SELECT pg_advisory_xact_lock(?)', [cle]) };
  await envoyer('SET client_min_messages = warning; DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await envoyer(SCHEMA_PG);
  return {
    dialecte: 'pg',
    query: (sql, params) => exclusif(() => requete(sql, params)),
    tx: (fn) => exclusif(async () => {
      await requete('BEGIN');
      try { const r = await fn(direct); await requete('COMMIT'); return r; } catch (e) { await requete('ROLLBACK'); throw e; }
    }),
    close: () => { p.stdin.end(); },
  };
}
module.exports = { creer };
