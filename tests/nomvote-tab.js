/* Voting moved onto the Nominations tab, and the Shortlist tab went away.
 * What is under test is which tab exists, which half of it speaks, whether a
 * ballot can still be cast, and whether the old #recs-shortlist link still
 * lands on it. The script is mocked: this is about the page.
 *
 *   NODE_PATH=/opt/node-tools/node_modules node tests/nomvote-tab.js [page.html]
 */
const { chromium } = require('playwright');
const fs = require('fs'), http = require('http'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..');
const MARKER = '<script>window.__DEV_SITE = true;</script>\n';

let bad = 0;
const check = (label, value, ok) => {
  if (typeof ok !== 'boolean') {
    bad++; console.log(' BUG  ' + String(label).padEnd(54),
      'verdict is not a boolean: ' + JSON.stringify(ok)); return;
  }
  if (!ok) bad++;
  console.log((ok ? '  ok  ' : ' FAIL ') + String(label).padEnd(54), JSON.stringify(value));
};

function pageFile() {
  if (process.argv[2]) return process.argv[2];
  const dev = fs.readFileSync(path.join(ROOT, 'dev', 'index.html'), 'utf8');
  const out = path.join(os.tmpdir(), 'nomvote-live.html');
  fs.writeFileSync(out, dev.replace(MARKER, ''));
  return out;
}

const NOW = '2026-11-29T12:00:00.000Z';
const ago = (h) => new Date(Date.parse(NOW) - h * 3600000).toISOString();
const ahead = (h) => new Date(Date.parse(NOW) + h * 3600000).toISOString();

(async () => {
  const PAGE = pageFile();
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'state.json'), 'utf8'));
  const ME = base.members[0];

  const rec = (id, title, o) => Object.assign({ id, title, author: 'A Writer',
    status: 'approved', by: 'Someone', pages: 300, genres: [], tropes: [], ageMin: 10,
    ageMax: 18, blurb: 'x', cover: '', ratings: [], endorsements: [], dislikes: [],
  }, o || {});
  const RECS = [rec('r1', 'The Book Thief'), rec('r2', 'Piranesi'),
    rec('r3', 'Small Gods')];

  /* A vote, by default open with two candidates. */
  const vote = (o) => Object.assign({ id: 'v-1', type: 'vote', kind: 'rate',
    candidates: [{ id: 'r1', title: 'The Book Thief', author: 'A Writer', cover: '' },
                 { id: 'r2', title: 'Piranesi', author: 'A Writer', cover: '' }],
    opensAt: ago(2), closesAt: ahead(24), cancelledAt: null, closedAt: null,
    turnout: 0, totals: null, winner: null, tied: null, nominated: null,
    resultsHidden: false, parent: null, test: false }, o || {});
  /* A nominations round, by default open. */
  const nom = (o) => Object.assign({ id: 'nom-1', type: 'nomination', kind: 'nominate',
    candidates: [], opensAt: ago(2), closesAt: ahead(24), cancelledAt: null,
    closedAt: null, turnout: 2,
    nominated: [{ id: 'r1', n: 1, org: false }, { id: 'r2', n: 1, org: false }],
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

  let truth = fresh([]), sent = [];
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
  await new Promise(r => srv.listen(8423, r));
  const b = await chromium.launch();

  /* hash: start the page on a deep link rather than navigating to one, so
     the boot-time route is what is being exercised. */
  async function open(opts) {
    opts = opts || {};
    sent = [];
    const errs = [];
    const p = await b.newPage({ viewport: { width: 1280, height: 1400 } });
    p.on('pageerror', e => errs.push(String(e.message).slice(0, 180)));
    p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160)); });
    await p.clock.install({ time: new Date(NOW) });
    await p.route('https://openlibrary.org/**', r => r.fulfill({ status: 200,
      contentType: 'application/json', body: '{"docs":[]}' }));
    await p.route('https://script.google.com/**', async r => {
      const q = JSON.parse(r.request().postData() || '{}');
      sent.push(q);
      const reply = o => r.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify(o) });
      if (q.kind === 'session') return reply(opts.signedOut ? { ok: false }
        : { ok: true, profile: { memberId: ME.id, name: ME.name, emailHint: 's@x' } });
      if (q.kind === 'vote-mine') return reply({ ok: true, mine: null });
      if (q.kind === 'nom-mine') return reply({ ok: true, mine: null });
      if (q.kind === 'nom-who') return reply({ ok: true, byRec: { r1: [ME.id] },
        nominated: [ME.id], organiser: [] });
      /* The real endpoint hands back the ballot it stored, and the page
         reads it straight back into voteMine, so the mock has to as well. */
      if (q.kind === 'vote-cast') return reply({ ok: true, turnout: 1,
        mine: { ratings: (q.payload || {}).ratings || {}, pick: (q.payload || {}).pick || null } });
      if (q.kind === 'nom-cast') return reply({ ok: true, turnout: 1 });
      if (q.kind === 'ping') return reply({ ok: true, pong: true, version: '2026-11-29a' });
      return reply({ ok: false });
    });
    await p.route('https://api.github.com/**', r => r.fulfill({ status: 404, body: '{}' }));
    if (!opts.signedOut) await p.addInitScript(() => {
      try { localStorage.setItem('marginNotes.session', 'tok'); } catch (e) {} });
    await p.goto('http://localhost:8423/' + (opts.hash || ''), { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1800);
    p.errs = errs;
    return p;
  }

  /* The recommendations strip only: the tree/time section has a bar of its own. */
  const tabs = (p) => p.evaluate(() => [...document.querySelectorAll('#recs .tabbar [role="tab"]')]
    .map(t => ({ id: t.id, label: t.textContent.trim(), hidden: !!t.hidden })));
  const panel = (p) => p.evaluate(() => {
    const vis = n => !!n && !n.hidden && n.offsetParent !== null;
    const pane = document.getElementById('panel-nominations');
    return {
      paneOpen: vis(pane),
      noms: vis(document.getElementById('nomsBlock')),
      vote: vis(document.getElementById('voteBlock')),
      covers: [...document.querySelectorAll('#voteGrid .reccard')].length,
      coverTitles: [...document.querySelectorAll('#voteGrid .reccard')]
        .map(n => (n.querySelector('h3,.reccard__t,strong') || {}).textContent || '').slice(0, 5),
      ballotHead: (document.getElementById('recs-vote') || {}).textContent || null,
      rateRows: document.querySelectorAll('#voteBox .ratecard').length,
      nomCards: document.querySelectorAll('#nomGrid .reccard').length,
      nomFilters: !!document.querySelector('#nomFilters .filters__box'),
      recFilters: !!document.querySelector('#recFilters .filters__box'),
    };
  });

  /* ===== 1. the Shortlist tab is gone ===== */
  console.log('\n=== the tab strip ===');
  truth = fresh([vote()]);
  let p = await open();
  let t = await tabs(p);
  check('no Shortlist tab anywhere', t.map(x => x.id),
    t.every(x => x.id !== 'tab-short'));
  check('and no shortlist panel', await p.evaluate(() => !!document.getElementById('panel-short')),
    await p.evaluate(() => !document.getElementById('panel-short')));
  check('the nominations tab is renamed',
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).label,
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).label === 'Nominations & Voting');
  check('three tabs, in order', t.map(x => x.id),
    t.map(x => x.id).join(',') === 'tab-recs,tab-nominations,tab-suggest');
  await p.close();

  /* ===== 2. during a vote ===== */
  console.log('\n=== a vote is open ===');
  truth = fresh([vote()]);
  p = await open();
  t = await tabs(p);
  check('the tab is shown', (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden,
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden === false);
  await p.click('#tab-nominations'); await p.waitForTimeout(500);
  let v = await panel(p);
  check('it opens on the vote half', { noms: v.noms, vote: v.vote },
    v.vote === true && v.noms === false);
  check('the candidate covers are there', { n: v.covers, titles: v.coverTitles },
    v.covers === 2);
  check('only the books on the ballot, nothing else from the shelf',
    v.coverTitles.join('|'), v.coverTitles.indexOf('Small Gods') === -1);
  check('with the ballot under them', v.ballotHead, /vote now/i.test(String(v.ballotHead)));
  check('a row to rate each one', v.rateRows, v.rateRows === 2);
  check('the Pile keeps its filters while the ballot shows',
    { rec: v.recFilters, nom: v.nomFilters }, v.recFilters === true && v.nomFilters === false);

  /* cast one */
  /* One at a time: rating a book redraws the ballot, so a node picked up
     before the first click is detached by the time of the second. */
  for (const id of ['r1', 'r2']) {
    await p.evaluate(i => {
      const b = document.querySelector('#voteBox [data-rateid="' + i + '"][data-raten="8"]');
      if (b) b.click();
    }, id);
    await p.waitForTimeout(300);
  }
  const sendOn = await p.evaluate(() => {
    const s = document.getElementById('voteSend');
    return s ? !s.disabled : null; });
  check('Submit wakes up once every book is rated', sendOn, sendOn === true);
  if (sendOn) {
    await p.click('#voteSend'); await p.waitForTimeout(700);
    const cast = sent.filter(q => q.kind === 'vote-cast');
    check('the ballot is sent', cast.length ? Object.keys(cast[0].payload.ratings || {}) : null,
      cast.length === 1 && Object.keys(cast[0].payload.ratings || {}).length === 2);
  }
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== 3. the links ===== */
  console.log('\n=== the links ===');
  truth = fresh([vote()]);
  p = await open();
  const href = await p.evaluate(() => {
    const a = document.querySelector('#voteCta a'); return a ? a.getAttribute('href') : null; });
  check('the landing banner points at the new tab', href, href === '#recs-nominations');
  await p.click('#voteCta a'); await p.waitForTimeout(700);
  v = await panel(p);
  check('and clicking it opens the vote', { open: v.paneOpen, vote: v.vote },
    v.paneOpen === true && v.vote === true);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  truth = fresh([vote()]);
  p = await open({ hash: '#recs-shortlist' });
  v = await panel(p);
  check('an old #recs-shortlist link lands on the same tab',
    { open: v.paneOpen, vote: v.vote, rows: v.rateRows },
    v.paneOpen === true && v.vote === true && v.rateRows === 2);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== 4. after it closes ===== */
  console.log('\n=== the vote has closed ===');
  truth = fresh([vote({ closedAt: ago(1), closesAt: ago(1), turnout: 2,
    totals: [{ id: 'r1', total: 16, raters: 2, avg: 8 }, { id: 'r2', total: 10, raters: 2, avg: 5 }],
    winner: 'r1' })]);
  p = await open();
  t = await tabs(p);
  check('the tab stays while the results are up',
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden,
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden === false);
  await p.click('#tab-nominations'); await p.waitForTimeout(500);
  v = await panel(p);
  check('and shows them', v.ballotHead, /vote results/i.test(String(v.ballotHead)));
  check('the covers are still above them', v.covers, v.covers === 2);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* results put away: the window shuts */
  truth = fresh([vote({ closedAt: ago(1), closesAt: ago(1), resultsHidden: true, turnout: 2 })]);
  p = await open();
  t = await tabs(p);
  check('results hidden takes the tab with them',
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden,
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden === true);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== 5. during a nominations round ===== */
  console.log('\n=== nominations are open ===');
  truth = fresh([nom()]);
  p = await open();
  t = await tabs(p);
  check('the tab is shown', (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden,
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden === false);
  await p.click('#tab-nominations'); await p.waitForTimeout(700);
  v = await panel(p);
  check('it opens on the nominations half', { noms: v.noms, vote: v.vote },
    v.noms === true && v.vote === false);
  check('the nominated books are listed', v.nomCards, v.nomCards >= 1);
  check('the filter panel moved onto this tab',
    { nom: v.nomFilters, rec: v.recFilters }, v.nomFilters === true && v.recFilters === false);
  check('nothing from the ballot is showing', v.covers, v.covers === 0);
  /* nominating still works: the control is inside a book's own panel, so
     open a cover from the Pile and say yes to it there */
  await p.click('#tab-recs'); await p.waitForTimeout(500);
  await p.evaluate(() => {
    const c = document.querySelector('#recGrid [data-rec]');
    if (c) c.click(); });
  await p.waitForTimeout(600);
  const nomBtn = await p.evaluate(() => {
    const y = document.querySelector('[data-nomyes]');
    if (!y) return null;
    y.click(); return true; });
  await p.waitForTimeout(800);
  check('a nomination can still be cast',
    { found: nomBtn, sent: sent.filter(q => q.kind === 'nom-cast').length },
    nomBtn === true && sent.filter(q => q.kind === 'nom-cast').length === 1);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== 6. nothing running ===== */
  console.log('\n=== no round, no vote ===');
  truth = fresh([]);
  p = await open();
  t = await tabs(p);
  check('the tab is hidden', (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden,
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden === true);
  check('the Pile has its filters', await p.evaluate(() =>
    !!document.querySelector('#recFilters .filters__box')),
    await p.evaluate(() => !!document.querySelector('#recFilters .filters__box')));
  check('nothing errors', p.errs.slice(0, 3), p.errs.length === 0);
  /* and an old link with nothing to show falls back to the Pile */
  await p.close();
  p = await open({ hash: '#recs-shortlist' });
  check('an old link with nothing to show opens the Pile',
    await p.evaluate(() => document.getElementById('tab-recs').getAttribute('aria-selected')),
    await p.evaluate(() => document.getElementById('tab-recs').getAttribute('aria-selected') === 'true'));
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== 6b. Admin: the launch form stands up the nominations =====
     There is no shortlist any more. A vote runs on what a nominations round
     produced, so the launch form's candidates are that round's books and
     nothing else -- and with no round there is nothing to launch. */
  console.log('\n=== Admin: the launch form ===');
  truth = fresh([nom({ closedAt: ago(2), closesAt: ago(2) })]);
  p = await open();
  await p.click('#menuOpen'); await p.waitForTimeout(300);
  await p.click('#menuAdmin'); await p.waitForTimeout(700);
  if (await p.locator('#admPass').count()) {
    await p.fill('#admPass', '2608'); await p.click('#admUnlock'); await p.waitForTimeout(800);
  }
  const adm = await p.evaluate(() => {
    const t = [...document.querySelectorAll('[data-atab]')]
      .filter(x => x.getAttribute('data-atab') === 'recs')[0];
    if (t) t.click();
    return !!t;
  });
  await p.waitForTimeout(700);
  check('Admin opens on Recommendations', adm, adm === true);
  check('no per-book shortlist button survives',
    await p.evaluate(() => [...document.querySelectorAll('button')]
      .filter(b => /shortlist/i.test(b.textContent)).map(b => b.textContent.trim())),
    await p.evaluate(() => ![...document.querySelectorAll('button')]
      .some(b => /shortlist/i.test(b.textContent))));
  await p.evaluate(() => {
    const t = [...document.querySelectorAll('[data-atab]')]
      .filter(x => x.getAttribute('data-atab') === 'vote')[0];
    if (t) t.click();
  });
  await p.waitForTimeout(800);
  const launch = await p.evaluate(() => ({
    btn: !!document.getElementById('voteLaunch'),
    cands: [...document.querySelectorAll('[data-votecand]')].map(n => n.getAttribute('data-votecand')),
    saysShortlist: /shortlist/i.test(document.getElementById('adminPane').textContent),
  }));
  check('the launch button is there', launch.btn, launch.btn === true);
  check('  standing up exactly what the round nominated', launch.cands,
    launch.cands.length === 2 && launch.cands.slice().sort().join(',') === 'r1,r2');
  check('  and the pane never says shortlist', launch.saysShortlist,
    launch.saysShortlist === false);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* with no nominations round at all, there is nothing to vote on */
  truth = fresh([]);
  p = await open();
  await p.click('#menuOpen'); await p.waitForTimeout(300);
  await p.click('#menuAdmin'); await p.waitForTimeout(700);
  if (await p.locator('#admPass').count()) {
    await p.fill('#admPass', '2608'); await p.click('#admUnlock'); await p.waitForTimeout(800);
  }
  await p.evaluate(() => {
    const t = [...document.querySelectorAll('[data-atab]')]
      .filter(x => x.getAttribute('data-atab') === 'vote')[0];
    if (t) t.click();
  });
  await p.waitForTimeout(800);
  const bare = await p.evaluate(() => ({
    btn: !!document.getElementById('voteLaunch'),
    says: /open a nominations round first/i.test(document.getElementById('adminPane').textContent),
  }));
  check('no round: no launch form', bare.btn, bare.btn === false);
  check('  and it says why', bare.says, bare.says === true);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== 7. a cancelled vote is not a reason for a tab ===== */
  console.log('\n=== a cancelled vote ===');
  truth = fresh([vote({ cancelledAt: ago(1) })]);
  p = await open();
  t = await tabs(p);
  check('no tab for it', (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden,
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden === true);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== 8. a scheduled vote ===== */
  console.log('\n=== a vote is scheduled ===');
  truth = fresh([vote({ opensAt: ahead(5), closesAt: ahead(48) })]);
  p = await open();
  t = await tabs(p);
  check('the tab is shown before it opens',
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden,
    (t.filter(x => x.id === 'tab-nominations')[0] || {}).hidden === false);
  await p.click('#tab-nominations'); await p.waitForTimeout(500);
  v = await panel(p);
  check('with the candidates and a locked ballot',
    { covers: v.covers, head: v.ballotHead }, v.covers === 2 && /vote now/i.test(String(v.ballotHead)));
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  await b.close(); srv.close();
  console.log(bad ? ('\n' + bad + ' FAILED') : '\nall good');
  process.exit(bad ? 1 : 0);
})();
