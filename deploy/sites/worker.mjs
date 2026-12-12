const snapshotQuery = 'SELECT body, digest, verified_at FROM dashboard_snapshot WHERE id = 1';
const maxBytes = 64_000;
const securityHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer'
};

function reply(status, body = null, headers) {
  return new Response(body, {status, headers: {...securityHeaders, ...headers}});
}

function authorized(request, key) {
  const supplied = request.headers.get('X-Revline-Publisher-Key') ?? '';
  if (!/^[a-f0-9]{64}$/.test(key ?? '') || supplied.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= supplied.charCodeAt(i) ^ key.charCodeAt(i);
  return diff === 0;
}

async function readCandidate(request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let size = 0;
  let body = '';
  for (;;) {
    const {value, done} = await reader.read();
    if (done) return JSON.parse(body + decoder.decode());
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value,{stream:true});
  }
}

async function digest(body) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
  return Array.from(new Uint8Array(bytes),byte => byte.toString(16).padStart(2,'0')).join('');
}

async function publish(request, env) {
  if (!authorized(request,env.REVLINE_PUBLISHER_KEY)) return reply(403);
  const precondition = request.headers.get('If-Match');
  if (!precondition) return reply(428);
  let data;
  try {
    data = validateSnapshot(await readCandidate(request),revline);
  } catch {
    return reply(422);
  }
  const body = JSON.stringify(data);
  const nextDigest = await digest(body);
  const nextVerified = Date.parse(data.verification.at);
  const prior = await env.DB.prepare(snapshotQuery).first();
  if ('"' + (prior?.digest ?? 'empty') + '"' !== precondition) return reply(412);
  if (prior && nextVerified < prior.verified_at) return reply(409);
  if (prior?.digest === nextDigest) return reply(204,null,{ETag:precondition});
  const result = prior
    ? await env.DB.prepare('UPDATE dashboard_snapshot SET body = ?, digest = ?, verified_at = ? WHERE id = 1 AND digest = ?')
      .bind(body,nextDigest,nextVerified,prior.digest).run()
    : await env.DB.prepare('INSERT OR IGNORE INTO dashboard_snapshot (id, body, digest, verified_at) VALUES (1, ?, ?, ?)')
      .bind(body,nextDigest,nextVerified).run();
  if (result.meta.changes !== 1) return reply(412);
  return reply(204,null,{ETag:'"' + nextDigest + '"'});
}

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (pathname === '/internal/snapshot' && request.method === 'PUT') return publish(request,env);
    if (!['GET','HEAD'].includes(request.method)) return reply(405,null,{Allow:'GET, HEAD'});
    if (pathname === '/snapshot.json') {
      const stored = await env.DB.prepare(snapshotQuery).first();
      if (!stored) return reply(404,null,{ETag:'"empty"'});
      return reply(200,request.method === 'HEAD' ? null : stored.body,{
        'Content-Type':'application/json; charset=utf-8',
        ETag:'"' + stored.digest + '"'
      });
    }
    if (!Object.hasOwn(assets,pathname)) return reply(404);
    const [type,body] = assets[pathname];
    return reply(200,request.method === 'HEAD' ? null : body,{'Content-Type':type + '; charset=utf-8'});
  }
};
