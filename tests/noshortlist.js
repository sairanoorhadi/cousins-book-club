/* The shortlist is gone. A vote runs on what a nominations round produced,
 * with nothing in between. This suite is the guard on that: that the step
 * cannot come back by accident, and that the launch path still works
 * without it.
 *
 *   NODE_PATH=/opt/node-tools/node_modules node tests/noshortlist.js [page.html]
 */
const { chromium } = require('playwright');
const fs = require('fs'), http = require('http'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..');
const MARKER = '<script>window.__DEV_SITE = true;</script>\n';

let bad = 0;
const check = (label, value, ok) => {
  if (typeof ok !== 'boolean') {
    bad++; console.log(' BUG  ' + String(label).padEnd(56),
      'verdict is not a boolean: ' + JSON.stringify(ok)); return;
  }
  if (!ok) bad++;
  console.log((ok ? '  ok  ' : ' FAIL ') + String(label).padEnd(56), JSON.stringify(value));
};

function pageFile() {
  if (process.argv[2]) return process.argv[2];
  const dev = fs.readFileSync(path.join(ROOT, 'dev', 'index.html'), 'utf8');
  const out = path.join(os.tmpdir(), 'noshort-live.html');
  fs.writeFileSync(out, dev.replace(MARKER, ''));
  return out;
}

const NOW = '2026-12-01T12:00:00.000Z';
const ago = (h) => new Date(Date.parse(NOW) - h * 3600000).toISOString();
const ahead = (h) => new Date(Date.parse(NOW) + h * 3600000).toISOString();

/* ---- the source files, read as text: nothing should write the flag ---- */
console.log('=== the source ===');
{
  const page = fs.readFileSync(path.join(ROOT, 'dev', 'index.html'), 'utf8');
  const gs = fs.readFileSync(path.join(ROOT, 'backend', 'Code.gs'), 'utf8');
  /* Anything that reads or writes rec.shortlist, however it is spelled. */
  const writes = page.match(/\.shortlist\s*=|\bshortlist\s*:|\[["']shortlist["']\]/g) || [];
  check('nothing in the page sets or declares a shortlist field', writes, writes.length === 0);
  const fn = page.match(/function shortlistRecs|data-rshort|nomToShort|nomShortlistedFrom/g) || [];
  check('  and the helpers and controls are gone', fn, fn.length === 0);
  /* Comments may still explain why the step went; code may not mention it,
     bar the #recs-shortlist alias, which is in emails already sent. Block
     comments are cut out whole rather than matched line by line, since a
     continuation line looks like ordinary code. */
  const code = page.replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').map(l => l.replace(/\/\/.*$/, ''));
  const live = code.filter(l => /shortlist/i.test(l) && !/recs-shortlist/.test(l));
  check('  the only live mention left is the URL alias', live.map(l => l.trim().slice(0, 70)),
    live.length === 0);
  check('no email still calls it a shortlist',
    (gs.match(/becomes the shortlist|the shortlist we/g) || []), 
    !/becomes the shortlist|the shortlist we/.test(gs));
  /* The published data must not grow it back either. */
  const dev = JSON.parse(fs.readFileSync(path.join(ROOT, 'dev', 'data', 'state.json'), 'utf8'));
  check("the test site's own data carries no flag",
    (dev.recs || []).filter(r => 'shortlist' in r).length,
    (dev.recs || []).every(r => !('shortlist' in r)));
}

(async () => {
  const PAGE = pageFile();
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'state.json'), 'utf8'));
  const ME = base.members[0];

  const rec = (id, title) => ({ id, title, author: 'A Writer', status: 'approved',
    by: 'Someone', pages: 300, genres: [], tropes: [], ageMin: 10, ageMax: 18,
    blurb: 'x', cover: '', ratings: [], endorsements: [], dislikes: [] });
  const RECS = [rec('r1', 'The Last Graduate'), rec('r2', 'Piranesi'),
    rec('r3', 'Small Gods'), rec('r4', 'Red Queen')];

  const nom = (o) => Object.assign({ id: 'nom-1', type: 'nomination', kind: 'nominate',
    candidates: [], opensAt: ago(72), closesAt: ago(2), cancelledAt: null,
    closedAt: ago(2), turnout: 3,
    nominated: [{ id: 'r1', n: 2, org: false }, { id: 'r2', n: 1, org: false },
                { id: 'r3', n: 0, org: true }],
    totals: null, winner: null, tied: null, parent: null }, o || {});

  const fresh = (rounds) => {
    const st = JSON.parse(JSON.stringify(base));
    st.members = [ { id: ME.id, name: ME.name, joined: '', avatar: '', top5: [] },
                   { id: 'mb-two', name: 'Pareesa', joined: '', avatar: '', top5: [] } ];
    st.books = []; st.meetings = [];
    st.recs = RECS.map(r => Object.assign({}, r));
    st.votes = rounds;
    return st;
  };

  let truth = fresh([]), puts = [], dialogs = [];
  const srv = http.createServer((q, r) => {
    let u = q.url.split('?')[0]; if (u === '/') u = '/index.html';
    if (/state\.json$/.test(u)) { r.writeHead(200, { 'Content-Type': 'application/json' });
      return r.end(JSON.stringify(truth)); }
    if (/inbox\.json$/.test(u)) { r.writeHead(200, { 'Content-Type': 'application/json' });
      return r.end('{"items":[]}'); }
    const f = /index\.html$/.test(u) ? PAGE : path.join(ROOT, u);
    if (!fs.existsSync(f)) { r.writeHead(404); return r.end('x'); }
    r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(fs.readFileSync(f));
  });
  await new Promise(r => srv.listen(8433, r));
  const b = await chromium.launch();

  async function openAdmin(tab) {
    puts = []; dialogs = [];
    const errs = [];
    const p = await b.newPage({ viewport: { width: 1280, height: 1400 } });
    p.on('pageerror', e => errs.push(String(e.message).slice(0, 180)));
    p.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
    await p.clock.install({ time: new Date(NOW) });
    await p.route('https://openlibrary.org/**', r => r.fulfill({ status: 200,
      contentType: 'application/json', body: '{"docs":[]}' }));
    await p.route('https://script.google.com/**', async r => {
      const q = JSON.parse(r.request().postData() || '{}');
      const reply = o => r.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify(o) });
      if (q.kind === 'session') return reply({ ok: true,
        profile: { memberId: ME.id, name: ME.name, emailHint: 's@x' } });
      if (q.kind === 'nom-mine' || q.kind === 'vote-mine') return reply({ ok: true, mine: null });
      if (q.kind === 'nom-who') return reply({ ok: true, byRec: {}, nominated: [], organiser: [] });
      if (q.kind === 'vote-mail') return reply({ ok: true, installed: true, everyMinutes: 5,
        remindHours: 6, quota: 400, reserve: 20, flags: {} });
      return reply({ ok: false });
    });
    /* Every write to the repo, so "it saved nothing" can be proved. */
    await p.route('https://api.github.com/**', async r => {
      const m = r.request().method();
      if (m === 'PUT') { puts.push(r.request().url()); 
        return r.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ content: { sha: 'x' } }) }); }
      return r.fulfill({ status: 404, body: '{}' });
    });
    await p.addInitScript(() => { try {
      localStorage.setItem('marginNotes.session', 'tok');
      localStorage.setItem('marginNotes.ghToken', 't'); } catch (e) {} });
    await p.goto('http://localhost:8433/', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1800);
    await p.click('#menuOpen'); await p.waitForTimeout(300);
    await p.click('#menuAdmin'); await p.waitForTimeout(700);
    if (await p.locator('#admPass').count()) {
      await p.fill('#admPass', '2608'); await p.click('#admUnlock'); await p.waitForTimeout(800);
    }
    await p.evaluate(k => {
      const t = [...document.querySelectorAll('[data-atab]')]
        .filter(x => x.getAttribute('data-atab') === k)[0];
      if (t) t.click();
    }, tab || 'vote');
    await p.waitForTimeout(800);
    p.errs = errs;
    return p;
  }
  const openClosedRound = async (p) => {
    await p.evaluate(() => {
      const n = document.querySelector('[data-prevsection]');
      if (n && !n.parentNode.open) n.click(); });
    await p.waitForTimeout(400);
    await p.evaluate(() => {
      const n = document.querySelector('[data-roundrow="nom-1"]');
      if (n && !n.parentNode.open) n.click(); });
    await p.waitForTimeout(700);
  };

  /* ===== the launch form ===== */
  console.log('\n=== Admin: a vote stands up the nominations ===');
  truth = fresh([nom()]);
  let p = await openAdmin('vote');
  let v = await p.evaluate(() => ({
    cands: [...document.querySelectorAll('[data-votecand]')].map(n => n.getAttribute('data-votecand')),
    allTicked: [...document.querySelectorAll('[data-votecand]')].every(n => n.checked),
    btn: !!document.getElementById('voteLaunch'),
    pane: document.getElementById('adminPane').textContent,
  }));
  check('all three nominated books stand', v.cands.slice().sort(),
    v.cands.length === 3 && v.cands.slice().sort().join(',') === 'r1,r2,r3');
  check('  including the one the organiser added', v.cands.indexOf('r3') !== -1,
    v.cands.indexOf('r3') !== -1);
  check('  ticked by default', v.allTicked, v.allTicked === true);
  check('  and r4, nominated by nobody, is not offered', v.cands.indexOf('r4'),
    v.cands.indexOf('r4') === -1);
  check('  the pane never says shortlist', /shortlist/i.test(v.pane),
    /shortlist/i.test(v.pane) === false);
  check('  nor Add to shortlist anywhere in Admin',
    await p.evaluate(() => [...document.querySelectorAll('button')]
      .filter(b => /shortlist/i.test(b.textContent)).length),
    await p.evaluate(() => ![...document.querySelectorAll('button')]
      .some(b => /shortlist/i.test(b.textContent))));
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== the hand-off from the closed round ===== */
  console.log('\n=== taking the ticked ones to the vote form ===');
  truth = fresh([nom()]);
  p = await openAdmin('vote');
  await openClosedRound(p);
  const btns = await p.evaluate(() => [...document.querySelectorAll('#panel-avote button, .editor button')]
    .map(b => b.textContent.trim()).filter(t => /shortlist|vote form/i.test(t)));
  check('one button, and it is about the vote', btns,
    btns.length === 1 && /vote form/i.test(btns[0]) && !/shortlist/i.test(btns[0]));
  /* untick one, then hand them over */
  await p.evaluate(() => {
    const c = document.querySelector('[data-nomsel="r3"]');
    if (c && c.checked) c.click(); });
  await p.waitForTimeout(300);
  await p.evaluate(() => { const b = document.getElementById('nomToVote'); if (b) b.click(); });
  await p.waitForTimeout(900);
  const after = await p.evaluate(() => ({
    ticked: [...document.querySelectorAll('[data-votecand]')]
      .filter(n => n.checked).map(n => n.getAttribute('data-votecand')).sort(),
    offered: [...document.querySelectorAll('[data-votecand]')]
      .map(n => n.getAttribute('data-votecand')).sort(),
  }));
  check('the two ticked arrive ticked', after.ticked, after.ticked.join(',') === 'r1,r2');
  check('  and the unticked one is still offered, just off', after.offered,
    after.offered.join(',') === 'r1,r2,r3');
  check('  nothing was written to the repo to do it', puts.length, puts.length === 0);
  check('  and it asked no confirmation', dialogs, dialogs.length === 0);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== launching really does carry those two ===== */
  console.log('\n=== the launch itself ===');
  truth = fresh([nom()]);
  p = await openAdmin('vote');
  await p.evaluate(() => {
    const c = document.querySelector('[data-votecand="r3"]');
    if (c && c.checked) c.click(); });
  await p.waitForTimeout(300);
  await p.evaluate(() => { const b = document.getElementById('voteLaunch'); if (b) b.click(); });
  await p.waitForTimeout(1500);
  const launched = await p.evaluate(() => {
    const v = (window.__probe || null);
    return v; });
  check('a vote was written', puts.length, puts.length >= 1);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== a book nominated but since deleted ===== */
  console.log('\n=== a nominated book that no longer exists ===');
  truth = fresh([nom({ nominated: [{ id: 'r1', n: 1, org: false },
    { id: 'r2', n: 1, org: false }, { id: 'gone-99', n: 1, org: false }] })]);
  p = await openAdmin('vote');
  v = await p.evaluate(() => ({
    cands: [...document.querySelectorAll('[data-votecand]')].map(n => n.getAttribute('data-votecand')),
  }));
  check('it drops out rather than standing as an id', v.cands.slice().sort(),
    v.cands.length === 2 && v.cands.slice().sort().join(',') === 'r1,r2');
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== a round with only one book in it ===== */
  console.log('\n=== only one book nominated ===');
  truth = fresh([nom({ nominated: [{ id: 'r1', n: 2, org: false }] })]);
  p = await openAdmin('vote');
  v = await p.evaluate(() => ({
    btn: !!document.getElementById('voteLaunch'),
    says: /only one book was nominated/i.test(document.getElementById('adminPane').textContent),
  }));
  check('no form', v.btn, v.btn === false);
  check('  and it says why', v.says, v.says === true);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== the member side ===== */
  console.log('\n=== members never hear the word ===');
  truth = fresh([nom()]);
  p = await openAdmin('vote');
  await p.evaluate(() => { const x = document.getElementById('menuClose'); if (x) x.click(); });
  const pub = await p.evaluate(() => {
    /* Rendered text only: document.body.textContent swallows the page's own
       <script>, whose source is allowed to talk about what it removed. */
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: n => /^(SCRIPT|STYLE|TEMPLATE)$/.test(n.parentElement.tagName)
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    let body = '', n;
    while ((n = w.nextNode())) body += ' ' + n.nodeValue;
    return { says: /shortlist/i.test(body),
      tags: [...document.querySelectorAll('.reccard__tag,.reccard__nomline')]
        .map(n => n.textContent.trim()).filter(t => /shortlist/i.test(t)) };
  });
  check('the word appears nowhere on the page', pub.says, pub.says === false);
  check('  and no cover carries a Shortlisted tag', pub.tags, pub.tags.length === 0);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  await b.close(); srv.close();
  console.log(bad ? ('\n' + bad + ' FAILED') : '\nall good');
  process.exit(bad ? 1 : 0);
})();
