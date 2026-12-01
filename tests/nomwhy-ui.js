/* The optional explanation under the Split / Together tag, in the page.
 * What the endpoint does is proved against the real Code.gs in
 * tests/nomtag-script.js; what is under test here is the box, what gets
 * sent, and what a member reads in a book panel.
 *
 *   NODE_PATH=/opt/node-tools/node_modules node tests/nomwhy-ui.js [page.html]
 */
const { chromium } = require('playwright');
const fs = require('fs'), http = require('http'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..');
const MARKER = '<script>window.__DEV_SITE = true;</script>\n';

let bad = 0;
const check = (label, value, ok) => {
  if (typeof ok !== 'boolean') {
    bad++; console.log(' BUG  ' + String(label).padEnd(58),
      'verdict is not a boolean: ' + JSON.stringify(ok)); return;
  }
  if (!ok) bad++;
  console.log((ok ? '  ok  ' : ' FAIL ') + String(label).padEnd(58), JSON.stringify(value));
};

function pageFile() {
  if (process.argv[2]) return process.argv[2];
  const dev = fs.readFileSync(path.join(ROOT, 'dev', 'index.html'), 'utf8');
  const out = path.join(os.tmpdir(), 'nomwhy-live.html');
  fs.writeFileSync(out, dev.replace(MARKER, ''));
  return out;
}

const NOW = '2026-12-01T12:00:00.000Z';
const ago = (h) => new Date(Date.parse(NOW) - h * 3600000).toISOString();
const ahead = (h) => new Date(Date.parse(NOW) + h * 3600000).toISOString();

/* Two lines and a blank one between them, so "keeps line breaks" is a real
   question. The angle brackets are the other half of it. */
const WHY1 = 'Deaths of children are on the page.\n\nSplit gives the back half room.';
const EVIL = '<b>bold</b> & "quoted" <script>alert(1)</script>';

(async () => {
  const PAGE = pageFile();
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'state.json'), 'utf8'));
  const ME = base.members[0];

  const rec = (id, title) => ({ id, title, author: 'A Writer', status: 'approved',
    by: 'Someone', pages: 300, genres: [], tropes: [], ageMin: 10, ageMax: 18,
    blurb: 'What the book is about.', cover: '', ratings: [], endorsements: [],
    dislikes: [] });
  const RECS = [rec('r1', 'The Last Graduate'), rec('r2', 'Piranesi'),
    rec('r3', 'Small Gods'), rec('r4', 'Red Queen')];

  /* r1: tag and words. r2: tag, no words. r3: words but no tag. */
  const nom = (o) => Object.assign({ id: 'nom-1', type: 'nomination', kind: 'nominate',
    candidates: [], opensAt: ago(48), closesAt: ahead(72), cancelledAt: null,
    closedAt: null, turnout: 4,
    nominated: [{ id: 'r1', n: 2, org: true, pair: 'split', why: WHY1 },
                { id: 'r2', n: 2, org: false, pair: 'together' },
                { id: 'r3', n: 1, org: false, why: 'Words with no tag.' }],
    totals: null, winner: null, tied: null, parent: null }, o || {});

  const vote = (o) => Object.assign({ id: 'v-1', type: 'vote', kind: 'rate',
    candidates: [
      { id: 'r1', title: 'The Last Graduate', author: 'A Writer', cover: '',
        pair: 'split', why: WHY1 },
      { id: 'r2', title: 'Piranesi', author: 'A Writer', cover: '', pair: 'together' },
      { id: 'r3', title: 'Small Gods', author: 'A Writer', cover: '' }],
    opensAt: ago(2), closesAt: ahead(24), cancelledAt: null, closedAt: null,
    turnout: 0, totals: null, winner: null, tied: null, nominated: null,
    resultsHidden: false, parent: null }, o || {});

  const fresh = (rounds) => {
    const st = JSON.parse(JSON.stringify(base));
    st.members = [ { id: ME.id, name: ME.name, joined: '', avatar: '', top5: [] },
                   { id: 'mb-two', name: 'Pareesa', joined: '', avatar: '', top5: [] } ];
    st.books = []; st.meetings = [];
    st.recs = RECS.map(r => Object.assign({}, r));
    st.votes = rounds;
    return st;
  };

  let truth = fresh([]), sent = [], tagReply = null, puts = [];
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
  await new Promise(r => srv.listen(8439, r));
  const b = await chromium.launch();

  async function open(opts) {
    opts = opts || {};
    sent = []; puts = [];
    const errs = [];
    const p = await b.newPage({ viewport: { width: opts.w || 1280, height: 1500 },
      hasTouch: (opts.w || 1280) <= 700 });
    p.on('pageerror', e => errs.push(String(e.message).slice(0, 180)));
    p.on('dialog', d => d.accept());
    await p.clock.install({ time: new Date(NOW) });
    await p.route('https://openlibrary.org/**', r => r.fulfill({ status: 200,
      contentType: 'application/json', body: '{"docs":[]}' }));
    await p.route('https://script.google.com/**', async r => {
      const q = JSON.parse(r.request().postData() || '{}');
      sent.push(q);
      const reply = o => r.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify(o) });
      if (q.kind === 'session') return reply({ ok: true,
        profile: { memberId: ME.id, name: ME.name, emailHint: 's@x' } });
      if (q.kind === 'vote-mine' || q.kind === 'nom-mine') return reply({ ok: true, mine: null });
      if (q.kind === 'nom-who') return reply({ ok: true, byRec: {}, nominated: [], organiser: [] });
      if (q.kind === 'vote-mail') return reply({ ok: true, installed: true, everyMinutes: 5,
        remindHours: 6, quota: 400, reserve: 20, flags: {} });
      if (q.kind === 'nom-tag') {
        if (tagReply) return reply(tagReply);
        /* The real endpoint answers with the whole published list, and
           leaves alone whichever field was not sent. */
        const round = (truth.votes || []).filter(v => v.id === q.payload.roundId)[0] || {};
        const counts = JSON.parse(JSON.stringify(round.nominated || []));
        counts.forEach(x => {
          if (String(x.id) !== String(q.payload.recId)) return;
          if (q.payload.hasOwnProperty('pair')) {
            if (q.payload.pair) x.pair = q.payload.pair; else delete x.pair; }
          if (q.payload.hasOwnProperty('why')) {
            const w = String(q.payload.why || '').replace(/\r\n?/g, '\n').trim();
            if (w) x.why = w; else delete x.why; }
        });
        round.nominated = counts;   /* so a reload sees it too */
        const out = { ok: true, counts: counts, turnout: round.turnout, published: true };
        if (q.payload.hasOwnProperty('pair')) out.pair = q.payload.pair;
        if (q.payload.hasOwnProperty('why')) out.why = q.payload.why;
        return reply(out);
      }
      if (q.kind === 'ping') return reply({ ok: true, pong: true, version: '2026-12-01b' });
      return reply({ ok: false });
    });
    await p.route('https://api.github.com/**', async r => {
      if (r.request().method() === 'PUT') { puts.push(r.request().url());
        return r.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ content: { sha: 'x' } }) }); }
      return r.fulfill({ status: 404, body: '{}' });
    });
    await p.addInitScript(() => { try {
      localStorage.setItem('marginNotes.session', 'tok');
      localStorage.setItem('marginNotes.ghToken', 't'); } catch (e) {} });
    await p.goto('http://localhost:8439/', { waitUntil: 'domcontentloaded' });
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
  const boxOf = (p, rid) => p.evaluate(i => {
    const ta = document.querySelector('[data-whyrec="' + i + '"]');
    if (!ta) return null;
    const box = ta.closest('.pairwhybox');
    return { value: ta.value, max: ta.getAttribute('maxlength'),
      label: (box.querySelector('.pairwhybox__l') || {}).textContent.trim(),
      count: (box.querySelector('.pairwhybox__n') || {}).textContent.trim(),
      save: !!box.querySelector('[data-whysave]'),
      undo: !!box.querySelector('[data-whyundo]') };
  }, rid);

  /* ===== 1. the box ===== */
  console.log('\n=== Admin: the box ===');
  truth = fresh([nom()]);
  let p = await open();
  await intoVotePane(p);
  let box = await boxOf(p, 'r1');
  check('every nominated book has one',
    await p.evaluate(() => document.querySelectorAll('[data-whyrec]').length),
    await p.evaluate(() => document.querySelectorAll('[data-whyrec]').length === 3));
  check('  it is under the pills, not inside the row',
    await p.evaluate(() => {
      const ta = document.querySelector('[data-whyrec="r1"]');
      const item = ta.closest('.vocabitem');
      return !!item && !ta.closest('.vocabrow') && !!item.querySelector('.pairset'); }),
    await p.evaluate(() => {
      const ta = document.querySelector('[data-whyrec="r1"]');
      const item = ta.closest('.vocabitem');
      return !!item && !ta.closest('.vocabrow') && !!item.querySelector('.pairset'); }));
  check('  asking Why, with the examples', box && box.label,
    !!box && /^Why\?/.test(box.label) && /trigger warnings/.test(box.label));
  check('  holding what is stored', box && box.value, box.value === WHY1);
  check('  capped at 500', box && box.max, box.max === '500');
  check('  with a counter showing the length', box && box.count,
    box.count === WHY1.length + ' / 500');
  check('  and nothing to save until it changes', box && [box.save, box.undo],
    box.save === false && box.undo === false);
  check('a book with no words has an empty box', (await boxOf(p, 'r2')).value,
    (await boxOf(p, 'r2')).value === '');

  /* typing */
  await p.fill('[data-whyrec="r2"]', 'One go is fine.');
  await p.waitForTimeout(300);
  box = await boxOf(p, 'r2');
  check('typing moves the counter', box.count, box.count === '15 / 500');
  check('  and offers Save and Undo', [box.save, box.undo],
    box.save === true && box.undo === true);
  check('  without sending anything yet',
    sent.filter(q => q.kind === 'nom-tag').length,
    sent.filter(q => q.kind === 'nom-tag').length === 0);

  /* save */
  await p.evaluate(() => {
    const b = document.querySelector('[data-whysave$="|r2"]'); if (b) b.click(); });
  await p.waitForTimeout(900);
  const saved = sent.filter(q => q.kind === 'nom-tag');
  check('Save sends the words', saved.length && saved[0].payload,
    saved.length === 1 && saved[0].payload.recId === 'r2' &&
    saved[0].payload.why === 'One go is fine.');
  check('  and sends no tag with them, so the tag is left alone',
    saved[0] && Object.keys(saved[0].payload).sort().join(','),
    !saved[0].payload.hasOwnProperty('pair'));
  check('  through nom-tag, with no whole-state save', puts.length, puts.length === 0);
  box = await boxOf(p, 'r2');
  check('  the box settles and says so', [box.value, box.save],
    box.value === 'One go is fine.' && box.save === false);
  check('  and the tag beside it is untouched',
    await p.evaluate(() => [...document.querySelectorAll('[data-pairrec="r2"]')]
      .filter(x => x.getAttribute('aria-pressed') === 'true')
      .map(x => x.getAttribute('data-pairval'))),
    await p.evaluate(() => [...document.querySelectorAll('[data-pairrec="r2"]')]
      .filter(x => x.getAttribute('aria-pressed') === 'true')
      .map(x => x.getAttribute('data-pairval'))[0] === 'together'));
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  /* ===== 2. undo, clearing, and a refusal ===== */
  console.log('\n=== Admin: undo, clear, refuse ===');
  truth = fresh([nom()]);
  p = await open();
  await intoVotePane(p);
  await p.fill('[data-whyrec="r1"]', 'scrap this');
  await p.waitForTimeout(300);
  await p.evaluate(() => {
    const b = document.querySelector('[data-whyundo$="|r1"]'); if (b) b.click(); });
  await p.waitForTimeout(500);
  box = await boxOf(p, 'r1');
  check('Undo puts back what was stored', box.value, box.value === WHY1);
  check('  and sends nothing', sent.filter(q => q.kind === 'nom-tag').length,
    sent.filter(q => q.kind === 'nom-tag').length === 0);
  /* clear it */
  await p.fill('[data-whyrec="r1"]', '');
  await p.waitForTimeout(300);
  await p.evaluate(() => {
    const b = document.querySelector('[data-whysave$="|r1"]'); if (b) b.click(); });
  await p.waitForTimeout(900);
  const cleared = sent.filter(q => q.kind === 'nom-tag').slice(-1)[0];
  check('an empty box clears it', cleared && cleared.payload.why,
    !!cleared && cleared.payload.why === '');
  check('  and the tag survives the clearing',
    await p.evaluate(() => [...document.querySelectorAll('[data-pairrec="r1"]')]
      .filter(x => x.getAttribute('aria-pressed') === 'true')
      .map(x => x.getAttribute('data-pairval'))[0]),
    await p.evaluate(() => [...document.querySelectorAll('[data-pairrec="r1"]')]
      .filter(x => x.getAttribute('aria-pressed') === 'true')
      .map(x => x.getAttribute('data-pairval'))[0] === 'split'));
  await p.close();

  truth = fresh([nom()]);
  tagReply = { ok: false, error: 'organiser only' };
  p = await open();
  await intoVotePane(p);
  await p.fill('[data-whyrec="r2"]', 'nope');
  await p.waitForTimeout(300);
  await p.evaluate(() => {
    const b = document.querySelector('[data-whysave$="|r2"]'); if (b) b.click(); });
  await p.waitForTimeout(900);
  box = await boxOf(p, 'r2');
  check('a refusal keeps the words in the box to try again', box.value,
    box.value === 'nope');
  check('  with Save still offered', box.save, box.save === true);
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  tagReply = null;
  await p.close();

  /* ===== 3. what a member reads ===== */
  console.log('\n=== the book panel ===');
  for (const w of [1280, 390, 360]) {
    truth = fresh([nom()]);
    p = await open({ w });
    await p.click('#tab-nominations'); await p.waitForTimeout(800);
    const read = async (rid) => {
      await p.evaluate(i => {
        const c = document.querySelector('#nomGrid [data-rec="' + i + '"]');
        if (c) c.click(); }, rid);
      await p.waitForTimeout(600);
      const out = await p.evaluate(() => {
        const body = document.getElementById('bookModalBody');
        const n = body.querySelector('.pairwhy');
        const blurb = [...body.querySelectorAll('p')]
          .filter(x => /What the book is about/.test(x.textContent))[0];
        return {
          has: !!n,
          k: n ? (n.querySelector('.pairwhy__k') || {}).textContent : null,
          t: n ? ((n.querySelector('.pairwhy__t') || {}).textContent || null) : null,
          wrap: n ? getComputedStyle(n).whiteSpace : null,
          html: n ? n.innerHTML : '',
          afterBlurb: !!(n && blurb &&
            (blurb.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)),
          overflow: body.scrollWidth - body.clientWidth,
        };
      });
      await p.keyboard.press('Escape'); await p.waitForTimeout(350);
      return out;
    };
    const a = await read('r1');
    check(w + 'px: a tagged book with words shows both', [a.k, (a.t || '').slice(0, 20)],
      a.has === true && a.k === 'Split' && a.t === WHY1);
    check('  directly under the summary', a.afterBlurb, a.afterBlurb === true);
    check('  with the line breaks kept', a.wrap, /pre-wrap/.test(String(a.wrap)));
    check('  and nothing overflowing', a.overflow, a.overflow <= 1);
    const bb = await read('r2');
    check('  a tag with no words shows the tag alone', [bb.has, bb.k, bb.t],
      bb.has === true && bb.k === 'Together' && bb.t === null);
    const c = await read('r3');
    check('  words with no tag show nothing at all', c.has, c.has === false);
    const d = await read('r4');
    check('  a book not in the round shows nothing', d.has, d.has === false);
    check('  no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  /* ===== 4. nothing is rendered as HTML ===== */
  console.log('\n=== the text is text ===');
  {
    const ev = nom();
    ev.nominated[0].why = EVIL;
    truth = fresh([ev]);
    p = await open();
    await p.click('#tab-nominations'); await p.waitForTimeout(800);
    await p.evaluate(() => {
      const c = document.querySelector('#nomGrid [data-rec="r1"]'); if (c) c.click(); });
    await p.waitForTimeout(600);
    const out = await p.evaluate(() => {
      const n = document.querySelector('#bookModalBody .pairwhy__t');
      return { text: n ? n.textContent : null,
        tags: n ? n.querySelectorAll('*').length : -1,
        scripts: document.querySelectorAll('#bookModalBody script').length };
    });
    check('it reads back exactly as typed', out.text, out.text === EVIL);
    check('  with no elements made from it', out.tags, out.tags === 0);
    check('  and no script anywhere near it', out.scripts, out.scripts === 0);
    check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  /* ===== 5. the ballot carries it ===== */
  console.log('\n=== once a vote has launched ===');
  truth = fresh([vote()]);
  p = await open();
  await p.click('#tab-nominations'); await p.waitForTimeout(800);
  await p.evaluate(() => {
    const c = document.querySelector('#voteGrid [data-rec="r1"]'); if (c) c.click(); });
  await p.waitForTimeout(600);
  const bal = await p.evaluate(() => {
    const n = document.querySelector('#bookModalBody .pairwhy');
    return { has: !!n, k: n ? (n.querySelector('.pairwhy__k') || {}).textContent : null,
      t: n ? (n.querySelector('.pairwhy__t') || {}).textContent : null };
  });
  check('a candidate keeps its words after launch', [bal.k, (bal.t || '').slice(0, 20)],
    bal.has === true && bal.k === 'Split' && bal.t === WHY1);
  await p.keyboard.press('Escape'); await p.waitForTimeout(350);
  await p.evaluate(() => {
    const c = document.querySelector('#voteGrid [data-rec="r2"]'); if (c) c.click(); });
  await p.waitForTimeout(600);
  const bal2 = await p.evaluate(() => {
    const n = document.querySelector('#bookModalBody .pairwhy');
    return { has: !!n, t: n ? !!n.querySelector('.pairwhy__t') : null };
  });
  check('  a candidate with a tag and no words shows the tag', [bal2.has, bal2.t],
    bal2.has === true && bal2.t === false);
  check('  members get no box to type in',
    await p.evaluate(() => document.querySelectorAll('#bookModalBody [data-whyrec]').length),
    await p.evaluate(() => document.querySelectorAll('#bookModalBody [data-whyrec]').length === 0));
  check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
  await p.close();

  await b.close(); srv.close();
  console.log(bad ? ('\n' + bad + ' FAILED') : '\nall good');
  process.exit(bad ? 1 : 0);
})();
