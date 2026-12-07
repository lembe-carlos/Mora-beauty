'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { creer } = require('../storage');
const { versPg } = require('../db');

test('placeholders ? convertis en $1, $2 pour PostgreSQL', () => {
  assert.strictEqual(versPg('SELECT * FROM t WHERE a = ? AND b IN (?, ?)'), 'SELECT * FROM t WHERE a = $1 AND b IN ($2, $3)');
});

test('Supabase Storage : bucket, envoi, URL publique, suppression', async () => {
  const vus = [];
  const srv = http.createServer((req, res) => {
    const morceaux = [];
    req.on('data', (c) => morceaux.push(c));
    req.on('end', () => { vus.push({ m: req.method, u: req.url, auth: req.headers.authorization, ct: req.headers['content-type'], n: Buffer.concat(morceaux).length }); res.writeHead(200); res.end('{}'); });
  });
  await new Promise((r) => srv.listen(0, r));
  const url = 'http://localhost:' + srv.address().port;
  const s = creer({ supabaseUrl: url + '/', cleService: 'CLE', log: () => {} });
  assert.strictEqual(s.mode, 'supabase');
  await s.preparer();
  const pub = await s.enregistrer('p1-abc.png', Buffer.alloc(10), 'png');
  assert.strictEqual(pub, `${url}/storage/v1/object/public/produits/p1-abc.png`);
  await s.supprimer(pub);
  await s.supprimer(`${url}/storage/v1/object/public/produits/../secret`); // refusé
  assert.deepStrictEqual(vus.map((v) => v.m + ' ' + v.u), ['POST /storage/v1/bucket', 'POST /storage/v1/object/produits/p1-abc.png', 'DELETE /storage/v1/object/produits/p1-abc.png']);
  assert.ok(vus.every((v) => v.auth === 'Bearer CLE'));
  assert.strictEqual(vus[1].ct, 'image/png');
  srv.close();
});
