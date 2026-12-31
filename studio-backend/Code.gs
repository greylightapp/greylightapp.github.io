/*
  GREYLIGHT BACKEND: bookings, prices, quotations, the WhatsApp bot, files and the words and pictures of the website.
  Runs free in Greylight's Google account. The lists live in the Google Sheet "Greylight bookings".
  Files live in Greylight's own storage (Backblaze B2, private). Nothing is kept in Google Drive.

  Keys are pasted in the private website (Settings) by the owner and kept in Script Properties.
  Never put a key on the website or in this file.
*/
const SITE = 'https://greylight.pages.dev/';
const PEOPLE = ['Taha Kota', 'Ibrahim Calcutta'];
const SERVICES = ['Photography', 'Videography', 'Graphic designing', 'Social media marketing', 'Digital marketing', 'Website designing'];
const DECIMALS = { KWD: 3, INR: 2, USD: 2, AED: 2, SAR: 2 };
const STATUSES = ['New', 'Quotation sent', 'Accepted', 'Finished', 'Cancelled'];
const HEAD = ['Number', 'Received', 'Hired', 'Type', 'Services', 'Client', 'WhatsApp', 'Company', 'Location', 'Date', 'Duration', 'Budget', 'Details', 'Status', 'Currency', 'Prices', 'Total', 'Valid until', 'Note', 'Quoted at', 'Quoted by', 'Sent by', 'Private note'];
const EHEAD = ['ID', 'Title', 'Client', 'Date', 'About', 'Folder', 'Shown', 'Code', 'Links', 'Cover', 'Files', 'Size', 'Created'];
const FHEAD = ['ID', 'Event', 'Name', 'Ext', 'Size', 'Type', 'Small', 'Created'];
const WHEAD = ['Saved', 'By', 'Content'];
const BUCKET = 'greylight-company-files', B2HOST = 's3.us-east-005.backblazeb2.com', REGION = 'us-east-005', LIMIT = 9.9e9;
const YCLOUD = 'https://api.ycloud.com/v2/whatsapp/';
const NUMBER = '+918824921392';

function setup() {
  const p = props_();
  let book = SpreadsheetApp.getActiveSpreadsheet();
  if (!book) book = p.getProperty('SHEET_ID') ? SpreadsheetApp.openById(p.getProperty('SHEET_ID')) : SpreadsheetApp.create('Greylight bookings');
  p.setProperty('SHEET_ID', book.getId());
  p.setProperty('OWNER', Session.getEffectiveUser().getEmail().toLowerCase());
  const sh = book.getSheetByName('Bookings') || book.insertSheet('Bookings');
  if (!sh.getLastRow()) { sh.appendRow(HEAD); sh.setFrozenRows(1); }
  MailApp.getRemainingDailyQuota();
  tab_('Events', EHEAD); tab_('Files', FHEAD); tab_('Website', WHEAD); sh.getRange(1, HEAD.length).setValue(HEAD[HEAD.length - 1]);
  console.log('Ready. Owner: ' + p.getProperty('OWNER'));
}
function doGet() { return ContentService.createTextOutput('Greylight backend is running.'); }
function doPost(e) {
  let out;
  try {
    const b = JSON.parse(e.postData.contents);
    if (b.action === 'submit') out = submit_({ lead: b.lead, token: b.token, site: b.site });
    else if (b.action === 'events') out = publicEvents_();
    else if (b.action === 'event') out = publicEvent_(b);
    else if (b.action === 'find') out = findEvent_(b);
    else if (b.action === 'site') out = site_();
    else if (b.action === 'code') out = code_(b);
    else if (b.action === 'login') out = login_(b);
    else {
      const me = who_(b.token);
      const run = { list: list_, add: add_, quote: quote_, status: status_, note: note_, remove: remove_, pdf: pdfAction_, team: team_, saveTeam: saveTeam_, logout: logout_, keys: keys_, evList: evList_, evOpen: evOpen_, evSave: evSave_, evDelete: evDelete_, upStart: upStart_, upDone: upDone_, upStop: upStop_, evFile: evFile_, store: store_, tidy: tidy_, web: web_, webSave: webSave_, webFile: webFile_ }[b.action];
      out = run ? run(b, me) : fail_('Unknown action');
    }
  } catch (err) {
    console.error(err);
    out = { ok: false, error: err.shown ? err.message : 'Something went wrong. Try again.', signin: !!err.signin };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- helpers ---------- */
function props_() { return PropertiesService.getScriptProperties(); }
function fail_(m, signin) { const e = new Error(m); e.shown = true; e.signin = signin; throw e; }
function sheet_() { return SpreadsheetApp.openById(props_().getProperty('SHEET_ID')).getSheetByName('Bookings'); }
function text_(v, n) { return String(v == null ? '' : v).trim().slice(0, n); }
function cell_(v) { return "'" + v; }  // plain text, so nothing a client types can run as a formula
function hash_(s) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s))); }
function emails_() { const p = props_(), t = JSON.parse(p.getProperty('TEAM') || '{}'); PEOPLE.forEach(function (n) { t[n] = t[n] || ''; }); return t; }
function owner_() { return props_().getProperty('OWNER') || ''; }
function allowed_(email) { const t = emails_(); return !!email && (email === owner_() || PEOPLE.some(function (n) { return t[n] === email; })); }
function mail_(o) { try { MailApp.sendEmail(o); } catch (err) { console.error('Email failed', err); } }
function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
function count_(key, max, seconds) {
  const c = CacheService.getScriptCache(), n = Number(c.get(key) || 0) + 1; c.put(key, String(n), seconds); return n <= max;
}
function locked_(fn) { const l = LockService.getScriptLock(); l.waitLock(20000); try { return fn(); } finally { l.releaseLock(); } }

/* ---------- sign in: only listed emails, with a one-time code ---------- */
function code_(b) {
  const email = text_(b.email, 120).toLowerCase();
  if (!count_('code-all', 40, 3600)) fail_('Too many tries. Wait an hour.');
  if (allowed_(email) && count_('code-' + hash_(email), 6, 3600)) {
    const n = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 12), 16) % 1000000, code = ('000000' + n).slice(-6), c = CacheService.getScriptCache();
    c.put('c-' + hash_(email), hash_(email + code), 600); c.remove('try-' + hash_(email));
    mail_({ to: email, subject: code + ' is your Greylight sign-in code', name: 'Greylight', body: 'Your code is ' + code + '. It works for 10 minutes.\n\nIf you did not ask for it, ignore this email and do not share the code.' });
  }
  return { ok: true };  // same answer for every address
}
function login_(b) {
  const email = text_(b.email, 120).toLowerCase(), k = hash_(email), c = CacheService.getScriptCache();
  return locked_(function () {
    if (!count_('try-' + k, 5, 600)) { c.remove('c-' + k); fail_('Too many wrong codes. Ask for a new one.'); }
    if (!allowed_(email) || !c.get('c-' + k) || c.get('c-' + k) !== hash_(email + text_(b.code, 10))) fail_('That code is wrong or too old.');
    c.remove('c-' + k);
    const p = props_(), all = p.getProperties(), now = Date.now();
    Object.keys(all).forEach(function (x) { if (x.indexOf('S_') === 0 && JSON.parse(all[x]).until < now) p.deleteProperty(x); });
    const token = Utilities.getUuid() + Utilities.getUuid();
    p.setProperty('S_' + hash_(token), JSON.stringify({ email: email, until: now + 30 * 864e5 }));
    return { ok: true, token: token };
  });
}
function who_(token) {
  const s = token && JSON.parse(props_().getProperty('S_' + hash_(token)) || 'null');
  if (!s || s.until < Date.now() || !allowed_(s.email)) fail_('Sign in again.', true);
  const t = emails_();
  return { email: s.email, owner: s.email === owner_(), name: PEOPLE.filter(function (n) { return t[n] === s.email; })[0] || 'Greylight' };
}
function logout_(b) { props_().deleteProperty('S_' + hash_(b.token)); return { ok: true }; }
function team_(b, me) { return { ok: true, team: emails_(), owner: me.owner }; }
function saveTeam_(b, me) {
  if (!me.owner) fail_('Only ' + owner_() + ' can change this.');
  const t = {};
  PEOPLE.forEach(function (n) { t[n] = text_((b.team || {})[n], 120).toLowerCase(); if (t[n] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t[n])) fail_('Check the email for ' + n + '.'); });
  props_().setProperty('TEAM', JSON.stringify(t)); return { ok: true, team: t, owner: true };
}

/* ---------- bookings ---------- */
function submit_(b) {
  if (b.site) fail_('Not accepted');
  const l = b.lead || {};
  if (PEOPLE.indexOf(l.person) < 0) fail_('Choose who to hire.');
  const services = (b.by ? allServices_() : openServices_()).filter(function (s) { return (l.services || []).indexOf(s) >= 0; });
  const o = { Hired: l.person, Type: l.kind === 'Project-based work' ? l.kind : 'Hire as a freelancer', Services: services.join(', '), Client: text_(l.name, 80), WhatsApp: '+' + text_(l.phone, 24).replace(/\D/g, ''), Company: text_(l.company, 100), Location: text_(l.place, 120), Date: text_(l.date, 10), Duration: text_(l.duration, 80), Budget: text_(l.budget, 60), Details: text_(l.details, 1500), Status: 'New', Received: new Date().toISOString() };
  if (!services.length || !o.Client || !o.Details || !/^\+\d{8,15}$/.test(o.WhatsApp)) fail_('Some details are missing.');
  const again = 't-' + hash_(text_(b.token, 80)), c = CacheService.getScriptCache();
  const fresh = locked_(function () {
    if (c.get(again)) { o.Number = c.get(again); return false; }  // the same booking pressed twice
    if (!b.by && !count_('submits', 40, 3600)) fail_('Too many requests right now.');
    const p = props_(), n = Number(p.getProperty('LAST') || 1000) + 1; p.setProperty('LAST', String(n)); o.Number = 'GL-' + n;
    sheet_().appendRow(HEAD.map(function (h) { return cell_(o[h] || ''); }));
    c.put(again, o.Number, 21600); return true;
  });
  if (fresh && !b.by) {
    const t = emails_();
    mail_({ to: t[o.Hired] || owner_(), name: 'Greylight website', subject: o.Client + ' wants to hire ' + o.Hired + ' (' + o.Number + ')',
      body: 'New booking ' + o.Number + '\n\n' + o.Client + ' wants to hire ' + o.Hired + ' for ' + o.Services + '.\n\nType: ' + o.Type + '\nWhatsApp: ' + o.WhatsApp + (o.Company ? '\nCompany: ' + o.Company : '') + '\nLocation: ' + o.Location + '\nDate: ' + o.Date + (o.Duration ? '\nFor: ' + o.Duration : '') + (o.Budget ? '\nBudget: ' + o.Budget : '') + '\n\n' + o.Details + '\n\nOpen it and give your final price:\n' + SITE + 'admin/#' + o.Number });
  }
  return { ok: true, id: o.Number };
}
function add_(b, me) { return submit_({ lead: b.lead, token: b.once || Utilities.getUuid(), by: me.name }); }  // a booking you type yourself, for clients who call or write
function note_(b) { return locked_(function () { save_(find_(b.id).row, { 'Private note': text_(b.note, 2000) }); return { ok: true }; }); }
function remove_(b) { return locked_(function () { sheet_().deleteRow(find_(b.id).row); return { ok: true }; }); }
function rows_() {
  return sheet_().getDataRange().getDisplayValues().slice(1).map(function (r, i) { const o = { row: i + 2 }; HEAD.forEach(function (h, k) { o[h] = r[k] || ''; }); return o; });
}
function find_(id) { const o = rows_().filter(function (r) { return r.Number === String(id); })[0]; return o || fail_('This booking was not found.'); }
function save_(row, o) { const sh = sheet_(); Object.keys(o).forEach(function (h) { sh.getRange(row, HEAD.indexOf(h) + 1).setValue(cell_(o[h])); }); }
function list_(b, me) {
  return { ok: true, me: me, bot: bot_(), bookings: rows_().reverse().slice(0, 300).map(function (o) { delete o.row; return o; }) };
}
function status_(b) {
  if (STATUSES.indexOf(b.status) < 0) fail_('Choose a status.');
  return locked_(function () { save_(find_(b.id).row, { Status: b.status }); return { ok: true }; });
}

/* ---------- quotation ---------- */
function money_(n, c) { const p = Number(n).toFixed(DECIMALS[c]).split('.'); return c + ' ' + p[0].replace(/\B(?=(\d{3})+$)/g, ',') + '.' + p[1]; }
function day_(iso) { const m = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], x = iso.split('-'); return Number(x[2]) + ' ' + m[x[1] - 1] + ' ' + x[0]; }
function message_(o) {
  return '*Greylight quotation ' + o.Number + '*\n\nHello ' + o.Client + ',\nThank you for choosing Greylight. Here is your quotation.\n\n' + o.Prices + '\n\n*Total: ' + o.Total + '*\nValid until ' + day_(o['Valid until']) + (o.Note ? '\n\n' + o.Note : '') + '\n\nReply here to confirm or ask a question.\n' + o.Hired + ', Greylight';
}
function pdf_(o) {
  const line = function (a, b, bold) { return '<tr><td style="padding:12px 0;border-top:1px solid #000;' + (bold ? 'font-weight:bold;font-size:18px' : '') + '">' + esc_(a) + '</td><td style="padding:12px 0;border-top:1px solid #000;text-align:right;' + (bold ? 'font-weight:bold;font-size:18px' : '') + '">' + esc_(b) + '</td></tr>'; };
  const html = '<html><body style="font-family:Helvetica,Arial,sans-serif;font-size:14px;color:#000;margin:30px"><div style="background:#000;color:#fff;padding:26px 28px;font-size:26px;letter-spacing:9px">GREYLIGHT</div>' +
    '<h1 style="font-size:30px;font-weight:normal;margin:34px 0 6px">Quotation ' + esc_(o.Number) + '</h1><p style="margin:0 0 26px">' + esc_(day_(o['Quoted at'].slice(0, 10))) + '</p>' +
    '<p>For: <b>' + esc_(o.Client) + '</b>' + (o.Company ? ', ' + esc_(o.Company) : '') + '<br>WhatsApp: ' + esc_(o.WhatsApp) + '<br>Work: ' + esc_(o.Type) + '<br>Location: ' + esc_(o.Location) + '<br>Date: ' + esc_(o.Date ? day_(o.Date) : '') + (o.Duration ? '<br>For how long: ' + esc_(o.Duration) : '') + '</p>' +
    '<table style="width:100%;border-collapse:collapse;margin:26px 0">' + o.Prices.split('\n').map(function (p) { const i = p.lastIndexOf(': '); return line(p.slice(0, i), p.slice(i + 2)); }).join('') + line('Total', o.Total, true) + '</table>' +
    (o.Note ? '<p>' + esc_(o.Note).replace(/\n/g, '<br>') + '</p>' : '') + '<p>Valid until ' + esc_(day_(o['Valid until'])) + '</p><p style="margin-top:40px">' + esc_(o.Hired) + '<br>Greylight, WhatsApp ' + esc_(phone_()) + '</p></body></html>';
  return Utilities.newBlob(html, 'text/html', o.Number + '.html').getAs('application/pdf').setName('Greylight-quotation-' + o.Number + '.pdf');
}
function pdfAction_(b) {
  const o = find_(b.id); if (!o.Total) fail_('Give a price first.');
  return { ok: true, name: 'Greylight-quotation-' + o.Number + '.pdf', data: Utilities.base64Encode(pdf_(o).getBytes()) };
}
function quote_(b, me) {
  const q = b.quote || {};
  if (!DECIMALS[q.currency]) fail_('Choose a currency.');
  if (!/^\d{4}-\d\d-\d\d$/.test(q.valid)) fail_('Choose a valid-until date.');
  const o = locked_(function () {
    const r = find_(b.id), names = r.Services.split(', ');
    const items = names.map(function (s, i) { const x = (q.items || [])[i] || {}; if (x.name !== s || typeof x.price !== 'number' || !(x.price >= 0) || x.price > 1e9) fail_('Check the price for ' + s + '.'); return x; });
    const total = items.reduce(function (a, i) { return a + i.price; }, 0); if (!(total > 0)) fail_('Give at least one price above 0.');
    const set = { Currency: q.currency, Prices: items.map(function (i) { return i.name + ': ' + money_(i.price, q.currency); }).join('\n'), Total: money_(total, q.currency), 'Valid until': q.valid, Note: text_(q.note, 500), 'Quoted at': new Date().toISOString(), 'Quoted by': me.name };
    save_(r.row, set); return Object.assign(r, set);
  });
  let file = null; try { file = pdf_(o); } catch (err) { console.error('PDF failed', err); }
  const text = message_(o), sent = send_(o, text, file);
  save_(o.row, sent.ok ? { Status: 'Quotation sent', 'Sent by': 'Bot' } : { 'Sent by': '', Status: o.Status === 'Quotation sent' ? 'New' : o.Status });
  mail_({ to: emails_()[o.Hired] || owner_(), name: 'Greylight website', subject: 'Quotation ' + o.Number + ' for ' + o.Client, body: (sent.ok ? 'The bot sent this on WhatsApp to ' : 'This is ready to send on WhatsApp to ') + o.WhatsApp + '.\n\n' + text, attachments: file ? [file] : [] });
  return { ok: true, sent: sent.ok, pdf: !!sent.pdf, reason: sent.reason || '', text: text };
}

/* ---------- WhatsApp bot (YCloud, an official WhatsApp partner) ---------- */
function bot_() { return !!props_().getProperty('YCLOUD_KEY'); }
function send_(o, text, file) {
  if (!bot_()) return { ok: false, reason: 'off' };
  // WhatsApp only allows free replies within 24 hours of the client's last message. It decides, and refuses with 131047 at no cost.
  const auth = { 'X-API-Key': props_().getProperty('YCLOUD_KEY') }, to = '+' + o.WhatsApp.replace(/\D/g, '');
  const post = function (body) { return check_(UrlFetchApp.fetch(YCLOUD + 'messages/sendDirectly', { method: 'post', contentType: 'application/json', headers: auth, muteHttpExceptions: true, payload: JSON.stringify(Object.assign({ from: NUMBER, to: to }, body)) })); };
  try {
    const sent = post({ type: 'text', text: { body: text } });
    // WhatsApp can accept a message and refuse it a moment later, so look once more before calling it sent.
    Utilities.sleep(4000);
    let now = {}; try { now = check_(UrlFetchApp.fetch(YCLOUD + 'messages/' + encodeURIComponent(sent.id), { headers: auth, muteHttpExceptions: true })); } catch (err) { console.error('Status not read', err); }
    if (now.status === 'failed') return { ok: false, reason: closed_(now) ? 'late' : now.errorMessage || 'WhatsApp refused the message' };
    let pdf = false;
    if (file) try {
      const m = check_(UrlFetchApp.fetch(YCLOUD + 'media/' + encodeURIComponent(NUMBER) + '/upload', { method: 'post', headers: auth, muteHttpExceptions: true, payload: { file: file } }));
      post({ type: 'document', document: { id: m.id, filename: file.getName() } }); pdf = true;
    } catch (err) { console.error('PDF not sent', err); }
    return { ok: true, pdf: pdf };
  } catch (err) { console.error(err); return { ok: false, reason: closed_(err.info) ? 'late' : err.shown ? err.message : 'WhatsApp did not answer' }; }
}
function closed_(e) { return /\b131047\b/.test(JSON.stringify(e || {})); }
function check_(r) {
  const j = JSON.parse(r.getContentText() || '{}'); if (r.getResponseCode() < 300) return j;
  const e = new Error((j.error || {}).message || 'WhatsApp refused the message'); e.shown = true; e.info = j.error; throw e;
}

/* ---------- Greylight's own storage: signed links to a private bucket ---------- */
const K_ = [1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,2361852424,2428436474,2756734187,3204031479,3329325298];
function sha_(b) {  // SHA-256 of a list of bytes. Written here because one page can need hundreds of signatures.
  const n = b.length, len = ((n + 72) >> 6) << 6, m = new Uint8Array(len), w = new Int32Array(64), h = new Int32Array([1779033703, -1150833019, 1013904242, -1521486534, 1359893119, -1694144372, 528734635, 1541459225]);
  m.set(b); m[n] = 128; const bits = n * 8; for (let i = 0; i < 4; i++) m[len - 1 - i] = bits >>> (8 * i);
  for (let o = 0; o < len; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = m[o + 4 * i] << 24 | m[o + 4 * i + 1] << 16 | m[o + 4 * i + 2] << 8 | m[o + 4 * i + 3];
    for (let i = 16; i < 64; i++) { const x = w[i - 15], y = w[i - 2]; w[i] = w[i - 16] + w[i - 7] + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10); }
    let a = h[0], c1 = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
    for (let i = 0; i < 64; i++) {
      const t = k + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K_[i] + w[i] | 0, u = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & c1 ^ a & c ^ c1 & c) | 0;
      k = g; g = f; f = e; e = d + t | 0; d = c; c = c1; c1 = a; a = t + u | 0;
    }
    h[0] += a; h[1] += c1; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
  }
  const out = new Uint8Array(32); for (let i = 0; i < 32; i++) out[i] = h[i >> 2] >>> (24 - 8 * (i & 3)); return out;
}
function ascii_(s) { const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o; }
function hmac_(key, text) {
  const k = new Uint8Array(64), t = ascii_(text), a = new Uint8Array(64 + t.length), b = new Uint8Array(96); k.set(key);
  for (let i = 0; i < 64; i++) { a[i] = k[i] ^ 54; b[i] = k[i] ^ 92; } a.set(t, 64); b.set(sha_(a), 64); return sha_(b);
}
function hex_(b) { let s = ''; for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16); return s; }
function enc_(s) { return encodeURIComponent(s).replace(/[!'()*]/g, function (c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); }); }
let day0_ = '', key0_ = null, id0_ = '';
function connected_() { const p = props_(); return !!(p.getProperty('B2_ID') && p.getProperty('B2_KEY')); }
/* A link that works for a while and only for this one file and action. Reading links stay the same for 12 hours so browsers can keep the picture. */
function sign_(method, key, query, fixed) {
  const step = fixed ? 432e5 : 1, iso = new Date(Math.floor(Date.now() / step) * step).toISOString().replace(/[-:]|\.\d+/g, ''), day = iso.slice(0, 8), scope = day + '/' + REGION + '/s3/aws4_request';
  if (day0_ !== day) { const p = props_(); id0_ = p.getProperty('B2_ID'); const k = p.getProperty('B2_KEY'); if (!id0_ || !k) fail_('Greylight storage is not connected yet. Open Settings and add the storage key.'); key0_ = hmac_(hmac_(hmac_(hmac_(ascii_('AWS4' + k), day), REGION), 's3'), 'aws4_request'); day0_ = day; }
  const q = Object.assign({ 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': id0_ + '/' + scope, 'X-Amz-Date': iso, 'X-Amz-Expires': fixed ? '172800' : '86400', 'X-Amz-SignedHeaders': 'host' }, query || {});
  const path = '/' + BUCKET + (key ? '/' + key.split('/').map(enc_).join('/') : ''), qs = Object.keys(q).sort().map(function (k) { return enc_(k) + '=' + enc_(q[k]); }).join('&');
  const canon = method + '\n' + path + '\n' + qs + '\nhost:' + B2HOST + '\n\nhost\nUNSIGNED-PAYLOAD';
  return 'https://' + B2HOST + path + '?' + qs + '&X-Amz-Signature=' + hex_(hmac_(key0_, 'AWS4-HMAC-SHA256\n' + iso + '\n' + scope + '\n' + hex_(sha_(ascii_(canon)))));
}
function b2_(method, key, query, o) {
  const r = UrlFetchApp.fetch(sign_(method, key, query), Object.assign({ method: method.toLowerCase(), muteHttpExceptions: true }, o || {})), c = r.getResponseCode();
  if (c < 300) return r;
  const t = r.getContentText(); console.error('Storage', method, c, t.slice(0, 400));
  const e = new Error(/cap/i.test(t) && c === 403 ? 'The free daily limit of the storage is reached. It starts again tomorrow.' : 'Greylight storage did not answer. Try again.'); e.shown = true; e.code = c; throw e;
}
function xml_(t, tag) { const m = new RegExp('<' + tag + '>([^<]*)</' + tag + '>').exec(t); return m ? m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : ''; }
function wipe_(prefix) {  // removes files for good, with every old copy
  for (let round = 0; round < 30; round++) {
    const t = b2_('GET', '', { versions: '', prefix: prefix, 'max-keys': '1000' }).getContentText(), all = (t.match(/<(Version|DeleteMarker)>[\s\S]*?<\/\1>/g) || []).map(function (x) { return [xml_(x, 'Key'), xml_(x, 'VersionId')]; });
    if (!all.length) return; drop_(all);
  }
}
function drop_(all) {
  for (let i = 0; i < all.length; i += 1000) {
    const body = '<?xml version="1.0" encoding="UTF-8"?><Delete xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Quiet>true</Quiet>' + all.slice(i, i + 1000).map(function (x) { return '<Object><Key>' + esc_(x[0]) + '</Key>' + (x[1] ? '<VersionId>' + esc_(x[1]) + '</VersionId>' : '') + '</Object>'; }).join('') + '</Delete>';
    const r = b2_('POST', '', { delete: '' }, { contentType: 'application/xml', payload: body, headers: { 'Content-MD5': Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, body)) } }).getContentText();
    if (/<Error>/.test(r)) { console.error('Not deleted', r.slice(0, 400)); fail_('Some files could not be deleted. Try again.'); }
  }
}

/* ---------- lists ---------- */
function tab_(name, head) { const b = SpreadsheetApp.openById(props_().getProperty('SHEET_ID')), sh = b.getSheetByName(name) || b.insertSheet(name); if (!sh.getLastRow()) { sh.appendRow(head); sh.setFrozenRows(1); } return sh; }
function read_(name, head) { return tab_(name, head).getDataRange().getDisplayValues().slice(1).map(function (r, i) { const o = { row: i + 2 }; head.forEach(function (h, k) { o[h] = r[k] || ''; }); return o; }).filter(function (o) { return o[head[0]]; }); }
function append_(name, head, o) { tab_(name, head).appendRow(head.map(function (h) { return cell_(o[h] || ''); })); }
function evRows_() { return read_('Events', EHEAD); }
function evFind_(id) { return evRows_().filter(function (r) { return r.ID === String(id); })[0] || fail_('This album was not found.'); }
function evSet_(row, o) { const sh = tab_('Events', EHEAD); Object.keys(o).forEach(function (h) { sh.getRange(row, EHEAD.indexOf(h) + 1).setValue(cell_(o[h])); }); }
function links_(o) { try { return JSON.parse(o.Links || '[]'); } catch (err) { return []; } }
function fRows_(event) { return read_('Files', FHEAD).filter(function (f) { return event == null || f.Event === event; }); }
function isPic_(f) { return /^(image|video)\//.test(f.Type); }
function base_(f) { return (f.Event === 'site' ? 'site/' : 'e/' + f.Event + '/') + f.ID + '/'; }
function full_(f) { return base_(f) + 'file' + (f.Ext ? '.' + f.Ext : ''); }
/* t: small picture, v: big picture for looking, d: the real file to download, o: the real file to play. Previous work never gets d, and photos there never get the original. */
function fOut_(f, how) {
  const o = { id: f.ID, name: f.Name, size: Number(f.Size) || 0, type: f.Type };
  if (f.Small) { o.t = sign_('GET', base_(f) + 't.jpg', null, true); if (/^image/.test(f.Type)) o.v = sign_('GET', base_(f) + 'v.jpg', null, true); }
  if (how === 'all' || /^video|^audio/.test(f.Type) || (how === 'client' && !f.Small && /^image\/(jpeg|png|webp|gif|avif)$/.test(f.Type))) o.o = sign_('GET', full_(f), null, true);
  if (how !== 'work') o.d = sign_('GET', full_(f), { 'response-content-disposition': 'attachment; filename="file' + (f.Ext ? '.' + f.Ext : '') + '"; filename*=UTF-8\'\'' + enc_(f.Name) }, true);
  if (how === 'work') delete o.name; return o;
}
function sort_(l) { const c = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }); return l.sort(function (a, b) { return c.compare(a.Name, b.Name); }); }
function cover_(o, files) { const f = o.Cover && files.filter(function (x) { return x.ID === o.Cover; })[0]; return f && f.Small ? fOut_(f, 'work') : null; }
function evOut_(o, files) {
  const mine = files.filter(function (f) { return f.Event === o.ID; });
  return { id: o.ID, title: o.Title, client: o.Client, date: o.Date, about: o.About, shown: o.Shown, code: o.Code, links: links_(o), coverId: o.Cover, cover: connected_() ? cover_(o, mine) : null, files: mine.length, size: mine.reduce(function (a, f) { return a + Number(f.Size); }, 0) };
}
function count_files_(id) {  // keeps the totals and the cover right after every change
  const o = evFind_(id), l = sort_(fRows_(id)), pics = l.filter(function (f) { return f.Small; }), set = { Files: String(l.length), Size: String(l.reduce(function (a, f) { return a + Number(f.Size); }, 0)) };
  set.Cover = pics.some(function (f) { return f.ID === o.Cover; }) ? o.Cover : (pics.filter(function (f) { return /^image/.test(f.Type); })[0] || pics[0] || { ID: '' }).ID; evSet_(o.row, set); return Object.assign(o, set);
}
function used_(files) { return files.reduce(function (a, f) { return a + Number(f.Size); }, 0); }
function evList_() { const f = fRows_(); return { ok: true, connected: connected_(), used: used_(f), limit: LIMIT, events: evRows_().reverse().map(function (o) { return evOut_(o, f); }) }; }
function evOpen_(b) { const o = evFind_(b.id), all = fRows_(), l = sort_(all.filter(function (f) { return f.Event === o.ID; })); return { ok: true, used: used_(all), limit: LIMIT, connected: connected_(), event: evOut_(o, l), list: connected_() ? l.map(function (f) { return fOut_(f, 'all'); }) : [] }; }
function evSave_(b) {
  const e = b.event || {}, set = { Title: text_(e.title, 100), Client: text_(e.client, 100), Date: /^\d{4}-\d\d-\d\d$/.test(e.date) ? e.date : '', About: text_(e.about, 1000), Shown: ['Work', 'Website', 'Link', 'Hidden'].indexOf(e.shown) >= 0 ? e.shown : 'Hidden', Code: text_(e.code, 30) };
  if (!set.Title) fail_('Give it a name.');
  if (set.Shown === 'Work') set.Code = '';
  if (set.Code && set.Code.length < 6) fail_('Make the code 6 characters or longer.');
  const links = (Array.isArray(e.links) ? e.links : []).slice(0, 100).map(function (x) { return { title: text_(x.title, 100), url: text_(x.url, 1000) }; }).filter(function (x) { return x.url; });
  links.forEach(function (x) { if (!/^https:\/\/[^\s"<>]+$/.test(x.url)) fail_('Links must start with https://'); });
  set.Links = JSON.stringify(links); let id = String(b.id || '');
  locked_(function () {
    if (set.Code && evRows_().some(function (r) { return r.ID !== id && r.Code.toLowerCase() === set.Code.toLowerCase(); })) fail_('Another album already uses this code. Choose a different one.');
    if (id) evSet_(evFind_(id).row, set);
    else { id = Utilities.getUuid().replace(/-/g, '').slice(0, 12); append_('Events', EHEAD, Object.assign({ ID: id, Files: '0', Size: '0', Created: new Date().toISOString() }, set)); }
  });
  return { ok: true, event: evOut_(evFind_(id), fRows_(id)) };
}
function fDrop_(ids) { const sh = tab_('Files', FHEAD); fRows_().filter(function (f) { return ids.indexOf(f.ID) >= 0; }).reverse().forEach(function (f) { sh.deleteRow(f.row); }); }
function evDelete_(b) {
  const o = evFind_(b.id), ids = fRows_(o.ID).map(function (f) { return f.ID; }); if (connected_()) wipe_('e/' + o.ID + '/'); else if (ids.length) fail_('Greylight storage is not connected, so the files cannot be deleted.');
  return locked_(function () { fDrop_(ids); tab_('Events', EHEAD).deleteRow(evFind_(b.id).row); return { ok: true }; });
}
function evFile_(b) {
  const o = evFind_(b.id), want = (Array.isArray(b.files) ? b.files : [b.file]).slice(0, 1000).map(String), list = fRows_(o.ID).filter(function (f) { return want.indexOf(f.ID) >= 0; });
  if (!list.length || list.length !== want.length) fail_('This file is not in this album.');
  if (b.what === 'delete') { if (list.length > 3) dropMany_(list); else list.forEach(function (f) { wipe_(base_(f)); }); locked_(function () { fDrop_(want); }); }
  else if (b.what === 'rename') { const n = text_(b.name, 200).replace(/[\/\\]/g, '-'); if (!n) fail_('Give the file a name.'); locked_(function () { tab_('Files', FHEAD).getRange(fRows_(o.ID).filter(function (f) { return f.ID === want[0]; })[0].row, 3).setValue(cell_(n)); }); }
  else if (b.what === 'cover') { if (!list[0].Small) fail_('This file has no picture.'); locked_(function () { evSet_(evFind_(b.id).row, { Cover: want[0] }); }); }
  else fail_('Unknown action');
  locked_(function () { count_files_(o.ID); }); return evOpen_(b);
}
function dropMany_(list) {
  const t = {}; list.forEach(function (f) { t[base_(f)] = 1; }); let all = [], k = '', v = '';
  do {
    const x = b2_('GET', '', Object.assign({ versions: '', prefix: 'e/' + list[0].Event + '/', 'max-keys': '1000' }, k ? { 'key-marker': k, 'version-id-marker': v } : {})).getContentText();
    (x.match(/<(Version|DeleteMarker)>[\s\S]*?<\/\1>/g) || []).forEach(function (y) { const key = xml_(y, 'Key'); if (t[key.slice(0, key.lastIndexOf('/') + 1)]) all.push([key, xml_(y, 'VersionId')]); });
    k = /<IsTruncated>true/.test(x) ? xml_(x, 'NextKeyMarker') : ''; v = xml_(x, 'NextVersionIdMarker');
  } while (k);
  drop_(all);
}

/* ---------- uploads: the browser sends files straight to the storage with links that end after a day ---------- */
const PART = 32 * 1048576;
function upStart_(b) {  // up to 20 files at once
  const site = b.id === 'site', list = (Array.isArray(b.files) ? b.files : []).slice(0, 20); if (!site) evFind_(b.id); if (!list.length) fail_('Choose a file.');
  let left = LIMIT - used_(fRows_());
  return { ok: true, direct: props_().getProperty('B2_DIRECT') === 'yes', items: list.map(function (x) {
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(x.type) ? x.type : 'application/octet-stream', size = Number(x.size), name = text_(x.name, 200).replace(/[\/\\]/g, '-') || 'File'; if (!(size > 0)) return { error: 'This file is empty.' };
    if (site && size > 24e6) return { error: 'Files for the website must be smaller than 24 MB. Make the film shorter or smaller.' };
    if (size > left) return { error: 'Not enough space. ' + Math.max(0, left / 1e9).toFixed(1) + ' GB is free and this file needs ' + (size / 1e9).toFixed(1) + ' GB. Delete old files in Storage, or add this file as a link.' }; left -= size;
    const f = { ID: Utilities.getUuid().replace(/-/g, '').slice(0, 16), Event: String(b.id), Name: name, Ext: ((/\.([A-Za-z0-9]{1,8})$/.exec(name) || [])[1] || '').toLowerCase(), Size: String(size), Type: type }, out = { file: f, small: { t: sign_('PUT', base_(f) + 't.jpg'), v: sign_('PUT', base_(f) + 'v.jpg') } };
    if (size <= PART * 2) out.put = sign_('PUT', full_(f));
    else {
      out.up = xml_(b2_('POST', full_(f), { uploads: '' }, { contentType: type }).getContentText(), 'UploadId'); if (!out.up) return { error: 'The upload could not start. Try again.' };
      out.part = PART; out.parts = []; for (let i = 1; (i - 1) * PART < size; i++) out.parts.push(sign_('PUT', full_(f), { partNumber: String(i), uploadId: out.up }));
    }
    return out;
  }) };
}
function upCheck_(x) { const f = {}; FHEAD.forEach(function (h) { f[h] = text_((x || {})[h], 220); }); if (!/^[0-9a-f]{16}$/.test(f.ID) || !/^[a-z0-9]{0,8}$/.test(f.Ext) || !/^(site|[0-9a-f]{12})$/.test(f.Event) || !/^[\w.+-]+\/[\w.+-]+$/.test(f.Type)) fail_('Unknown upload'); return f; }
function upDone_(b) {
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 20).map(function (x) { return { f: upCheck_(x.file), up: text_(x.up, 400), tags: x.tags || [] }; }), ev = String(b.id); if (!items.length || items.some(function (x) { return x.f.Event !== ev; })) fail_('Unknown upload'); if (ev !== 'site') evFind_(ev);
  const failed = [], have = {}; let more = '';
  items.forEach(function (x) {
    if (!x.up) return; const tags = x.tags.map(function (t, i) { return '<Part><PartNumber>' + (i + 1) + '</PartNumber><ETag>' + esc_(text_(t, 80)) + '</ETag></Part>'; }).join('');
    try { b2_('POST', full_(x.f), { uploadId: x.up }, { contentType: 'application/xml', payload: '<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' + tags + '</CompleteMultipartUpload>' }); } catch (err) { if (err.code !== 404) console.error(err); }  // 404: it was already finished by an earlier try
  });
  const top = items.length === 1 ? base_(items[0].f) : ev === 'site' ? 'site/' : 'e/' + ev + '/';
  do {
    const t = b2_('GET', '', Object.assign({ 'list-type': '2', prefix: top, 'max-keys': '1000' }, more ? { 'continuation-token': more } : {})).getContentText();
    (t.match(/<Contents>[\s\S]*?<\/Contents>/g) || []).forEach(function (x) { have[xml_(x, 'Key')] = Number(xml_(x, 'Size')); }); more = /<IsTruncated>true/.test(t) ? xml_(t, 'NextContinuationToken') : '';
  } while (more);
  const good = items.map(function (x) { return x.f; }).filter(function (f) {
    const k = base_(f), n = have[full_(f)]; if (!n) { failed.push(f.ID); return false; }
    f.Size = String(n + (have[k + 't.jpg'] || 0) + (have[k + 'v.jpg'] || 0)); f.Small = have[k + 't.jpg'] && (!/^image/.test(f.Type) || have[k + 'v.jpg']) ? 'yes' : ''; f.Created = new Date().toISOString(); f.Name = f.Name.replace(/[\/\\]/g, '-'); return true;
  });
  locked_(function () {
    const old = {}; fRows_(ev).forEach(function (x) { old[x.ID] = 1; }); const add = good.filter(function (f) { return !old[f.ID]; }), sh = tab_('Files', FHEAD);
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, FHEAD.length).setValues(add.map(function (f) { return FHEAD.map(function (h) { return cell_(f[h] || ''); }); })); if (ev !== 'site') count_files_(ev);
  });
  return { ok: true, done: good.map(function (f) { return f.ID; }), failed: failed, files: good.length < 4 ? good.map(function (f) { return fOut_(f, 'all'); }) : [] };
}
function upStop_(b) { const f = upCheck_(b.file); if (fRows_(f.Event).some(function (x) { return x.ID === f.ID; })) return { ok: true }; if (b.up) try { b2_('DELETE', full_(f), { uploadId: text_(b.up, 400) }); } catch (err) { console.error(err); } wipe_(base_(f)); return { ok: true }; }
function store_() {
  const f = fRows_(), ev = {}; evRows_().forEach(function (e) { ev[e.ID] = e.Title; });
  const by = {}; f.forEach(function (x) { by[x.Event] = (by[x.Event] || 0) + Number(x.Size); });
  return { ok: true, connected: connected_(), used: used_(f), limit: LIMIT, files: f.length, albums: Object.keys(by).map(function (k) { return { id: k, title: k === 'site' ? 'Pictures and films of the website' : ev[k] || 'Deleted album', size: by[k] }; }).sort(function (a, b) { return b.size - a.size; }), big: f.filter(function (x) { return x.Event !== 'site'; }).sort(function (a, b) { return b.Size - a.Size; }).slice(0, 10).map(function (x) { return { id: x.ID, event: x.Event, album: ev[x.Event] || '', name: x.Name, size: Number(x.Size) }; }) };
}
function tidy_() {  // removes what stopped uploads left behind, and website pictures no version uses any more
  const keep = {}, versions = read_('Website', WHEAD).map(function (r) { return r.Content; }).join(' '), old = fRows_('site').filter(function (f) { return versions.indexOf(f.ID) < 0 && Date.now() - new Date(f.Created) > 864e5; }).map(function (f) { return f.ID; });
  fRows_().forEach(function (f) { if (old.indexOf(f.ID) < 0) keep[base_(f)] = 1; }); let gone = [], freed = 0, k = '', v = '';
  do {
    const x = b2_('GET', '', Object.assign({ versions: '', 'max-keys': '1000' }, k ? { 'key-marker': k, 'version-id-marker': v } : {})).getContentText();
    (x.match(/<(Version|DeleteMarker)>[\s\S]*?<\/\1>/g) || []).forEach(function (y) { const key = xml_(y, 'Key'); if (!keep[key.slice(0, key.lastIndexOf('/') + 1)] && Date.now() - new Date(xml_(y, 'LastModified')) > 864e5) { gone.push([key, xml_(y, 'VersionId')]); freed += Number(xml_(y, 'Size')) || 0; } });
    k = /<IsTruncated>true/.test(x) ? xml_(x, 'NextKeyMarker') : ''; v = xml_(x, 'NextVersionIdMarker');
  } while (k);
  (b2_('GET', '', { uploads: '' }).getContentText().match(/<Upload>[\s\S]*?<\/Upload>/g) || []).forEach(function (y) { if (Date.now() - new Date(xml_(y, 'Initiated')) > 864e5) b2_('DELETE', xml_(y, 'Key'), { uploadId: xml_(y, 'UploadId') }); });
  if (gone.length) drop_(gone); if (old.length) locked_(function () { fDrop_(old); }); return Object.assign(store_(), { freed: freed });
}

/* ---------- keys: only the owner, tested before they are kept, and never shown again ---------- */
function keys_(b, me) {
  if (!me.owner) fail_('Only ' + owner_() + ' can change this.'); const p = props_();
  if (b.what === 'storage') {
    const id = text_(b.id, 60), key = text_(b.key, 80); if (!/^[0-9a-f]{12,32}$/i.test(id) || key.length < 20 || /\s/.test(key)) fail_('Check the two keys. The first is the keyID, the second is the applicationKey.');
    const r = UrlFetchApp.fetch('https://api.backblazeb2.com/b2api/v3/b2_authorize_account', { headers: { Authorization: 'Basic ' + Utilities.base64Encode(id + ':' + key) }, muteHttpExceptions: true }); if (r.getResponseCode() !== 200) fail_('Backblaze does not accept these keys. Copy them again.');
    const a = JSON.parse(r.getContentText()), s = a.apiInfo.storageApi, caps = s.capabilities || []; if (['readFiles', 'writeFiles', 'deleteFiles', 'listFiles'].some(function (c) { return caps.indexOf(c) < 0; })) fail_('This key can not read and write files. Make a key with "Read and Write".');
    let direct = false;
    if (caps.indexOf('writeBuckets') >= 0) try {
      const call = function (n, body) { const x = UrlFetchApp.fetch(s.apiUrl + '/b2api/v3/' + n, { method: 'post', contentType: 'application/json', headers: { Authorization: a.authorizationToken }, payload: JSON.stringify(body), muteHttpExceptions: true }); if (x.getResponseCode() !== 200) throw new Error(x.getContentText().slice(0, 300)); return JSON.parse(x.getContentText()); };
      const k = call('b2_list_buckets', { accountId: a.accountId, bucketName: BUCKET }).buckets[0];
      call('b2_update_bucket', { accountId: a.accountId, bucketId: k.bucketId, corsRules: [{ corsRuleName: 'greylight-website', allowedOrigins: [SITE.replace(/\/$/, '')], allowedOperations: ['s3_get', 's3_head', 's3_put'], allowedHeaders: ['*'], exposeHeaders: ['ETag', 'Content-Length'], maxAgeSeconds: 3600 }] }); direct = true;
    } catch (err) { console.error('CORS', err); }
    p.setProperty('B2_ID', id); p.setProperty('B2_KEY', key); p.setProperty('B2_DIRECT', direct ? 'yes' : ''); day0_ = '';
    b2_('PUT', 'test/hello.txt', null, { contentType: 'text/plain', payload: 'Greylight' }); wipe_('test/'); return { ok: true, connected: true, direct: direct };
  }
  if (b.what === 'whatsapp') {
    const key = text_(b.key, 200); if (key.length < 20 || /\s/.test(key)) fail_('Check the key and paste it again.');
    if (UrlFetchApp.fetch(YCLOUD + 'phoneNumbers?limit=10', { headers: { 'X-API-Key': key }, muteHttpExceptions: true }).getResponseCode() !== 200) fail_('YCloud does not accept this key. Copy it again.');
    p.setProperty('YCLOUD_KEY', key); return { ok: true, bot: true };
  }
  return { ok: true, connected: connected_(), direct: p.getProperty('B2_DIRECT') === 'yes', bot: bot_(), owner: me.owner };
}

/* ---------- the website: words, services, pictures and films ---------- */
const FILMS = ['photography', 'videography', 'design', 'social', 'digital', 'website'];
const TEXTS = { p0: 'Photos that show your product, place or event in its best light.', p1: 'Films and short videos, from the shoot to the final edit.', p2: 'Logos, posts, ads and print that look like one brand.', p3: 'Planning, making and posting content that keeps your page active.', p4: 'Online ads and campaigns that reach the people you want.', p5: 'Websites that work well on every screen, from phone to desktop.' };
function default_() {
  return { services: SERVICES.map(function (n, i) { return { name: n, text: TEXTS['p' + i], film: FILMS[i], photo: '', video: '', on: true }; }), phone: NUMBER, instagram: '', email: '', endTitle: 'Tell us what you need', endText: 'Choose who you want to work with and what you need. Your quotation comes to you on WhatsApp.', bookText: 'Book your appointment', worksTitle: 'Works', prevText: 'See what we have made.', yourText: 'Open and download your photos and videos with your code.', works: true, booking: true, closedText: 'We are not taking new bookings right now. Write to us on WhatsApp.' };
}
function content_() { const l = read_('Website', WHEAD); if (!l.length) return default_(); try { return Object.assign(default_(), JSON.parse(l[l.length - 1].Content)); } catch (err) { return default_(); } }
function allServices_() { return content_().services.map(function (s) { return s.name; }); }
function openServices_() { const c = content_(); if (!c.booking) fail_(c.closedText); return c.services.filter(function (s) { return s.on; }).map(function (s) { return s.name; }); }
function phone_() { const d = content_().phone.replace(/\D/g, ''); return '+' + (d.length === 12 && d.indexOf('91') === 0 ? '91 ' + d.slice(2, 7) + ' ' + d.slice(7) : d.indexOf('965') === 0 ? '965 ' + d.slice(3) : d); }
function media_(c) { const want = []; c.services.forEach(function (s) { [s.photo, s.video].forEach(function (x) { if (x) want.push(x); }); }); return fRows_('site').filter(function (f) { return want.indexOf(f.ID) >= 0; }); }
function site_() { const c = content_(); return { ok: true, content: c, media: connected_() ? media_(c).map(function (f) { return { id: f.ID, type: f.Type, url: sign_('GET', full_(f), null, true), v: f.Small && /^image/.test(f.Type) ? sign_('GET', base_(f) + 'v.jpg', null, true) : '' }; }) : [] }; }
function web_() { const l = read_('Website', WHEAD), f = connected_() ? fRows_('site') : []; return { ok: true, connected: connected_(), content: content_(), first: default_(), media: f.map(function (x) { return fOut_(x, 'all'); }), versions: l.map(function (r) { return { saved: r.Saved, by: r.By, row: r.row }; }).reverse().slice(0, 20) }; }
function webSave_(b, me) {
  let x = b.content || {}; if (b.restore) { const r = read_('Website', WHEAD).filter(function (y) { return y.row === Number(b.restore) && y.Saved === b.saved; })[0]; if (!r) fail_('This version was not found.'); x = JSON.parse(r.Content); }
  const d = default_(), c = {}; ['endTitle', 'endText', 'bookText', 'worksTitle', 'prevText', 'yourText', 'closedText'].forEach(function (k) { c[k] = text_(x[k], /Text$/.test(k) && k !== 'bookText' ? 300 : 60) || d[k]; });
  c.phone = '+' + text_(x.phone, 24).replace(/\D/g, ''); if (!/^\+\d{8,15}$/.test(c.phone)) fail_('Check the WhatsApp number. Start with the country code.');
  c.instagram = text_(x.instagram, 60).replace(/^@|^https?:\/\/(www\.)?instagram\.com\/|[\/?].*$/g, ''); if (c.instagram && !/^[\w.]{1,30}$/.test(c.instagram)) fail_('Check the Instagram name.');
  c.email = text_(x.email, 120); if (c.email && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(c.email)) fail_('Check the email.');
  c.works = x.works !== false; c.booking = x.booking !== false; const files = fRows_('site'), has = function (id, kind) { return files.some(function (f) { return f.ID === id && f.Type.indexOf(kind) === 0; }) ? id : ''; };
  c.services = (Array.isArray(x.services) ? x.services : []).slice(0, 10).map(function (s) { return { name: text_(s.name, 40).replace(/\s*[,:*\n]+\s*/g, ' ').trim(), text: text_(s.text, 160), film: FILMS.indexOf(s.film) >= 0 ? s.film : '', photo: has(s.photo, 'image/'), video: has(s.video, 'video/'), on: s.on !== false }; });
  c.services.forEach(function (s, i) { if (!s.name) fail_('Give every service a name.'); if (c.services.some(function (o, k) { return k < i && o.name.toLowerCase() === s.name.toLowerCase(); })) fail_('Two services have the name ' + s.name + '.'); if (!s.film && !s.photo) fail_('Add a photo for ' + s.name + '.'); });
  if (!c.services.some(function (s) { return s.on; })) fail_('Show at least one service.');
  locked_(function () { append_('Website', WHEAD, { Saved: new Date().toISOString(), By: me.name, Content: JSON.stringify(c) }); const sh = tab_('Website', WHEAD); while (sh.getLastRow() > 41) sh.deleteRow(2); }); return web_();
}
function webFile_(b) { const f = fRows_('site').filter(function (x) { return x.ID === String(b.file); })[0] || fail_('This file was not found.'); if (JSON.stringify(content_()).indexOf(f.ID) >= 0) fail_('The website uses this file now. Choose another one and publish first.'); wipe_(base_(f)); locked_(function () { fDrop_([f.ID]); }); return web_(); }

/* What clients see. Nothing here can change anything, and hidden albums and codes never leave. */
function publicEvents_() {
  const f = fRows_(), on = connected_(); return { ok: true, events: evRows_().filter(function (o) { return o.Shown === 'Website' || o.Shown === 'Work'; }).reverse().map(function (o) { const mine = f.filter(function (x) { return x.Event === o.ID; }), c = on && !o.Code ? cover_(o, mine) : null; return { id: o.ID, work: o.Shown === 'Work', title: o.Title, date: o.Date, locked: !!o.Code, cover: c ? c.v || c.t : '', files: mine.length, links: links_(o).length }; }) };
}
function publicEvent_(b) {
  const o = evRows_().filter(function (r) { return r.ID === String(b.id) && r.Shown !== 'Hidden'; })[0]; if (!o) fail_('This work is not available. Ask Greylight for a new link.');
  if (o.Code) {
    const code = text_(b.code, 30);
    if (!code) return { ok: true, locked: true, title: o.Title, date: o.Date };
    if (Number(CacheService.getScriptCache().get('ev-' + o.ID) || 0) >= 200) fail_('Too many wrong codes. Wait an hour, or ask Greylight.');
    if (code.toLowerCase() !== o.Code.toLowerCase()) { count_('ev-' + o.ID, 200, 3600); fail_('That code is not right.'); }
  }
  const work = o.Shown === 'Work', on = connected_(), l = on ? sort_(fRows_(o.ID)) : [], c = on ? cover_(o, l) : null;
  return { ok: true, work: work, title: o.Title, date: o.Date, about: o.About, cover: c ? c.v || c.t : '', links: links_(o), files: l.filter(function (f) { return !work || (isPic_(f) && (f.Small || /^video/.test(f.Type))); }).map(function (f) { return fOut_(f, work ? 'work' : 'client'); }) };
}
function findEvent_(b) {  // a client types the code and gets the link of that one album
  if (Number(CacheService.getScriptCache().get('ev-find') || 0) >= 300) fail_('Too many wrong codes. Wait an hour, or ask Greylight.');
  const code = text_(b.code, 30).toLowerCase(), o = code.length >= 6 && evRows_().filter(function (r) { return r.Code && r.Shown !== 'Hidden' && r.Code.toLowerCase() === code; })[0];
  if (!o) { count_('ev-find', 300, 3600); fail_('No work was found with this code. Check it, or ask Greylight.'); }
  return { ok: true, id: o.ID };
}
