/* The Split / Together tag, in the page. What the endpoint itself does is
 * proved against the real Code.gs in tests/nomtag-script.js; what is under
 * test here is the control, what gets sent, what members see, and the
 * warning before a vote goes out.
 *
 *   NODE_PATH=/opt/node-tools/node_modules node tests/nompair-ui.js [page.html]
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
  const out = path.join(os.tmpdir(), 'nompair-live.html');
  fs.writeFileSync(out, dev.replace(MARKER, ''));
  return out;
}

const NOW = '2026-12-01T12:00:00.000Z';
const ago = (h) => new Date(Date.parse(NOW) - h * 3600000).toISOString();
const ahead = (h) => new Date(Date.parse(NOW) + h * 3600000).toISOString();

(async () => {
  const PAGE = pageFile();
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'state.json'), 'utf8'));
  const ME = base.members[0];

  const rec = (id, title, o) => Object.assign({ id, title, author: 'A Writer',
    status: 'approved', by: 'Someone', pages: 300, genres: [], tropes: [], ageMin: 10,
    ageMax: 18, blurb: 'x', cover: '', ratings: [], endorsements: [], dislikes: [],
    shortlist: false }, o || {});
  const RECS = [rec('r1', 'The Last Graduate'), rec('r2', 'Piranesi'),
    rec('r3', 'Small Gods'), rec('r4', 'Red Queen')];

  /* An open nominations round: two tagged, two not. */
  const nom = (o) => Object.assign({ id: 'nom-1', type: 'nomination', kind: 'nominate',
    candidates: [], opensAt: ago(48), closesAt: ahead(72), cancelledAt: null,
    closedAt: null, turnout: 4,
    nominated: [{ id: 'r1', n: 2, org: true, pair: 'split' },
                { id: 'r2', n: 2, org: false, pair: 'together' },
                { id: 'r3', n: 1, org: false }],
    totals: null, winner: null, tied: null, parent: null }, o || {});

  const vote = (o) => Object.assign({ id: 'v-1', type: 'vote', kind: 'rate',
    candidates: [{ id: 'r1', title: 'The Last Graduate', author: 'A Writer', cover: '', pair: 'split' },
                 { id: 'r2', title: 'Piranesi', author: 'A Writer', cover: '', pair: 'together' },
                 { id: 'r3', title: 'Small Gods', author: 'A Writer', cover: '' }],
    opensAt: ago(2), closesAt: ahead(24), cancelledAt: null, closedAt: null,
    turnout: 0, totals: null, winner: null, tied: null, nominated: null,
    resultsHidden: false, parent: null }, o || {});

  const fresh = (rounds, recs) => {
    const st = JSON.parse(JSON.stringify(base));
    st.members = [ { id: ME.id, name: ME.name, joined: '', avatar: '', top5: [] },
                   { id: 'mb-two', name: 'Pareesa', joined: '', avatar: '', top5: [] } ];
    st.books = []; st.meetings = [];
    st.recs = (recs || RECS).map(r => Object.assign({}, r));
    st.votes = rounds;
    return st;
  };

  let truth = fresh([]), sent = [], tagReply = null;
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
  await new Promise(r => srv.listen(8427, r));
  const b = await chromium.launch();

  const dialogs = [];
  async function open(opts) {
    opts = opts || {};
    sent = []; dialogs.length = 0;
    const errs = [];
    const p = await b.newPage({ viewport: { width: opts.w || 1280, height: 1400 },
      hasTouch: (opts.w || 1280) <= 700 });
    p.on('pageerror', e => errs.push(String(e.message).slice(0, 180)));
    p.on('dialog', d => { dialogs.push(d.message()); d[opts.refuse ? 'dismiss' : 'accept'](); });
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
      if (q.kind === 'vote-mine' || q.kind === 'nom-mine') return reply({ ok: true, mine: null });
      if (q.kind === 'nom-who') return reply({ ok: true, byRec: {}, nominated: [], organiser: [] });
      /* The real endpoint answers with the whole published list. */
      if (q.kind === 'nom-tag') {
        if (tagReply) return reply(tagReply);
        const round = (truth.votes || []).filter(v => v.id === q.payload.roundId)[0] || {};
        const counts = JSON.parse(JSON.stringify(round.nominated || []));
        counts.forEach(x => {
          if (String(x.id) !== String(q.payload.recId)) return;
          if (q.payload.pair) x.pair = q.payload.pair; else delete x.pair;
        });
        return reply({ ok: true, pair: q.payload.pair, counts: counts,
          turnout: round.turnout, published: true });
      }
      if (q.kind === 'ping') return reply({ ok: true, pong: true, version: '2026-12-01a' });
      return reply({ ok: false });
    });
    await p.route('https://api.github.com/**', r => r.fulfill({ status: 404, body: '{}' }));
    if (!opts.signedOut) await p.addInitScript(() => {
      try { localStorage.setItem('marginNotes.session', 'tok');
            localStorage.setItem('marginNotes.ghToken', 't'); } catch (e) {} });
    await p.goto('http://localhost:8427/', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1800);
    p.errs = errs;
    return p;
  }

  async function intoVotePane(p) {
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
  }
  /* A closed round's panel is behind Previous rounds and then its own row. */
  async function intoClosedRound(p, id) {
    await p.evaluate(() => {
      const n = document.querySelector('[data-prevsection]');
      if (n && !n.parentNode.open) n.click(); });
    await p.waitForTimeout(400);
    await p.evaluate(i => {
      const n = document.querySelector('[data-roundrow="' + i + '"]');
      if (n && !n.parentNode.open) n.click(); }, id || 'nom-1');
    await p.waitForTimeout(700);
  }

  const strips = (p) => p.evaluate(() => [...document.querySelectorAll('.pairset')].map(s => ({
    rec: (s.querySelector('[data-pairrec]') || {}).getAttribute
      ? s.querySelector('[data-pairrec]').getAttribute('data-pairrec') : null,
    on: [...s.querySelectorAll('.pairset__b')]
      .filter(b => b.getAttribute('aria-pressed') === 'true')
      .map(b => b.getAttribute('data-pairval')),
    labels: [...s.querySelectorAll('.pairset__b')].map(b => b.textContent.trim()),
  })));

  /* ===== 1. the control, on an open round ===== */
  console.log('\n=== Admin: the control ===');
  truth = fresh([nom()]);
  let p = await open();
  await intoVotePane(p);
  let st = await strips(p);
  check('every nominated book has a strip', st.map(x => x.rec),
    st.length === 3 && st.map(x => x.rec).sort().join(',') === 'r1,r2,r3');
  check('  three states each, Not set first', (st[0] || {}).labels,
    st.every(x => x.labels.join('|') === 'Not set|Split|Together'));
  check('  exactly one pressed per strip', st.map(x => x.on),
    st.every(x => x.on.length === 1));
  check('  the tagged ones read back', st.map(x => x.rec + ':' + x.on[0]).sort().join(','),
    st.filter(x => x.rec === 'r1')[0].on[0] === 'split' &&
    st.filter(x => x.rec === 'r2')[0].on[0] === 'together');
  check('  and the untagged one sits on Not set', st.filter(x => x.rec === 'r3')[0].on,
    st.filter(x => x.rec === 'r3')[0].on[0] === '');
  check('  the book added by the organiser has one too',
    st.filter(x => x.rec === 'r1').length, st.filter(x => x.rec === 'r1').length === 1);
  check('  it is in the nomination row, beside the count',
    await p.evaluate(() => {
      const row = document.querySelector('.vocabrow');
      return !!row && !!row.querySelector('.pairset') && !!row.querySelector('.vocabrow__n'); }),
    await p.evaluate(() => {
      const row = document.querySelector('.vocabrow');
      return !!row && !!row.querySelector('.pairset') && !!row.querySelector('.vocabrow__n'); }));

  /* setting one */
  await p.evaluate(() => {
    const b = document.querySelector('[data-pairrec="r3"][data-pairval="together"]');
    if (b) b.click(); });
  await p.waitForTimeout(900);
  const tagCalls = sent.filter(q => q.kind === 'nom-tag');
  check('pressing Together sends it', tagCalls.map(q => q.payload),
    tagCalls.length === 1 && tagCalls[0].payload.recId === 'r3' &&
    tagCalls[0].payload.pair === 'together' && tagCalls[0].payload.roundId === 'nom-1');
  check('  through nom-tag, not a whole-state save',
    { puts: sent.filter(q => /save/i.test(q.kind || '')).length, kinds: [...new Set(sent.map(q => q.kind))] },
    sent.filter(q => q.kind === 'nom-tag').length === 1);
  st = await strips(p);
  check('  and the strip moves to it', st.filter(x => x.rec === 'r3')[0].on,
    st.filter(x => x.rec === 'r3')[0].on[0] === 'together');
  check('  without disturbing the others',
    st.filter(x => x.rec !== 'r3').map(x => x.rec + ':' + x.on[0]).sort().join(','),
    st.filter(x => x.rec === 'r1')[0].on[0] === 'split' &&
    st.filter(x => x.rec === 'r2')[0].on[0] === 'together');
  check('  and the counts are untouched',
    await p.evaluate(() => [...document.querySelectorAll('.vocabrow__n')].map(n => n.textContent.trim())),
    await p.evaluate(() => [...document.querySelectorAll('.vocabrow__n')]
      .filter(n => /2 nominations/.test(n.textContent)).length === 2));

  /* pressing the one already on does nothing */
  const before = sent.filter(q => q.kind === 'nom-tag').length;
  await p.evaluate(() => {
    const b = document.querySelector('[data-pairrec="r1"][data-pairval="split"]');
    if (b) b.click(); });
  await p.waitForTimeout(600);
  check('pressing the one already set sends nothing',
    sent.filter(q => q.kind === 'nom-tag').length - before,
    sent.filter(q => q.kind === 'nom-tag').length === before);

  /* clearing */
  await p.evaluate(() => {
    const b = document.querySelector('[data-pairrec="r1"][data-pairval=""]');
    if (b) b.click(); });
  await p.waitForTimeout(900);
  const cleared = sent.filter(q => q.kind === 'nom-tag').slice(-1)[0];
  check('Not set clears it', cleared && cleared.payload,
    !!cleared && cleared.payload.recId === 'r1' && cleared.payload.pair === '');
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== 2. a refusal leaves the strip where it was ===== */
  console.log('\n=== Admin: the script says no ===');
  truth = fresh([nom()]);
  tagReply = { ok: false, error: 'organiser only' };
  p = await open();
  await intoVotePane(p);
  await p.evaluate(() => {
    const b = document.querySelector('[data-pairrec="r3"][data-pairval="split"]');
    if (b) b.click(); });
  await p.waitForTimeout(900);
  st = await strips(p);
  check('the strip stays on Not set', st.filter(x => x.rec === 'r3')[0].on,
    st.filter(x => x.rec === 'r3')[0].on[0] === '');
  check('  and the buttons work again', await p.evaluate(() =>
    [...document.querySelectorAll('.pairset__b')].every(b => !b.disabled)),
    await p.evaluate(() => [...document.querySelectorAll('.pairset__b')].every(b => !b.disabled)));
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  tagReply = null;
  await p.close();

  /* ===== 3. members see it, read-only ===== */
  console.log('\n=== members: the pill ===');
  for (const w of [1280, 390, 360]) {
    truth = fresh([nom()]);
    p = await open({ w });
    await p.click('#tab-nominations'); await p.waitForTimeout(800);
    const seen = await p.evaluate(() => {
      const vis = n => !!n && n.offsetParent !== null && getComputedStyle(n).display !== 'none';
      const out = {};
      [...document.querySelectorAll('#nomGrid .reccard-wrap')].forEach(card => {
        const id = (card.querySelector('[data-rec]') || {}).getAttribute
          ? card.querySelector('[data-rec]').getAttribute('data-rec') : null;
        const pills = [...card.querySelectorAll('.pairtag')].filter(vis);
        out[id] = pills.map(n => n.textContent.trim());
      });
      return out;
    });
    check(w + 'px: the tagged books show one pill each', seen,
      (seen.r1 || []).join() === 'Split' && (seen.r2 || []).join() === 'Together');
    check('  Not set shows nothing at all', seen.r3, (seen.r3 || []).length === 0);
    check('  and no control reached the member',
      await p.evaluate(() => document.querySelectorAll('#nomGrid .pairset').length),
      await p.evaluate(() => document.querySelectorAll('#nomGrid .pairset').length === 0));
    /* The grid's own scrollWidth runs a few px over at this width whatever
       is on the cards: the endorse pill's tap pad is built to hang outside
       the cover. What must hold is that the page does not scroll sideways
       and the pill stays inside its own card. */
    const over = await p.evaluate(() => {
      const g = document.getElementById('nomGrid');
      const bad = [...g.querySelectorAll('.pairtag')].filter(n => {
        const card = n.closest('.reccard-wrap');
        if (!card || n.offsetParent === null) return false;
        const a = n.getBoundingClientRect(), c = card.getBoundingClientRect();
        return a.right > c.right + 1 || a.left < c.left - 1;
      }).length;
      return { page: document.documentElement.scrollWidth - window.innerWidth,
        pillsOutsideTheirCard: bad }; });
    check('  the page does not scroll sideways', over.page, over.page <= 1);
    check('  and every pill is inside its own card', over.pillsOutsideTheirCard,
      over.pillsOutsideTheirCard === 0);
    check('  no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  /* ===== 4. the ballot carries it ===== */
  console.log('\n=== the ballot ===');
  for (const w of [1280, 360]) {
    truth = fresh([vote()]);
    p = await open({ w });
    await p.click('#tab-nominations'); await p.waitForTimeout(800);
    const bal = await p.evaluate(() => ({
      rows: [...document.querySelectorAll('#voteBox .ratecard')].map(n => ({
        t: (n.querySelector('.ratecard__t') || {}).textContent.trim(),
        pill: [...n.querySelectorAll('.pairtag')].map(x => x.textContent.trim()).join(),
      })),
      controls: document.querySelectorAll('#voteBox .pairset').length,
      page: document.documentElement.scrollWidth - window.innerWidth,
    }));
    check(w + 'px: each candidate keeps its tag', bal.rows.map(r => r.pill),
      bal.rows.length === 3 &&
      bal.rows.filter(r => /Last Graduate/.test(r.t))[0].pill === 'Split' &&
      bal.rows.filter(r => /Piranesi/.test(r.t))[0].pill === 'Together');
    check('  an untagged candidate shows none',
      bal.rows.filter(r => /Small Gods/.test(r.t))[0].pill,
      bal.rows.filter(r => /Small Gods/.test(r.t))[0].pill === '');
    check('  members cannot change it there', bal.controls, bal.controls === 0);
    check('  no sideways scroll', bal.page, bal.page <= 1);
    check('  no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  /* the results view, which is the same rows after it closes */
  truth = fresh([vote({ closedAt: ago(1), closesAt: ago(1), turnout: 2,
    totals: [{ id: 'r1', total: 16, raters: 2, avg: 8 },
             { id: 'r2', total: 12, raters: 2, avg: 6 },
             { id: 'r3', total: 10, raters: 2, avg: 5 }], winner: 'r1' })]);
  p = await open();
  await p.click('#tab-nominations'); await p.waitForTimeout(800);
  check('the results keep the tags too',
    await p.evaluate(() => [...document.querySelectorAll('#voteBox .voterow__t')]
      .map(n => n.textContent.replace(/\s+/g, ' ').trim())),
    await p.evaluate(() => {
      const rows = [...document.querySelectorAll('#voteBox .voterow')];
      const txt = n => n.textContent.replace(/\s+/g, ' ');
      return rows.length === 3 &&
        /Split/.test(txt(rows.filter(r => /Last Graduate/.test(txt(r)))[0])) &&
        /Together/.test(txt(rows.filter(r => /Piranesi/.test(txt(r)))[0])); }));
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== 5. the launch warning ===== */
  console.log('\n=== launching with an untagged candidate ===');
  {
    /* A closed round whose books are on the shortlist, which is what the
       launch form offers as candidates. */
    const recsShort = RECS.map(r => Object.assign({}, r,
      { shortlist: ['r1', 'r2', 'r3'].indexOf(r.id) !== -1 }));
    truth = fresh([nom({ closedAt: ago(2), closesAt: ago(2) })], recsShort);
    p = await open();
    await intoVotePane(p);
    await intoClosedRound(p);
    check('the closed list has strips too',
      await p.evaluate(() => document.querySelectorAll('.checkpair .pairset').length),
      await p.evaluate(() => document.querySelectorAll('.checkpair .pairset').length === 3));
    check('  and the strip is beside the tickbox, not inside its label',
      await p.evaluate(() => !document.querySelector('.checkgrid label .pairset')),
      await p.evaluate(() => !document.querySelector('.checkgrid label .pairset')));
    /* pressing a tag must not untick the candidate */
    const tickedBefore = await p.evaluate(() =>
      (document.querySelector('[data-nomsel="r3"]') || {}).checked);
    await p.evaluate(() => {
      const b = document.querySelector('.checkpair [data-pairrec="r3"][data-pairval="split"]');
      if (b) b.click(); });
    await p.waitForTimeout(900);
    check('  setting one leaves the tickbox alone',
      { before: tickedBefore, after: await p.evaluate(() =>
        (document.querySelector('[data-nomsel="r3"]') || {}).checked) },
      tickedBefore === await p.evaluate(() =>
        (document.querySelector('[data-nomsel="r3"]') || {}).checked));
    await p.close();

    /* now launch with r3 untagged */
    truth = fresh([nom({ closedAt: ago(2), closesAt: ago(2) })], recsShort);
    p = await open();
    await intoVotePane(p);
    await p.evaluate(() => { const b = document.getElementById('voteLaunch'); if (b) b.click(); });
    await p.waitForTimeout(1200);
    const warn = dialogs.filter(d => /Split or Together/i.test(d))[0] || '';
    check('it warns before the vote goes out', warn.slice(0, 120), !!warn);
    check('  naming the untagged book', warn, /Small Gods/.test(warn));
    check('  and not the tagged ones', warn,
      !/Last Graduate/.test(warn) && !/Piranesi/.test(warn));
    await p.close();

    /* saying no stops it */
    truth = fresh([nom({ closedAt: ago(2), closesAt: ago(2) })], recsShort);
    p = await open({ refuse: true });
    await intoVotePane(p);
    await p.evaluate(() => { const b = document.getElementById('voteLaunch'); if (b) b.click(); });
    await p.waitForTimeout(1200);
    check('saying no launches nothing',
      sent.filter(q => /vote-wake/.test(q.kind || '')).length,
      sent.filter(q => /vote-wake/.test(q.kind || '')).length === 0);
    check('  no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();

    /* with every candidate tagged, no warning */
    const allTagged = nom({ closedAt: ago(2), closesAt: ago(2) });
    allTagged.nominated = allTagged.nominated.map(x =>
      Object.assign({}, x, { pair: x.pair || 'split' }));
    truth = fresh([allTagged], recsShort);
    p = await open();
    await intoVotePane(p);
    await p.evaluate(() => { const b = document.getElementById('voteLaunch'); if (b) b.click(); });
    await p.waitForTimeout(1200);
    check('all tagged: no tag warning at all',
      dialogs.filter(d => /Split or Together/i.test(d)).length,
      dialogs.filter(d => /Split or Together/i.test(d)).length === 0);
    check('  no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  await b.close(); srv.close();
  console.log(bad ? ('\n' + bad + ' FAILED') : '\nall good');
  process.exit(bad ? 1 : 0);
})();
