/*
  GREYLIGHT BACKEND: bookings, prices, quotations, the WhatsApp bot, files and the words and pictures of the website.
  Runs free in Greylight's Google account. The lists live in the Google Sheet "Greylight bookings".
  Files live in the Google Drive of greylightcompany53@gmail.com. The app can only see files it made itself.

  The WhatsApp key is pasted in the private website (Settings) by the owner and kept in Script Properties.
  Never put a key on the website or in this file.
*/
const SITE = 'https://greylight.pages.dev/';
const PEOPLE = ['Taha Kota', 'Ibrahim Calcutta'];
const SERVICES = ['Photography', 'Videography', 'Graphic designing', 'Social media marketing', 'Digital marketing', 'Website designing'];
const DECIMALS = { KWD: 3, INR: 2, USD: 2, AED: 2, SAR: 2 };
const STATUSES = ['New', 'Quotation sent', 'Accepted', 'Finished', 'Cancelled'];
const HEAD = ['Number', 'Received', 'Hired', 'Type', 'Services', 'Client', 'WhatsApp', 'Company', 'Location', 'Date', 'Duration', 'Budget', 'Details', 'Status', 'Currency', 'Prices', 'Total', 'Valid until', 'Note', 'Quoted at', 'Quoted by', 'Sent by', 'Private note'];
const EHEAD = ['ID', 'Title', 'Client', 'Date', 'About', 'Folder', 'Shown', 'Code', 'Links', 'Cover', 'Files', 'Size', 'Created'];
const FHEAD = ['ID', 'Event', 'Name', 'Ext', 'Size', 'Type', 'Small', 'Created', 'Drive'];
const WHEAD = ['Saved', 'By', 'Content'];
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
  tab_('Events', EHEAD); tab_('Files', FHEAD).getRange(1, FHEAD.length).setValue('Drive'); root_('EVENTS_FOLDER', 'Greylight events'); root_('SMALL_FOLDER', 'Greylight website pictures'); tab_('Website', WHEAD); sh.getRange(1, HEAD.length).setValue(HEAD[HEAD.length - 1]);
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
      const run = { list: list_, add: add_, quote: quote_, status: status_, note: note_, remove: remove_, pdf: pdfAction_, team: team_, saveTeam: saveTeam_, logout: logout_, keys: keys_, evList: evList_, evOpen: evOpen_, evSave: evSave_, evDelete: evDelete_, upStart: upStart_, upStatus: upStatus_, upChunk: upChunk_, upDone: upDone_, upStop: upStop_, evFile: evFile_, store: store_, tidy: tidy_, web: web_, webSave: webSave_, webFile: webFile_ }[b.action];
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

/* ---------- files: kept in the Google Drive of greylightcompany53@gmail.com. The app only sees files it made itself. ---------- */
const DRIVE = 'https://www.googleapis.com/drive/v3/', UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files', DIR = 'application/vnd.google-apps.folder';
function req_(method, path, body) { const o = { url: DRIVE + path, method: method, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true }; if (body) { o.contentType = 'application/json'; o.payload = JSON.stringify(body); } return o; }
function ok_(r) {
  const t = r.getContentText(); if (r.getResponseCode() < 300) return t ? JSON.parse(t) : {};
  console.error('Drive', r.getResponseCode(), t.slice(0, 400)); const e = new Error(/storageQuota/i.test(t) ? 'Your Google Drive is full. Delete something first.' : 'Google Drive did not answer. Try again.'); e.shown = true; e.code = r.getResponseCode(); throw e;
}
function drive_(method, path, body) { const o = req_(method, path, body); return ok_(UrlFetchApp.fetch(o.url, o)); }
function every_(list) { for (let i = 0; i < list.length; i += 40) UrlFetchApp.fetchAll(list.slice(i, i + 40)).forEach(function (r) { if (r.getResponseCode() !== 404) ok_(r); }); }
function folder_(name, parent) { return drive_('post', 'files?fields=id', { name: name, mimeType: DIR, parents: parent ? [parent] : undefined }).id; }
function root_(key, name) {
  const p = props_(); let id = p.getProperty(key); if (id) try { if (!drive_('get', 'files/' + id + '?fields=id,trashed').trashed) return id; } catch (err) { if (err.code !== 404) throw err; }
  id = folder_(name); p.setProperty(key, id); return id;
}
function open_(id, on) {
  const have = (drive_('get', 'files/' + id + '/permissions?fields=permissions(id,type)').permissions || []).filter(function (x) { return x.type === 'anyone'; });
  if (on && !have.length) drive_('post', 'files/' + id + '/permissions', { type: 'anyone', role: 'reader' }); if (!on) have.forEach(function (x) { drive_('delete', 'files/' + id + '/permissions/' + x.id); });
}
function dirs_(o) { const p = String(o.Folder).split(' '); return { full: p[0], small: p[1] }; }  // the real files, and the small pictures for looking
/* Client files: both folders open with the link. Previous work: only small pictures and films. Hidden: closed. */
function access_(o, was) {
  const d = dirs_(o), now = o.Shown; open_(d.small, now !== 'Hidden'); open_(d.full, now === 'Link' || now === 'Website');
  if (now === 'Work' || was === 'Work') fRows_(o.ID).filter(isFilm_).forEach(function (f) { open_(ids_(f).o, now === 'Work'); });
}
function room_() { const q = drive_('get', 'about?fields=storageQuota').storageQuota; return { used: Number(q.usage) || 0, limit: Number(q.limit) || 0 }; }
function seen_(folder) {  // what is really in a Drive folder, by the number we gave each file
  const out = {}; let page = '';
  do {
    const r = drive_('get', 'files?pageSize=1000&fields=nextPageToken,files(id,size,appProperties)&q=' + encodeURIComponent("'" + folder + "' in parents and trashed = false") + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
    (r.files || []).forEach(function (f) { const a = f.appProperties || {}; if (a.gl) out[a.gl + a.kind] = { id: f.id, size: Number(f.size) || 0 }; }); page = r.nextPageToken || '';
  } while (page); return out;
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
function ids_(f) { try { return JSON.parse(f.Drive || '{}'); } catch (err) { return {}; } }
function isFilm_(f) { return /^video\//.test(f.Type); }
function thumb_(id, w) { return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w' + w; }
function down_(id) { return 'https://drive.usercontent.google.com/download?id=' + encodeURIComponent(id) + '&export=download&confirm=t'; }
/* t: small picture, v: big picture for looking, p: player, d: the real file. Previous work never gets d, and never the number of an original photo. */
function fOut_(f, how) {
  const i = ids_(f), work = how === 'work', o = { id: f.ID, size: Number(f.Size) || 0, type: f.Type }, pic = /^image\//.test(f.Type) && f.Type !== 'image/svg+xml', src = i.t || (!work && (pic || isFilm_(f)) ? i.o : '');
  if (src) o.t = thumb_(src, 640); if (pic && (i.v || !work)) o.v = thumb_(i.v || i.o, 2000); if (f.Small) o.s = 1;
  if (/^(video|audio)\//.test(f.Type)) o.p = 'https://drive.google.com/file/d/' + encodeURIComponent(i.o) + '/preview'; if (!work) { o.name = f.Name; o.d = down_(i.o); } return o;
}
function sort_(l) { const c = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }); return l.sort(function (a, b) { return c.compare(a.Name, b.Name); }); }
function cover_(o, files) { const f = o.Cover && files.filter(function (x) { return x.ID === o.Cover; })[0]; if (!f || !f.Small) return null; const i = ids_(f); return { t: thumb_(i.t, 800), v: thumb_(i.v || i.t, 2000) }; }
function evOut_(o, files) {
  const mine = files.filter(function (f) { return f.Event === o.ID; });
  return { id: o.ID, title: o.Title, client: o.Client, date: o.Date, about: o.About, shown: o.Shown, code: o.Code, links: links_(o), coverId: o.Cover, cover: o.Shown === 'Hidden' ? null : cover_(o, mine), files: mine.length, size: used_(mine) };
}
function count_files_(id) {  // keeps the totals and the cover right after every change
  const o = evFind_(id), l = sort_(fRows_(id)), pics = l.filter(function (f) { return f.Small; }), set = { Files: String(l.length), Size: String(used_(l)) };
  set.Cover = pics.some(function (f) { return f.ID === o.Cover; }) ? o.Cover : (pics.filter(function (f) { return /^image/.test(f.Type); })[0] || pics[0] || { ID: '' }).ID; evSet_(o.row, set); return Object.assign(o, set);
}
function used_(files) { return files.reduce(function (a, f) { return a + Number(f.Size); }, 0); }
function evList_() { const f = fRows_(), q = room_(); return { ok: true, used: q.used, limit: q.limit, events: evRows_().reverse().map(function (o) { return evOut_(o, f); }) }; }
function evOpen_(b) { const o = evFind_(b.id), l = sort_(fRows_(o.ID)); return { ok: true, event: evOut_(o, l), list: l.map(function (f) { return fOut_(f, 'all'); }) }; }
function evSave_(b) {
  const e = b.event || {}, set = { Title: text_(e.title, 100), Client: text_(e.client, 100), Date: /^\d{4}-\d\d-\d\d$/.test(e.date) ? e.date : '', About: text_(e.about, 1000), Shown: ['Work', 'Website', 'Link', 'Hidden'].indexOf(e.shown) >= 0 ? e.shown : 'Hidden', Code: text_(e.code, 30) };
  if (!set.Title) fail_('Give it a name.');
  if (set.Shown === 'Work') set.Code = '';
  if (set.Code && set.Code.length < 6) fail_('Make the code 6 characters or longer.');
  const links = (Array.isArray(e.links) ? e.links : []).slice(0, 100).map(function (x) { return { title: text_(x.title, 100), url: text_(x.url, 1000) }; }).filter(function (x) { return x.url; });
  links.forEach(function (x) { if (!/^https:\/\/[^\s"<>]+$/.test(x.url)) fail_('Links must start with https://'); });
  set.Links = JSON.stringify(links); let id = String(b.id || '');
  const taken = function () { if (set.Code && evRows_().some(function (r) { return r.ID !== id && r.Code.toLowerCase() === set.Code.toLowerCase(); })) fail_('Another album already uses this code. Choose a different one.'); }; taken();
  if (!id) {
    const o = Object.assign({ ID: Utilities.getUuid().replace(/-/g, '').slice(0, 12), Files: '0', Size: '0', Created: new Date().toISOString() }, set);
    o.Folder = folder_(set.Title, root_('EVENTS_FOLDER', 'Greylight events')) + ' ' + folder_(set.Title, root_('SMALL_FOLDER', 'Greylight website pictures')); access_(o, '');
    locked_(function () { taken(); append_('Events', EHEAD, o); }); id = o.ID;
  } else {
    const old = evFind_(id), d = dirs_(old); if (old.Shown !== set.Shown) access_(Object.assign({}, old, { Shown: set.Shown }), old.Shown);
    if (old.Title !== set.Title) every_([req_('patch', 'files/' + d.full, { name: set.Title }), req_('patch', 'files/' + d.small, { name: set.Title })]);
    locked_(function () { taken(); evSet_(evFind_(id).row, set); });
  }
  return { ok: true, event: evOut_(evFind_(id), fRows_(id)) };
}
function fDrop_(ids) { const sh = tab_('Files', FHEAD); fRows_().filter(function (f) { return ids.indexOf(f.ID) >= 0; }).reverse().forEach(function (f) { sh.deleteRow(f.row); }); }
function gone_(list) { const all = []; list.forEach(function (f) { const i = ids_(f); ['o', 't', 'v'].forEach(function (k) { if (i[k]) all.push(req_('delete', 'files/' + i[k])); }); }); every_(all); }  // for good, so the space is free again
function evDelete_(b) {
  const o = evFind_(b.id), d = dirs_(o); every_([d.full, d.small].filter(Boolean).map(function (x) { return req_('delete', 'files/' + x); }));
  return locked_(function () { fDrop_(fRows_(o.ID).map(function (f) { return f.ID; })); tab_('Events', EHEAD).deleteRow(evFind_(b.id).row); return { ok: true }; });
}
function evFile_(b) {
  const o = evFind_(b.id), want = (Array.isArray(b.files) ? b.files : [b.file]).slice(0, 1000).map(String), list = fRows_(o.ID).filter(function (f) { return want.indexOf(f.ID) >= 0; });
  if (!list.length || list.length !== want.length) fail_('This file is not in this album.');
  if (b.what === 'delete') { gone_(list); locked_(function () { fDrop_(want); }); }
  else if (b.what === 'rename') { const n = text_(b.name, 200).replace(/[\/\\]/g, '-'); if (!n) fail_('Give the file a name.'); drive_('patch', 'files/' + ids_(list[0]).o, { name: n }); locked_(function () { tab_('Files', FHEAD).getRange(fRows_(o.ID).filter(function (f) { return f.ID === want[0]; })[0].row, 3).setValue(cell_(n)); }); }
  else if (b.what === 'cover') { if (!list[0].Small) fail_('This file has no picture.'); locked_(function () { evSet_(evFind_(b.id).row, { Cover: want[0] }); }); }
  else fail_('Unknown action');
  locked_(function () { count_files_(o.ID); }); return evOpen_(b);
}

/* ---------- uploads: the browser sends files straight to Drive. If it cannot, the same upload continues in pieces through here. ---------- */
function where_(event) { if (event !== 'site') return dirs_(evFind_(event)); const s = root_('SITE_FOLDER', 'Greylight website films and photos'); return { full: s, small: s }; }
function upStart_(b) {  // up to 20 files at once
  const site = b.id === 'site', list = (Array.isArray(b.files) ? b.files : []).slice(0, 20), at = where_(String(b.id)); if (!list.length) fail_('Choose a file.');
  if (site) open_(at.full, true); const q = room_(); let left = q.limit ? q.limit - q.used : 1e15; const asks = [], items = list.map(function (x) {
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(x.type) ? x.type : 'application/octet-stream', size = Number(x.size), name = text_(x.name, 200).replace(/[\/\\]/g, '-') || 'File'; if (!(size > 0)) return { error: 'This file is empty.' };
    if (site && size > 24e6) return { error: 'Files for the website must be smaller than 24 MB. Make the film shorter or smaller.' };
    if (size > left) return { error: 'Not enough space in your Google Drive. ' + Math.max(0, left / 1073741824).toFixed(1) + ' GB is free and this file needs ' + (size / 1073741824).toFixed(1) + ' GB. Delete old files first, or add this file as a link.' }; left -= size;
    const f = { ID: Utilities.getUuid().replace(/-/g, '').slice(0, 16), Event: String(b.id), Name: name, Ext: ((/\.([A-Za-z0-9]{1,8})$/.exec(name) || [])[1] || '').toLowerCase(), Size: String(size), Type: type }, out = { file: f, up: {} };
    [['o', at.full, name, type, size], ['t', at.small, name + ' small.jpg', 'image/jpeg'], ['v', at.small, name + ' big.jpg', 'image/jpeg']].forEach(function (y) {
      if (y[0] !== 'o' && !(/^image\//.test(type) || (y[0] === 't' && isFilm_(f)))) return; const h = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Type': y[3], Origin: SITE.replace(/\/$/, '') }; if (y[4]) h['X-Upload-Content-Length'] = String(y[4]);
      asks.push([out, y[0], { url: UPLOAD + '?uploadType=resumable&fields=id', method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true, headers: h, payload: JSON.stringify({ name: y[2], parents: [y[1]], appProperties: { gl: f.ID, kind: y[0] } }) }]);
    }); return out;
  });
  if (asks.length) UrlFetchApp.fetchAll(asks.map(function (a) { return a[2]; })).forEach(function (r, k) { const h = r.getHeaders(), u = h.Location || h.location; if (r.getResponseCode() < 300 && u) asks[k][0].up[asks[k][1]] = u; else { console.error('Upload', r.getResponseCode(), r.getContentText().slice(0, 300)); if (asks[k][1] === 'o') asks[k][0].error = 'Google Drive did not start this upload. Try again.'; } });
  return { ok: true, items: items };
}
function put_(url, o) {
  if (String(url).indexOf(UPLOAD + '?') !== 0) fail_('Unknown upload');
  const r = UrlFetchApp.fetch(url, Object.assign({ method: 'put', muteHttpExceptions: true, followRedirects: false }, o)), c = r.getResponseCode(), h = r.getHeaders();
  if (c === 200 || c === 201) return { ok: true, done: true };
  if (c === 308) { const m = /-(\d+)$/.exec(h.Range || h.range || ''); return { ok: true, done: false, next: m ? Number(m[1]) + 1 : 0 }; }
  console.error('Upload piece', c, r.getContentText().slice(0, 400)); return fail_('The upload stopped. Start this file again.');
}
function upStatus_(b) { return put_(b.url, { headers: { 'Content-Range': 'bytes */' + Number(b.size) } }); }
function upChunk_(b) { const bytes = Utilities.base64Decode(b.data), from = Number(b.start); return put_(b.url, { contentType: 'application/octet-stream', payload: bytes, headers: { 'Content-Range': 'bytes ' + from + '-' + (from + bytes.length - 1) + '/' + Number(b.size) } }); }
function upCheck_(x) { const f = {}; FHEAD.forEach(function (h) { f[h] = text_((x || {})[h], 220); }); if (!/^[0-9a-f]{16}$/.test(f.ID) || !/^(site|[0-9a-f]{12})$/.test(f.Event) || !/^[\w.+-]+\/[\w.+-]+$/.test(f.Type)) fail_('Unknown upload'); return f; }
function upDone_(b) {
  const list = (Array.isArray(b.items) ? b.items : []).slice(0, 20).map(function (x) { return upCheck_(x.file); }), ev = String(b.id); if (!list.length || list.some(function (f) { return f.Event !== ev; })) fail_('Unknown upload');
  const at = where_(ev), full = seen_(at.full), small = at.small === at.full ? full : seen_(at.small), failed = [], good = list.filter(function (f) {
    const o = full[f.ID + 'o'], t = small[f.ID + 't'], v = small[f.ID + 'v']; if (!o) { failed.push(f.ID); return false; } const i = { o: o.id }; if (t) i.t = t.id; if (v) i.v = v.id;
    f.Size = String(o.size + (t ? t.size : 0) + (v ? v.size : 0)); f.Small = t && (v || isFilm_(f)) ? 'yes' : ''; f.Drive = JSON.stringify(i); f.Created = new Date().toISOString(); f.Name = f.Name.replace(/[\/\\]/g, '-'); return true;
  });
  if (ev !== 'site' && evFind_(ev).Shown === 'Work') good.filter(isFilm_).forEach(function (f) { open_(ids_(f).o, true); });
  locked_(function () {
    const old = {}; fRows_(ev).forEach(function (x) { old[x.ID] = 1; }); const add = good.filter(function (f) { return !old[f.ID]; }), sh = tab_('Files', FHEAD);
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, FHEAD.length).setValues(add.map(function (f) { return FHEAD.map(function (h) { return cell_(f[h] || ''); }); })); if (ev !== 'site') count_files_(ev);
  });
  return { ok: true, done: good.map(function (f) { return f.ID; }), failed: failed, files: good.length < 4 ? good.map(function (f) { return fOut_(f, 'all'); }) : [] };
}
function upStop_(b) { const f = upCheck_(b.file); if (fRows_(f.Event).some(function (x) { return x.ID === f.ID; })) return { ok: true }; every_((drive_('get', 'files?fields=files(id)&q=' + encodeURIComponent("appProperties has { key='gl' and value='" + f.ID + "' }")).files || []).map(function (x) { return req_('delete', 'files/' + x.id); })); return { ok: true }; }
function store_() {
  const f = fRows_(), ev = {}, q = room_(); evRows_().forEach(function (e) { ev[e.ID] = e.Title; });
  const by = {}; f.forEach(function (x) { by[x.Event] = (by[x.Event] || 0) + Number(x.Size); });
  return { ok: true, used: q.used, limit: q.limit, other: Math.max(0, q.used - used_(f)), files: f.length, albums: Object.keys(by).map(function (k) { return { id: k, title: k === 'site' ? 'Pictures and films of the website' : ev[k] || 'Deleted album', size: by[k] }; }).sort(function (a, b) { return b.size - a.size; }), big: f.filter(function (x) { return x.Event !== 'site'; }).sort(function (a, b) { return b.Size - a.Size; }).slice(0, 10).map(function (x) { return { id: x.ID, event: x.Event, album: ev[x.Event] || '', name: x.Name, size: Number(x.Size) }; }) };
}
function tidy_() {  // removes what stopped uploads left behind, and website pictures no version uses any more. Only files this app made and marked.
  const versions = read_('Website', WHEAD).map(function (r) { return r.Content; }).join(' '), old = fRows_('site').filter(function (f) { return versions.indexOf(f.ID) < 0 && Date.now() - new Date(f.Created) > 864e5; }).map(function (f) { return f.ID; }), keep = {}, kill = []; let freed = 0, page = '';
  fRows_().forEach(function (f) { if (old.indexOf(f.ID) < 0) keep[f.ID] = 1; });
  do {
    const r = drive_('get', 'files?pageSize=1000&fields=nextPageToken,files(id,size,createdTime,appProperties)&q=' + encodeURIComponent("mimeType != '" + DIR + "'") + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
    (r.files || []).forEach(function (f) { const g = (f.appProperties || {}).gl; if (g && !keep[g] && Date.now() - new Date(f.createdTime) > 864e5) { kill.push(req_('delete', 'files/' + f.id)); freed += Number(f.size) || 0; } }); page = r.nextPageToken || '';
  } while (page);
  every_(kill); if (old.length) locked_(function () { fDrop_(old); }); return Object.assign(store_(), { freed: freed });
}

/* ---------- the WhatsApp key: only the owner, tested before it is kept, and never shown again ---------- */
function keys_(b, me) {
  if (b.what === 'whatsapp') {
    if (!me.owner) fail_('Only ' + owner_() + ' can change this.'); const key = text_(b.key, 200); if (key.length < 20 || /\s/.test(key)) fail_('Check the key and paste it again.');
    if (UrlFetchApp.fetch(YCLOUD + 'phoneNumbers?limit=10', { headers: { 'X-API-Key': key }, muteHttpExceptions: true }).getResponseCode() !== 200) fail_('YCloud does not accept this key. Copy it again.');
    props_().setProperty('YCLOUD_KEY', key); return { ok: true, bot: true };
  }
  const q = room_(); return { ok: true, used: q.used, limit: q.limit, account: owner_(), bot: bot_(), owner: me.owner };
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
function site_() { const c = content_(); return { ok: true, content: c, media: media_(c).map(function (f) { const i = ids_(f); return { id: f.ID, type: f.Type, url: down_(i.o), v: i.v ? down_(i.v) : '' }; }) }; }
function web_() { const l = read_('Website', WHEAD), f = fRows_('site'); return { ok: true, content: content_(), first: default_(), media: f.map(function (x) { return fOut_(x, 'all'); }), versions: l.map(function (r) { return { saved: r.Saved, by: r.By, row: r.row }; }).reverse().slice(0, 20) }; }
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
function webFile_(b) { const f = fRows_('site').filter(function (x) { return x.ID === String(b.file); })[0] || fail_('This file was not found.'); if (JSON.stringify(content_()).indexOf(f.ID) >= 0) fail_('The website uses this file now. Choose another one and publish first.'); gone_([f]); locked_(function () { fDrop_([f.ID]); }); return web_(); }

/* What clients see. Nothing here can change anything, and hidden albums and codes never leave. */
function publicEvents_() {
  const f = fRows_(); return { ok: true, events: evRows_().filter(function (o) { return o.Shown === 'Website' || o.Shown === 'Work'; }).reverse().map(function (o) { const mine = f.filter(function (x) { return x.Event === o.ID; }), c = !o.Code ? cover_(o, mine) : null; return { id: o.ID, work: o.Shown === 'Work', title: o.Title, date: o.Date, locked: !!o.Code, cover: c ? c.t : '', files: mine.length, links: links_(o).length }; }) };
}
function publicEvent_(b) {
  const o = evRows_().filter(function (r) { return r.ID === String(b.id) && r.Shown !== 'Hidden'; })[0]; if (!o) fail_('This work is not available. Ask Greylight for a new link.');
  if (o.Code) {
    const code = text_(b.code, 30);
    if (!code) return { ok: true, locked: true, title: o.Title, date: o.Date };
    if (Number(CacheService.getScriptCache().get('ev-' + o.ID) || 0) >= 200) fail_('Too many wrong codes. Wait an hour, or ask Greylight.');
    if (code.toLowerCase() !== o.Code.toLowerCase()) { count_('ev-' + o.ID, 200, 3600); fail_('That code is not right.'); }
  }
  const work = o.Shown === 'Work', l = sort_(fRows_(o.ID)), c = cover_(o, l);
  return { ok: true, work: work, title: o.Title, date: o.Date, about: o.About, cover: c ? c.v : '', folder: work ? '' : 'https://drive.google.com/drive/folders/' + encodeURIComponent(dirs_(o).full), links: links_(o), files: l.filter(function (f) { return !work || isFilm_(f) || (/^image/.test(f.Type) && f.Small); }).map(function (f) { return fOut_(f, work ? 'work' : 'client'); }) };
}
function findEvent_(b) {  // a client types the code and gets the link of that one album
  if (Number(CacheService.getScriptCache().get('ev-find') || 0) >= 300) fail_('Too many wrong codes. Wait an hour, or ask Greylight.');
  const code = text_(b.code, 30).toLowerCase(), o = code.length >= 6 && evRows_().filter(function (r) { return r.Code && r.Shown !== 'Hidden' && r.Code.toLowerCase() === code; })[0];
  if (!o) { count_('ev-find', 300, 3600); fail_('No work was found with this code. Check it, or ask Greylight.'); }
  return { ok: true, id: o.ID };
}
