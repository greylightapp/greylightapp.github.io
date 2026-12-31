/* Greylight's file service. Runs free on Cloudflare in front of the website.
   /files/...    a file from Greylight's private storage. Only links signed by the backend work.
   /content.js   the words, services and pictures chosen in the private website
   /m/...        pictures and films of the website
   /refresh      reads the website content again after someone presses Publish
   /media/*.mp4  films in the way iPhones need them (in parts) */
const B2 = 'https://s3.us-east-005.backblazeb2.com/greylight-company-files/';
const API = 'https://script.google.com/macros/s/AKfycbz3_qCoEnNb_8BYr2FlstGRGfoblQM9sDWwECHxM8W_ZXtmfqJfFDFkiTZl4h0_B8_e/exec';
const say = (t, c) => new Response(t, {status: c, headers: {'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store'}});

async function files(q, u, ctx) {
 const key = u.pathname.slice(7), read = q.method === 'GET' || q.method === 'HEAD';
 if (!/^(e\/[0-9a-f]{12}|site)\/[0-9a-f]{16}\/(t\.jpg|v\.jpg|file(\.[a-z0-9]{1,8})?)$/.test(key) || !u.searchParams.has('X-Amz-Signature')) return say('This link is not right. Open the page again.', 404);
 if (q.method === 'PUT') {
  if (q.headers.get('origin') && q.headers.get('origin') !== u.origin) return say('Not allowed', 403);
  const n = Number(q.headers.get('content-length')), pipe = new FixedLengthStream(n), sent = q.body.pipeTo(pipe.writable), h = q.headers.get('content-type');
  const r = await fetch(B2 + key + u.search, {method: 'PUT', body: pipe.readable, headers: h ? {'content-type': h} : {}}); await sent.catch(() => {});
  return new Response(null, {status: r.status, headers: r.headers.get('etag') ? {etag: r.headers.get('etag')} : {}});
 }
 if (!read) return say('Not allowed', 405);
 const range = q.headers.get('range'), small = /\/[tv]\.jpg$/.test(key), id = new Request(u.href);
 if (small && !range && q.method === 'GET') { const hit = await caches.default.match(id); if (hit) return hit }
 /* links are signed for GET, so a HEAD asks for one byte */
 const r = await fetch(B2 + key + u.search, {headers: q.method === 'HEAD' ? {range: 'bytes=0-0'} : range ? {range} : {}});
 if (r.status >= 400) { const t = (await r.text()).slice(0, 900); return /cap/i.test(t) ? say('Today\u2019s free download limit is reached. Please try again tomorrow, or ask Greylight on WhatsApp +91 88249 21392.', 429) : say(r.status === 416 ? 'Not in this file' : 'This link has ended. Open the page again to get a new one.', r.status === 416 ? 416 : 410) }
 const h = new Headers({'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox', 'accept-ranges': 'bytes', 'cache-control': small ? 'public, max-age=43200, immutable' : 'private, max-age=3600', 'cross-origin-resource-policy': 'same-origin'});
 for (const k of ['content-type', 'content-length', 'content-range', 'content-disposition', 'etag', 'last-modified']) if (r.headers.get(k)) h.set(k, r.headers.get(k));
 if (q.method === 'HEAD') { const m = /\/(\d+)$/.exec(h.get('content-range') || ''); h.delete('content-range'); if (m) h.set('content-length', m[1]); await r.body?.cancel(); return new Response(null, {headers: h}) }
 const out = new Response(r.body, {status: r.status, headers: h}); if (small && r.status === 200) ctx.waitUntil(caches.default.put(id, out.clone())); return out;
}

/* answers a request for a part of a small file */
async function part(q, r) {
 const h = new Headers(r.headers), m = /^bytes=(\d*)-(\d*)$/.exec(q.headers.get('range') || ''); h.set('accept-ranges', 'bytes'); h.delete('content-encoding');
 if (!m || (!m[1] && !m[2]) || r.status !== 200) return new Response(r.body, {status: r.status, headers: h});
 const b = await r.arrayBuffer(), n = b.byteLength; let a = m[1] ? +m[1] : Math.max(0, n - m[2]), z = m[1] && m[2] ? Math.min(+m[2], n - 1) : n - 1;
 if (a > z || a >= n) return new Response(null, {status: 416, headers: {'content-range': `bytes */${n}`}});
 h.set('content-range', `bytes ${a}-${z}/${n}`); h.set('content-length', String(z - a + 1)); return new Response(b.slice(a, z + 1), {status: 206, headers: h});
}

async function refresh(env, ctx) {
 if (!env.KV) return Response.json({ok: false, error: 'No store'});
 const last = Number(await env.KV.get('at') || 0); if (Date.now() - last < 4000) await new Promise(r => setTimeout(r, 1500));
 const r = await (await fetch(API, {method: 'POST', body: JSON.stringify({action: 'site'})})).json(); if (!r.ok) return Response.json({ok: false, error: 'The backend did not answer'});
 let left = 40, more = false;
 for (const f of r.media) {
  const k = f.id, url = f.v || f.url, type = f.v ? 'image/jpeg' : f.type; if (!/^[0-9a-f]{16}$/.test(k) || !url.startsWith(B2)) continue;
  const old = (await env.KV.getWithMetadata('m-' + k, 'stream')).value; if (old) { await old.cancel(); continue } if (!left--) { more = true; break }
  const x = await fetch(url); if (!x.ok) return Response.json({ok: false, error: 'A picture could not be read'}); await env.KV.put('m-' + k, await x.arrayBuffer(), {metadata: {type}});
 }
 const now = JSON.stringify(r.content); if (now !== await env.KV.get('content')) await env.KV.put('content', now); return Response.json({ok: true, more});
}

export default { async fetch(q, env, ctx) {
 const u = new URL(q.url), p = u.pathname;
 try {
  if (p.startsWith('/files/')) return await files(q, u, ctx);
  if (p === '/content.js') { const c = env.KV ? await env.KV.get('content', {cacheTtl: 60}) : null; return new Response(c ? `window.GREYLIGHT_CONTENT=${c.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')};` : '', {headers: {'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache'}}) }
  if (p === '/refresh' && q.method === 'POST') return await refresh(env, ctx);
  if (p.startsWith('/m/')) {
   const k = p.slice(3); if (!/^[0-9a-f]{16}$/.test(k) || !env.KV) return say('Not found', 404); const f = await env.KV.getWithMetadata('m-' + k, {type: 'stream', cacheTtl: 86400}); if (!f.value) return say('Not found', 404);
   return await part(q, new Response(f.value, {headers: {'content-type': f.metadata?.type || 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox'}}));
  }
  if (p.startsWith('/media/') && p.endsWith('.mp4')) { const h = new Headers(q.headers); h.delete('range'); h.delete('if-none-match'); return await part(q, await env.ASSETS.fetch(new Request(u.origin + p, {headers: h}))) }
 } catch (x) { console.error(x); return say('This could not be opened. Please try again.', 502) }
 return env.ASSETS.fetch(q);
} };
