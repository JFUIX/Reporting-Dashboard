import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer as createHttp } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { open, readJson, revline, sha256, validateSnapshot } from './scripts/snapshot.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']]
]);

export async function createDashboard({ credentials, projectId, snapshotPath, publicKey, tls, dev = false }) {
  const entries = Object.entries(credentials ?? {});
  if (!entries.length || entries.length > 100 || !entries.every(([name, hash]) =>
    /^[A-Za-z0-9._@-]{1,80}$/.test(name) && typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))) {
    throw new Error('Configure client credentials using generated account hashes.');
  }
  if (!projectId || !snapshotPath || (!dev && (!tls?.key || !tls?.cert || !publicKey))) {
    throw new Error('Production requires a project ID, signed snapshot, verification key and HTTPS certificate.');
  }
  if (dev && tls) throw new Error('Use production mode for HTTPS.');
  const accounts = new Map(entries.map(([name, hash]) => [name, Buffer.from(hash,'hex')]));
  const dummy = Buffer.alloc(32);
  const expected = projectId === revline.id ? revline : {id: projectId};
  const files = new Map();
  for (const [route, [name, mime]] of assets) {
    const raw = await readFile(new URL('./public/' + name, import.meta.url));
    files.set(route, { mime, raw, gzip: gzipSync(raw) });
  }
  let snapshotCache;
  async function getSnapshot() {
    const file = await readFile(snapshotPath);
    if (file.length > 256_000) throw new Error('Snapshot too large.');
    if (snapshotCache?.file.equals(file)) return snapshotCache;
    const input = JSON.parse(file);
    const snapshot = dev ? validateSnapshot(input, expected) : open(input, publicKey, expected);
    const raw = Buffer.from(JSON.stringify(snapshot));
    snapshotCache = { file, mime: 'application/json', raw, gzip: gzipSync(raw) };
    return snapshotCache;
  }
  await getSnapshot();

  function authenticated(header) {
    const match = /^Basic ([A-Za-z0-9+/=]{1,512})$/i.exec(header ?? '');
    if (!match) return false;
    const text = Buffer.from(match[1], 'base64').toString('utf8');
    const colon = text.indexOf(':');
    if (colon <= 0) return false;
    const expected = accounts.get(text.slice(0, colon));
    const check = Buffer.from(sha256(text.slice(colon + 1)), 'hex');
    return timingSafeEqual(check, expected ?? dummy) && Boolean(expected);
  }
  async function handle(request, response) {
    response.setHeader('Cache-Control','private, no-store');
    response.setHeader('X-Robots-Tag','noindex, nofollow');
    response.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    response.setHeader('X-Content-Type-Options','nosniff');
    response.setHeader('Referrer-Policy','no-referrer');
    if (!dev) response.setHeader('Strict-Transport-Security','max-age=31536000');
    if (!authenticated(request.headers.authorization)) {
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="SEO dashboard", charset="UTF-8"' }).end();
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const pathname = request.url.split('?')[0];
    try {
      const asset = pathname === '/snapshot.json' ? await getSnapshot() : files.get(pathname);
      if (!asset) return response.writeHead(404).end();
      const compressed = /(?:^|,)\s*gzip\s*(?:,|;\s*q=(?:1(?:\.0+)?|0\.0*[1-9]\d*)\s*(?:,|$)|$)/i.test(request.headers['accept-encoding'] ?? '');
      const body = compressed ? asset.gzip : asset.raw;
      response.setHeader('Content-Type', asset.mime + '; charset=utf-8');
      response.setHeader('Content-Length', body.length);
      response.setHeader('Vary', 'Accept-Encoding');
      if (compressed) response.setHeader('Content-Encoding', 'gzip');
      response.writeHead(200).end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(503).end();
    }
  }
  const opts = { maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: 15_000, keepAliveTimeout: 5_000 };
  const server = dev ? createHttp(opts, handle) : createHttps({ ...opts, ...tls, minVersion:'TLSv1.2' }, handle);
  server.maxRequestsPerSocket = 100;
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const env = process.env;
  const dev = env.DASHBOARD_DEV === '1';
  const host = dev ? '127.0.0.1' : env.DASHBOARD_HOST || '0.0.0.0';
  const port = Number(env.DASHBOARD_PORT || (dev ? '8080' : '8443'));
  const publicKey = dev ? undefined : await readFile(env.DASHBOARD_PUBLIC_KEY_FILE);
  const tls = dev ? undefined : { key: await readFile(env.DASHBOARD_TLS_KEY_FILE), cert: await readFile(env.DASHBOARD_TLS_CERT_FILE) };
  const server = await createDashboard({ credentials: await readJson(env.DASHBOARD_ACCOUNTS_FILE),
    projectId: env.DASHBOARD_PROJECT_ID, snapshotPath: env.DASHBOARD_SNAPSHOT_FILE, publicKey, tls, dev });
  server.listen(port, host, () => console.log('Dashboard listening on ' + host + ':' + server.address().port));
}
