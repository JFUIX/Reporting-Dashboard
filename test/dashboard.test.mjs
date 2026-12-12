import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { httpsRequest } from './request.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDashboard } from '../server.mjs';
import { digest, open, seal, sha256, validateSnapshot } from '../scripts/snapshot.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixture.json', import.meta.url)));
const credential = 'development-test-credential';
const authorization = 'Basic ' + Buffer.from('viewer:' + credential).toString('base64');
const config = { credentials: {viewer: sha256(credential)}, projectId: fixture.project.id };
const keys = generateKeyPairSync('ed25519');
const privateKey = keys.privateKey.export({format:'pem',type:'pkcs8'});
const publicKey = keys.publicKey.export({format:'pem',type:'spki'});

async function directory(t) {
  const result = await mkdtemp(join(tmpdir(),'seo-dashboard-test-'));
  t.after(() => rm(result, {recursive:true,force:true}));
  return result;
}
async function write(path, value) {
  await writeFile(path, JSON.stringify(value));
  return path;
}
const payload = (snapshot, priorHash = null) => ({snapshot, priorHash, recordHash: sha256('record'), approvedAt: '2026-01-12T12:00:00Z'});
const cli = (...args) => execFileSync(process.execPath, ['scripts/sync.mjs', ...args], {encoding:'utf8', stdio:['ignore','pipe','pipe']});

test('rejects malformed schemas, incompatible dates, contradictory counts and private fields', () => {
  assert.equal(validateSnapshot(fixture, {id:'example-client', total:2, alphabet:'A'}), fixture);
  assert.throws(() => validateSnapshot({...fixture, credentials:'secret'}), /Invalid snapshot/);
  assert.throws(() => validateSnapshot({...fixture, verification:{at:'2026-02-30',precision:'day'}}), /Invalid verification date/);
  const edited = structuredClone(fixture);
  edited.keywords.markets[0].positioned = 2;
  assert.throws(() => validateSnapshot(edited), /Invalid keywords/);
  edited.keywords.markets[0].positioned = 1;
  edited.reports[0].previous = {start:'2026-01-03',end:'2026-01-09',metrics:edited.reports[0].metrics};
  assert.throws(() => validateSnapshot(edited), /comparison periods/);
  edited.reports[0].previous = null;
  edited.issues[0].next = 'See https://example.test/private';
  assert.throws(() => validateSnapshot(edited), /issues/);
});

test('requires actual TLS, authenticates every route and serves only display data', async t => {
  const root = await directory(t);
  const certPath = join(root,'cert.pem');
  const keyPath = join(root,'tls.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',keyPath,'-out',certPath],{stdio:'ignore'});
  const tls = {cert:await readFile(certPath),key:await readFile(keyPath)};
  const snapshotPath = await write(join(root,'live.json'),seal(payload(fixture),privateKey));
  await assert.rejects(createDashboard({...config,snapshotPath,publicKey}), /requires.*HTTPS/);
  const server = await createDashboard({...config,snapshotPath,publicKey,tls});
  t.after(() => server.close());
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const request = (path, headers = {}, method = 'GET') => httpsRequest(server.address().port, path, tls.cert, headers, method);
  for (const route of ['/','/snapshot.json','/style.css','/app.js']) {
    assert.equal((await request(route)).status,401);
    assert.equal((await request(route,{Authorization:'Basic dmlld2VyOndyb25n'})).status,401);
    const response = await request(route,{Authorization:authorization});
    assert.equal(response.status,200);
    assert.equal(response.headers['cache-control'],'private, no-store');
    assert.ok(response.headers['strict-transport-security']);
  }
  const headers = {Authorization:authorization};
  const json = await request('/snapshot.json',headers);
  assert.deepEqual(JSON.parse(json.body),fixture);
  assert.equal((await request('/snapshot.json',headers,'HEAD')).body,'');
  assert.equal((await request('/snapshot.json',headers,'POST')).status,405);
  for (const route of ['/server.mjs','/data/example.json','/.git/config','/%2e%2e/server.mjs']) {
    assert.equal((await request(route,headers)).status,404);
  }
  const tampered = seal(payload(fixture),privateKey);
  tampered.payload.snapshot = {...fixture,assessment:{title:'Tampered',summary:'Invalid signature'}};
  await write(snapshotPath,tampered);
  assert.equal((await request('/snapshot.json',headers)).status,503);
  const later = {...fixture,assessment:{title:'New assessment',summary:'A verified update.'}};
  await write(snapshotPath,seal(payload(later),privateKey));
  assert.equal(JSON.parse((await request('/snapshot.json',headers)).body).assessment.title,'New assessment');
});

test('requires register excerpts before signing, publishes atomically, rejects stale data', async t => {
  const root = await directory(t);
  const candidate = await write(join(root,'candidate.json'),fixture);
  const record = join(root,'register.md');
  const review = join(root,'review.json');
  const incoming = join(root,'incoming.json');
  const live = join(root,'live.json');
  const priv = join(root,'private.pem');
  const pub = join(root,'public.pem');
  const excerpt = 'Verified test data for the fixture.';
  await Promise.all([writeFile(record,excerpt),writeFile(priv,privateKey),writeFile(pub,publicKey)]);
  const draft = JSON.parse(cli('review',candidate,record));
  assert.ok(Object.hasOwn(draft.excerpts,'task:A01'));
  assert.throws(() => cli('approve',candidate,record,review,priv,incoming));
  for (const key of Object.keys(draft.excerpts)) draft.excerpts[key] = excerpt;
  draft.approved = true;
  await write(review,draft);
  await writeFile(record,'Wrong record revision.');
  assert.throws(() => cli('approve',candidate,record,review,priv,incoming), /do not match/);
  await writeFile(record,excerpt);
  cli('approve',candidate,record,review,priv,incoming);
  cli('publish',incoming,live,pub,fixture.project.id);
  assert.match(cli('publish',incoming,live,pub,fixture.project.id),/already current/);
  const first = JSON.parse(await readFile(live));
  const replacement = {...fixture,assessment:{title:'Later checkpoint',summary:'Documented later.'}};
  const updated = await write(join(root,'updated.json'),seal(payload(replacement,digest(first)),privateKey));
  cli('publish',updated,live,pub,fixture.project.id);
  assert.throws(() => cli('publish',incoming,live,pub,fixture.project.id), /Stale/);
  assert.equal(open(JSON.parse(await readFile(live)),publicKey,config).assessment.title,'Later checkpoint');
});

test('the uncompressed frontend stays below 50 KB', async () => {
  const files = await Promise.all(['index.html','style.css','app.js'].map(name => readFile(new URL('../public/'+name,import.meta.url))));
  const bytes = files.reduce((total, file) => total + file.length, 0);
  assert.ok(bytes < 50_000, bytes + ' bytes');
  assert.doesNotMatch(files[0].toString(),/(?:src|href)="https?:\/\//i);
});

test('private Pages refuses public repositories and packages only a verified display snapshot', async t => {
  const { assertPrivatePages, buildPages } = await import('../scripts/private-pages.mjs');
  const repository = {owner:{type:'Organization'},visibility:'private'};
  const pages = {public:false,https_enforced:true,html_url:'https://private-sample.pages.github.io/'};
  assert.doesNotThrow(() => assertPrivatePages(repository,pages));
  assert.throws(() => assertPrivatePages({ ...repository, visibility:'public' },pages));
  assert.throws(() => assertPrivatePages(repository,{...pages,public:true}));
  assert.throws(() => assertPrivatePages(repository,{...pages,html_url:'https://custom.example/'}));
  const root = await directory(t);
  const destination = join(root,'release');
  const envelope = seal(payload(fixture),privateKey);
  await assert.rejects(buildPages({...envelope,signature:'invalid'},publicKey,fixture.project.id,destination),/signature/);
  await buildPages(envelope,publicKey,fixture.project.id,destination);
  assert.deepEqual(JSON.parse(await readFile(join(destination,'snapshot.json'))),fixture);
  await assert.rejects(readFile(join(destination,'server.mjs')), {code:'ENOENT'});
});

test('preserves authoritative section totals without inferring row states', () => {
  const snapshot = structuredClone(fixture);
  const section = snapshot.phases[0].sections[0];
  section.tasks[0].status = 'unconfirmed';
  section.tasks[1].status = 'unconfirmed';
  assert.throws(() => validateSnapshot(snapshot), /requires a verifiedCount/);
  section.verifiedCount = 1;
  assert.equal(validateSnapshot(snapshot).phases[0].sections[0].verifiedCount,1);
  section.verifiedCount = 3;
  assert.throws(() => validateSnapshot(snapshot), /conflicts with row statuses/);
  section.tasks[0].status = 'verified';
  section.verifiedCount = 0;
  assert.throws(() => validateSnapshot(snapshot), /conflicts with row statuses/);
});

test('offline preview carries the same data and runs without external assets', async t => {
  const { exportPreview } = await import('../scripts/offline-preview.mjs');
  const root = await directory(t);
  const input = await write(join(root,'candidate.json'),fixture);
  const output = join(root,'preview.html');
  await exportPreview(input,output);
  const html = await readFile(output,'utf8');
  const data = html.match(/<script id="report-data" type="application\/json">([^]*?)<\/script>/);
  assert.deepEqual(JSON.parse(data[1]),fixture);
  assert.doesNotMatch(html,/src="\/app\.js"|href="\/style\.css"|fetch\('\/snapshot\.json'/);
  assert.match(html,/render\(JSON.parse\(document.getElementById\('report-data'\)/);
  assert.ok(Buffer.byteLength(html)<50_000);
});
