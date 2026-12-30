/*
  GREYLIGHT BACKEND: bookings, prices, quotations and the WhatsApp bot.
  Runs free in Greylight's Google account. Every booking is a row in the "Bookings" sheet.
  First run: choose "setup" and press Run. Then Deploy > New deployment > Web app (Execute as: Me, Access: Anyone).

  WhatsApp bot: add YCLOUD_KEY in Project Settings > Script Properties.
  Until then the private page opens WhatsApp with the quotation written and you press send.
  Never put the key on the website or in this file.
*/
const SITE = 'https://greylightapp.github.io/studio/';
const PEOPLE = ['Taha Kota', 'Ibrahim Calcutta'];
const SERVICES = ['Photography', 'Videography', 'Graphic designing', 'Social media marketing', 'Digital marketing', 'Website designing'];
const DECIMALS = { KWD: 3, INR: 2, USD: 2, AED: 2, SAR: 2 };
const STATUSES = ['New', 'Quotation sent', 'Accepted', 'Finished', 'Cancelled'];
const HEAD = ['Number', 'Received', 'Hired', 'Type', 'Services', 'Client', 'WhatsApp', 'Company', 'Location', 'Date', 'Duration', 'Budget', 'Details', 'Status', 'Currency', 'Prices', 'Total', 'Valid until', 'Note', 'Quoted at', 'Quoted by', 'Sent by'];
const EHEAD = ['ID', 'Title', 'Client', 'Date', 'About', 'Folder', 'Shown', 'Code', 'Links', 'Cover', 'Files', 'Size', 'Created'];
const DRIVE = 'https://www.googleapis.com/drive/v3/', UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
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
  events_(); root_();
  console.log('Ready. Owner: ' + p.getProperty('OWNER'));
}
function doGet() { return ContentService.createTextOutput('Greylight backend is running.'); }
function doPost(e) {
  let out;
  try {
    const b = JSON.parse(e.postData.contents);
    if (b.action === 'submit') out = submit_(b);
    else if (b.action === 'events') out = publicEvents_();
    else if (b.action === 'event') out = publicEvent_(b);
    else if (b.action === 'find') out = findEvent_(b);
    else if (b.action === 'code') out = code_(b);
    else if (b.action === 'login') out = login_(b);
    else {
      const me = who_(b.token);
      const run = { list: list_, quote: quote_, status: status_, pdf: pdfAction_, team: team_, saveTeam: saveTeam_, logout: logout_, evList: evList_, evOpen: evOpen_, evSave: evSave_, evDelete: evDelete_, upStart: upStart_, upStatus: upStatus_, upChunk: upChunk_, evFile: evFile_ }[b.action];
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
  const services = SERVICES.filter(function (s) { return (l.services || []).indexOf(s) >= 0; });
  const o = { Hired: l.person, Type: l.kind === 'Project-based work' ? l.kind : 'Hire as a freelancer', Services: services.join(', '), Client: text_(l.name, 80), WhatsApp: '+' + text_(l.phone, 24).replace(/\D/g, ''), Company: text_(l.company, 100), Location: text_(l.place, 120), Date: text_(l.date, 10), Duration: text_(l.duration, 80), Budget: text_(l.budget, 60), Details: text_(l.details, 1500), Status: 'New', Received: new Date().toISOString() };
  if (!services.length || !o.Client || !o.Details || !/^\+\d{8,15}$/.test(o.WhatsApp)) fail_('Some details are missing.');
  const again = 't-' + hash_(text_(b.token, 80)), c = CacheService.getScriptCache();
  const fresh = locked_(function () {
    if (c.get(again)) { o.Number = c.get(again); return false; }  // the same booking pressed twice
    if (!count_('submits', 40, 3600)) fail_('Too many requests right now.');
    const p = props_(), n = Number(p.getProperty('LAST') || 1000) + 1; p.setProperty('LAST', String(n)); o.Number = 'GL-' + n;
    sheet_().appendRow(HEAD.map(function (h) { return cell_(o[h] || ''); }));
    c.put(again, o.Number, 21600); return true;
  });
  if (fresh) {
    const t = emails_();
    mail_({ to: t[o.Hired] || owner_(), name: 'Greylight website', subject: o.Client + ' wants to hire ' + o.Hired + ' (' + o.Number + ')',
      body: 'New booking ' + o.Number + '\n\n' + o.Client + ' wants to hire ' + o.Hired + ' for ' + o.Services + '.\n\nType: ' + o.Type + '\nWhatsApp: ' + o.WhatsApp + (o.Company ? '\nCompany: ' + o.Company : '') + '\nLocation: ' + o.Location + '\nDate: ' + o.Date + (o.Duration ? '\nFor: ' + o.Duration : '') + (o.Budget ? '\nBudget: ' + o.Budget : '') + '\n\n' + o.Details + '\n\nOpen it and give your final price:\n' + SITE + 'admin/#' + o.Number });
  }
  return { ok: true, id: o.Number };
}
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
    (o.Note ? '<p>' + esc_(o.Note).replace(/\n/g, '<br>') + '</p>' : '') + '<p>Valid until ' + esc_(day_(o['Valid until'])) + '</p><p style="margin-top:40px">' + esc_(o.Hired) + '<br>Greylight, WhatsApp +91 88249 21392</p></body></html>';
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

/* ---------- events: files clients can download, kept in Greylight's Google Drive ---------- */
function drive_(method, path, body) {
  const o = { method: method, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
  if (body) { o.contentType = 'application/json'; o.payload = JSON.stringify(body); }
  const r = UrlFetchApp.fetch(DRIVE + path, o), t = r.getContentText(); if (r.getResponseCode() < 300) return t ? JSON.parse(t) : {};
  console.error('Drive', r.getResponseCode(), t.slice(0, 400)); const e = new Error('Google Drive did not answer. Try again.'); e.shown = true; e.code = r.getResponseCode(); throw e;
}
function events_() {
  const b = SpreadsheetApp.openById(props_().getProperty('SHEET_ID')), sh = b.getSheetByName('Events') || b.insertSheet('Events');
  if (!sh.getLastRow()) { sh.appendRow(EHEAD); sh.setFrozenRows(1); } return sh;
}
function root_() {
  const p = props_(); let id = p.getProperty('EVENTS_FOLDER');
  if (!id) { id = drive_('post', 'files?fields=id', { name: 'Greylight events', mimeType: 'application/vnd.google-apps.folder' }).id; p.setProperty('EVENTS_FOLDER', id); }
  return id;
}
function evRows_() { return events_().getDataRange().getDisplayValues().slice(1).map(function (r, i) { const o = { row: i + 2 }; EHEAD.forEach(function (h, k) { o[h] = r[k] || ''; }); return o; }); }
function evFind_(id) { return evRows_().filter(function (r) { return r.ID && r.ID === String(id); })[0] || fail_('This event was not found.'); }
function evSet_(row, o) { const sh = events_(); Object.keys(o).forEach(function (h) { sh.getRange(row, EHEAD.indexOf(h) + 1).setValue(cell_(o[h])); }); }
function links_(o) { try { return JSON.parse(o.Links || '[]'); } catch (err) { return []; } }
function evOut_(o) { return { id: o.ID, title: o.Title, client: o.Client, date: o.Date, about: o.About, shown: o.Shown, code: o.Code, links: links_(o), cover: o.Cover, files: Number(o.Files) || 0, size: Number(o.Size) || 0, folder: o.Folder }; }
function files_(folder) {
  let all = [], page = '';
  do {
    const r = drive_('get', 'files?pageSize=1000&orderBy=name_natural&fields=nextPageToken,files(id,name,size,mimeType,createdTime)&q=' + encodeURIComponent("'" + folder + "' in parents and trashed = false") + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
    all = all.concat(r.files || []); page = r.nextPageToken || '';
  } while (page);
  return all.map(function (f) { return { id: f.id, name: f.name, size: Number(f.size) || 0, type: f.mimeType || '' }; });
}
function count_files_(o) {  // reads Drive again and keeps the totals and the cover right
  const list = files_(o.Folder), pics = list.filter(function (f) { return /^(image|video)\//.test(f.type); }), set = { Files: String(list.length), Size: String(list.reduce(function (a, f) { return a + f.size; }, 0)) };
  set.Cover = pics.some(function (f) { return f.id === o.Cover; }) ? o.Cover : (pics.filter(function (f) { return /^image/.test(f.type); })[0] || pics[0] || { id: '' }).id;
  if (['Files', 'Size', 'Cover'].some(function (k) { return set[k] !== o[k]; })) locked_(function () { evSet_(evFind_(o.ID).row, set); });
  Object.assign(o, set); return list;
}
function access_(folder, open) {
  const have = (drive_('get', 'files/' + folder + '/permissions?fields=permissions(id,type)').permissions || []).filter(function (x) { return x.type === 'anyone'; });
  if (open && !have.length) drive_('post', 'files/' + folder + '/permissions', { type: 'anyone', role: 'reader' });
  if (!open) have.forEach(function (x) { drive_('delete', 'files/' + folder + '/permissions/' + x.id); });
}
function storage_() { try { const q = drive_('get', 'about?fields=storageQuota').storageQuota; return { used: Number(q.usage) || 0, limit: Number(q.limit) || 0 }; } catch (err) { return { used: 0, limit: 0 }; } }
function evList_() { return { ok: true, storage: storage_(), events: evRows_().filter(function (o) { return o.ID; }).reverse().map(evOut_) }; }
function evOpen_(b) { const o = evFind_(b.id), list = count_files_(o); return { ok: true, event: evOut_(o), list: list }; }
function evSave_(b) {
  const e = b.event || {}, set = { Title: text_(e.title, 100), Client: text_(e.client, 100), Date: /^\d{4}-\d\d-\d\d$/.test(e.date) ? e.date : '', About: text_(e.about, 1000), Shown: ['Work', 'Website', 'Link', 'Hidden'].indexOf(e.shown) >= 0 ? e.shown : 'Hidden', Code: text_(e.code, 30) };
  if (!set.Title) fail_('Give the event a name.');
  if (set.Code && set.Code.length < 6) fail_('Make the code 6 characters or longer.');
  if (set.Shown === 'Work') set.Code = '';
  if (set.Code && evRows_().some(function (r) { return r.ID !== String(b.id || '') && r.Code.toLowerCase() === set.Code.toLowerCase(); })) fail_('Another event already uses this code. Choose a different one.');
  const links = (Array.isArray(e.links) ? e.links : []).slice(0, 100).map(function (x) { return { title: text_(x.title, 100), url: text_(x.url, 1000) }; }).filter(function (x) { return x.url; });
  links.forEach(function (x) { if (!/^https:\/\/[^\s"<>]+$/.test(x.url)) fail_('Links must start with https://'); });
  set.Links = JSON.stringify(links);
  let id = b.id;
  if (!id) {
    id = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
    const folder = drive_('post', 'files?fields=id', { name: set.Title, mimeType: 'application/vnd.google-apps.folder', parents: [root_()] }).id;
    if (set.Shown !== 'Hidden') access_(folder, true);
    locked_(function () { const o = Object.assign({ ID: id, Folder: folder, Files: '0', Size: '0', Created: new Date().toISOString() }, set); events_().appendRow(EHEAD.map(function (h) { return cell_(o[h] || ''); })); });
  } else {
    const old = evFind_(id);
    if ((old.Shown === 'Hidden') !== (set.Shown === 'Hidden')) access_(old.Folder, set.Shown !== 'Hidden');
    if (old.Title !== set.Title) drive_('patch', 'files/' + old.Folder, { name: set.Title });
    locked_(function () { evSet_(evFind_(id).row, set); });
  }
  return { ok: true, event: evOut_(evFind_(id)) };
}
function evDelete_(b) {
  const o = evFind_(b.id);
  try { drive_('patch', 'files/' + o.Folder, { trashed: true }); } catch (err) { if (err.code !== 404) throw err; }
  locked_(function () { events_().deleteRow(evFind_(b.id).row); }); return { ok: true };
}
function evFile_(b) {
  const o = evFind_(b.id), f = drive_('get', 'files/' + encodeURIComponent(text_(b.file, 100)) + '?fields=id,parents,mimeType');
  if ((f.parents || []).indexOf(o.Folder) < 0) fail_('This file is not in this event.');
  if (b.what === 'delete') drive_('patch', 'files/' + f.id, { trashed: true });
  else if (b.what === 'rename') { const n = text_(b.name, 200).replace(/[\/\\]/g, '-'); if (!n) fail_('Give the file a name.'); drive_('patch', 'files/' + f.id, { name: n }); }
  else if (b.what === 'cover') { o.Cover = f.id; locked_(function () { evSet_(evFind_(b.id).row, { Cover: f.id }); }); }
  else fail_('Unknown action');
  return evOpen_(b);
}
/* Uploads go straight from the browser to Google Drive. If a browser cannot do that, the same upload continues in pieces through here. */
function upStart_(b) {
  const o = evFind_(b.id), size = Number(b.size); if (!(size > 0)) fail_('This file is empty.');
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(b.type) ? b.type : 'application/octet-stream', q = storage_();
  if (q.limit && q.used + size > q.limit) fail_('Not enough space left in Greylight\'s Google Drive for this file. Free some space, or add the file as a link.');
  const r = UrlFetchApp.fetch(UPLOAD + '?uploadType=resumable&fields=id', { method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true, payload: JSON.stringify({ name: text_(b.name, 200).replace(/[\/\\]/g, '-') || 'File', parents: [o.Folder] }),
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(size), Origin: SITE.split('/').slice(0, 3).join('/') } });
  const h = r.getHeaders(), url = h.Location || h.location; if (r.getResponseCode() >= 300 || !url) { console.error('Upload', r.getResponseCode(), r.getContentText().slice(0, 400)); fail_('Google Drive did not start the upload. Try again.'); }
  return { ok: true, url: url };
}
function put_(url, o) {
  if (String(url).indexOf(UPLOAD + '?') !== 0) fail_('Unknown upload');
  const r = UrlFetchApp.fetch(url, Object.assign({ method: 'put', muteHttpExceptions: true, followRedirects: false }, o)), c = r.getResponseCode(), h = r.getHeaders();
  if (c === 200 || c === 201) return { ok: true, done: true };
  if (c === 308) { const m = /-(\d+)$/.exec(h.Range || h.range || ''); return { ok: true, done: false, next: m ? Number(m[1]) + 1 : 0 }; }
  console.error('Upload piece', c, r.getContentText().slice(0, 400)); return fail_('The upload stopped. Start this file again.');
}
function upStatus_(b) { return put_(b.url, { headers: { 'Content-Range': 'bytes */' + Number(b.size) } }); }
function upChunk_(b) {
  const bytes = Utilities.base64Decode(b.data), from = Number(b.start);
  return put_(b.url, { contentType: 'application/octet-stream', payload: bytes, headers: { 'Content-Range': 'bytes ' + from + '-' + (from + bytes.length - 1) + '/' + Number(b.size) } });
}
/* What clients see. Nothing here can change anything, and hidden events and codes never leave. */
function publicEvents_() {
  return { ok: true, events: evRows_().filter(function (o) { return o.ID && (o.Shown === 'Website' || o.Shown === 'Work'); }).reverse().map(function (o) { return { id: o.ID, work: o.Shown === 'Work', title: o.Title, date: o.Date, locked: !!o.Code, cover: o.Code ? '' : o.Cover, files: Number(o.Files) || 0, links: links_(o).length }; }) };
}
function publicEvent_(b) {
  const o = evRows_().filter(function (r) { return r.ID && r.ID === String(b.id) && r.Shown !== 'Hidden'; })[0]; if (!o) fail_('This event is not available. Ask Greylight for a new link.');
  if (o.Code) {
    const code = text_(b.code, 30);
    if (!code) return { ok: true, locked: true, title: o.Title, date: o.Date };
    if (Number(CacheService.getScriptCache().get('ev-' + o.ID) || 0) >= 200) fail_('Too many wrong codes. Wait an hour, or ask Greylight.');
    if (code.toLowerCase() !== o.Code.toLowerCase()) { count_('ev-' + o.ID, 200, 3600); fail_('That code is not right.'); }
  }
  const work = o.Shown === 'Work';
  return { ok: true, work: work, title: o.Title, date: o.Date, about: o.About, cover: o.Cover, folder: work ? '' : o.Folder, links: links_(o), files: files_(o.Folder) };
}
function findEvent_(b) {  // a client types the code and gets the link of that one event
  if (Number(CacheService.getScriptCache().get('ev-find') || 0) >= 300) fail_('Too many wrong codes. Wait an hour, or ask Greylight.');
  const code = text_(b.code, 30).toLowerCase(), o = code.length >= 6 && evRows_().filter(function (r) { return r.ID && r.Code && r.Shown !== 'Hidden' && r.Code.toLowerCase() === code; })[0];
  if (!o) { count_('ev-find', 300, 3600); fail_('No work was found with this code. Check it, or ask Greylight.'); }
  return { ok: true, id: o.ID };
}
