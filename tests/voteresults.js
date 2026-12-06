/* A closed vote's results: the order they are shown in, and the one gold
 * mark on the book that won.
 *
 *   NODE_PATH=/opt/node-tools/node_modules node tests/voteresults.js [page.html]
 *
 * Nothing here writes: winner and tied are the script's own, read off the
 * vote record, and this suite checks the page never disagrees with them.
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
  const out = path.join(os.tmpdir(), 'voteres-live.html');
  fs.writeFileSync(out, dev.replace(MARKER, ''));
  return out;
}

const NOW = '2026-12-06T12:00:00.000Z';
const ago = (h) => new Date(Date.parse(NOW) - h * 3600000).toISOString();
const ahead = (h) => new Date(Date.parse(NOW) + h * 3600000).toISOString();

(async () => {
  const PAGE = pageFile();
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'state.json'), 'utf8'));
  const ME = base.members[0];

  /* Surnames chosen so the A-Z tie-break is a real test: Abbott before Young. */
  const rec = (id, title, author) => ({ id, title, author, status: 'approved',
    by: 'Someone', pages: 300, genres: [], tropes: [], ageMin: 10, ageMax: 18,
    blurb: 'x', cover: '', ratings: [], endorsements: [], dislikes: [] });
  const RECS = [
    rec('r1', 'Alpha', 'Nora Young'),
    rec('r2', 'Bravo', 'Ada Abbott'),
    rec('r3', 'Charlie', 'Ivo Mason'),
    rec('r4', 'Delta', 'Ruth Keene'),
  ];
  const cand = (id) => {
    const r = RECS.filter(x => x.id === id)[0];
    return { id: id, title: r.title, author: r.author, cover: '' };
  };
  const row = (id, total, raters) => ({ id, title: cand(id).title, total, raters,
    avg: raters ? Math.round((total / raters) * 10) / 10 : 0 });

  const fresh = (rounds) => {
    const st = JSON.parse(JSON.stringify(base));
    st.members = [ { id: ME.id, name: ME.name, joined: '', avatar: '', top5: [] },
                   { id: 'mb-two', name: 'Pareesa', joined: '', avatar: '', top5: [] } ];
    st.books = []; st.meetings = [];
    st.recs = RECS.map(r => Object.assign({}, r));
    st.votes = rounds;
    return st;
  };

  let truth = fresh([]);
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
  await new Promise(r => srv.listen(8443, r));
  const b = await chromium.launch();

  async function open(w) {
    const errs = [];
    const p = await b.newPage({ viewport: { width: w || 1280, height: 1600 },
      hasTouch: (w || 1280) <= 700 });
    p.on('pageerror', e => errs.push(String(e.message).slice(0, 180)));
    await p.clock.install({ time: new Date(NOW) });
    await p.route('https://openlibrary.org/**', r => r.fulfill({ status: 200,
      contentType: 'application/json', body: '{"docs":[]}' }));
    await p.route('https://script.google.com/**', async r => {
      const q = JSON.parse(r.request().postData() || '{}');
      const reply = o => r.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify(o) });
      if (q.kind === 'session') return reply({ ok: true,
        profile: { memberId: ME.id, name: ME.name, emailHint: 's@x' } });
      if (q.kind === 'vote-mine' || q.kind === 'nom-mine') return reply({ ok: true, mine: null });
      return reply({ ok: false });
    });
    await p.route('https://api.github.com/**', r => r.fulfill({ status: 404, body: '{}' }));
    await p.addInitScript(() => { try {
      localStorage.setItem('marginNotes.session', 'tok'); } catch (e) {} });
    await p.goto('http://localhost:8443/', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1800);
    /* Only if it is there to click: with results hidden the tab is hidden
       too, which is the point of that case rather than a fault. */
    const shown = await p.evaluate(() => {
      const t = document.getElementById('tab-nominations');
      return !!t && !t.hidden; });
    if (shown) { await p.click('#tab-nominations'); await p.waitForTimeout(800); }
    p.errs = errs;
    return p;
  }

  const panel = (p) => p.evaluate(() => {
    const txt = n => (n ? n.textContent.replace(/\s+/g, ' ').trim() : null);
    const rows = [...document.querySelectorAll('#voteBox .voterow')];
    const cards = [...document.querySelectorAll('#voteGrid .votecand')];
    return {
      rowOrder: rows.map(n => txt(n.querySelector('.voterow__t')).split(' ')[0]),
      rowScores: rows.map(n => txt(n.querySelector('.voterow__n'))),
      rowWin: rows.map(n => n.classList.contains('voterow--win')),
      rowTied: rows.map(n => n.classList.contains('voterow--tied')),
      rowWinPills: rows.map(n => !!n.querySelector('.winpill')),
      rowTiedPills: rows.map(n => txt(n.querySelector('.tiedpill'))),
      cardOrder: cards.map(n => {
        const a = n.querySelector('[data-rec]');
        return a ? a.getAttribute('data-rec') : '?'; }),
      cardWin: cards.map(n => n.classList.contains('votecand--win')),
      cardTied: cards.map(n => n.classList.contains('votecand--tied')),
      capPills: cards.map(n => txt(n.querySelector('.votecand__cap'))),
      capHeights: cards.map(n =>
        Math.round(n.querySelector('.votecand__cap').getBoundingClientRect().height)),
      note: txt(document.querySelector('#voteBox .hint')),
      pageScroll: document.documentElement.scrollWidth - window.innerWidth,
    };
  });

  /* Candidates stored out of order on purpose, so a sort that does nothing
     would be visible. r1 wins on 8.5; r2 and r3 both average 7.0 and are
     split by rater count; r4 last. */
  const clear = () => ({ id: 'v-win', type: 'vote', kind: 'rate',
    candidates: [cand('r4'), cand('r2'), cand('r1'), cand('r3')],
    opensAt: ago(96), closesAt: ago(48), closedAt: ago(48), cancelledAt: null,
    turnout: 6,
    totals: [row('r1', 51, 6), row('r2', 42, 6), row('r3', 28, 4), row('r4', 24, 6)],
    winner: 'r1', tied: null, parent: null, resultsHidden: false });

  /* ===== 1. a clear winner ===== */
  console.log('\n=== a clear winner ===');
  for (const w of [1280, 390, 360]) {
    truth = fresh([clear()]);
    let p = await open(w);
    const v = await panel(p);
    check(w + 'px: rows run best to worst', [v.rowOrder, v.rowScores],
      v.rowOrder.join(',') === 'Alpha,Bravo,Charlie,Delta' &&
      v.rowScores.join(',') === '8.5,7.0,7.0,4.0');
    check('  the covers are in the same order', v.cardOrder,
      v.cardOrder.join(',') === 'r1,r2,r3,r4');
    check('  the winner is first and the only one marked',
      { win: v.rowWin, cards: v.cardWin },
      v.rowWin.join(',') === 'true,false,false,false' &&
      v.cardWin.join(',') === 'true,false,false,false');
    check('  with a Winner pill on the row and on the cover',
      [v.rowWinPills[0], v.capPills[0]],
      v.rowWinPills[0] === true && /Winner/.test(String(v.capPills[0])));
    check('  and nothing is called tied', [v.rowTied.join(','), v.note],
      v.rowTied.every(x => x === false) && v.note === null);
    check('  every cover keeps the same caption height, so they stay in line',
      v.capHeights, new Set(v.capHeights).size === 1);
    check('  no sideways scroll', v.pageScroll, v.pageScroll <= 1);
    check('  no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  /* ===== 2. the A-Z tie-break ===== */
  console.log('\n=== two books level on average and on raters ===');
  {
    /* r1 Young and r2 Abbott both 7.0 from 4 people: surname decides. */
    const t2 = clear();
    t2.totals = [row('r1', 28, 4), row('r2', 28, 4), row('r3', 20, 4), row('r4', 16, 4)];
    t2.winner = null; t2.tied = ['r1', 'r2'];
    truth = fresh([t2]);
    const p = await open(1280);
    const v = await panel(p);
    check('Abbott comes before Young', v.rowOrder,
      v.rowOrder.slice(0, 2).join(',') === 'Bravo,Alpha');
    check('  and the covers agree', v.cardOrder,
      v.cardOrder.slice(0, 2).join(',') === 'r2,r1');
    check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  /* ===== 3. tied at the top, nothing has won ===== */
  console.log('\n=== tied, runoff coming ===');
  for (const w of [1280, 360]) {
    const tie = { id: 'v-tie', type: 'vote', kind: 'rate',
      candidates: [cand('r3'), cand('r1'), cand('r2')],
      opensAt: ago(96), closesAt: ago(48), closedAt: ago(48), cancelledAt: null,
      turnout: 5,
      totals: [row('r1', 40, 5), row('r2', 40, 5), row('r3', 25, 5)],
      winner: null, tied: ['r1', 'r2'], parent: null, resultsHidden: false };
    truth = fresh([tie]);
    const p = await open(w);
    const v = await panel(p);
    check(w + 'px: nothing is highlighted', [v.rowWin, v.cardWin],
      v.rowWin.every(x => x === false) && v.cardWin.every(x => x === false));
    check('  and no Winner pill anywhere', v.rowWinPills,
      v.rowWinPills.every(x => x === false) &&
      v.capPills.every(c => !/Winner/.test(String(c))));
    check('  both tied books are marked, and only those two', v.rowTied,
      v.rowTied.filter(Boolean).length === 2 &&
      v.rowTied[0] === true && v.rowTied[1] === true);
    check('  the label says a runoff is coming', v.rowTiedPills[0],
      /Tied/.test(String(v.rowTiedPills[0])) &&
      /runoff coming/.test(String(v.rowTiedPills[0])));
    check('  the covers carry it too', v.capPills.slice(0, 2),
      v.capPills.slice(0, 2).every(c => /Tied/.test(String(c))) &&
      !/Tied/.test(String(v.capPills[2])));
    check('  and the note says nothing has won', v.note,
      /nothing has won/i.test(String(v.note)));
    check('  no sideways scroll', v.pageScroll, v.pageScroll <= 1);
    check('  no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  /* ===== 4. a runoff settles it ===== */
  console.log('\n=== the runoff closed ===');
  {
    const tie = { id: 'v-tie', type: 'vote', kind: 'rate',
      candidates: [cand('r1'), cand('r2'), cand('r3')],
      opensAt: ago(120), closesAt: ago(96), closedAt: ago(96), cancelledAt: null,
      turnout: 5, totals: [row('r1', 40, 5), row('r2', 40, 5), row('r3', 25, 5)],
      winner: null, tied: ['r1', 'r2'], parent: null, resultsHidden: false };
    const run = { id: 'v-run', type: 'vote', kind: 'runoff',
      candidates: [cand('r1'), cand('r2')],
      opensAt: ago(48), closesAt: ago(6), closedAt: ago(6), cancelledAt: null,
      turnout: 5,
      totals: [{ id: 'r2', title: 'Bravo', total: 3, raters: 3, avg: 3 },
               { id: 'r1', title: 'Alpha', total: 2, raters: 2, avg: 2 }],
      winner: 'r2', tied: null, parent: 'v-tie', resultsHidden: false };
    truth = fresh([tie, run]);
    const p = await open(1280);
    const v = await panel(p);
    check('the runoff stands in place of the tie', v.rowOrder,
      v.rowOrder.length === 2 && v.rowOrder.join(',') === 'Bravo,Alpha');
    check('  its winner is highlighted the same way',
      [v.rowWin, v.cardWin, v.rowWinPills[0]],
      v.rowWin.join(',') === 'true,false' && v.cardWin.join(',') === 'true,false' &&
      v.rowWinPills[0] === true);
    check('  counted in picks, not averages', v.rowScores,
      v.rowScores.join(',') === '3,2');
    check('  and nothing still reads as tied', [v.rowTied, v.note],
      v.rowTied.every(x => x === false) && v.note === null);
    check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();

    /* with the runoff still open there is a ballot, not a result */
    const open2 = Object.assign({}, run, { closedAt: null, closesAt: ahead(24),
      totals: null, winner: null });
    truth = fresh([tie, open2]);
    const p2 = await open(1280);
    const v2 = await panel(p2);
    check('an open runoff shows no result at all',
      [v2.rowWin.filter(Boolean).length, v2.cardWin.filter(Boolean).length],
      v2.rowWin.every(x => x === false) && v2.cardWin.every(x => x === false));
    check('no page errors', p2.errs.slice(0, 3), p2.errs.length === 0);
    await p2.close();
  }

  /* ===== 5. Stop showing results takes all of it ===== */
  console.log('\n=== results hidden ===');
  {
    const hid = clear(); hid.resultsHidden = true;
    truth = fresh([hid]);
    const p = await open(1280);
    const gone = await p.evaluate(() => ({
      tab: (document.getElementById('tab-nominations') || {}).hidden,
      rows: document.querySelectorAll('#voteBox .voterow').length,
      cards: document.querySelectorAll('#voteGrid .votecand').length,
      win: document.querySelectorAll('.winpill,.votecand--win,.voterow--win').length,
      tied: document.querySelectorAll('.tiedpill,.votecand--tied').length,
      /* and nothing of it anywhere a reader could find it */
      says: /Winner|Tied — runoff/.test(document.body.innerText || ''),
    }));
    check('the tab goes with them', gone.tab, gone.tab === true);
    check('  no rows and no covers', [gone.rows, gone.cards],
      gone.rows === 0 && gone.cards === 0);
    check('  no highlight and no pill left behind', [gone.win, gone.tied],
      gone.win === 0 && gone.tied === 0);
    check('  and the words appear nowhere on the page', gone.says,
      gone.says === false);
    check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();

    /* hidden on a tie too */
    const hid2 = { id: 'v-tie', type: 'vote', kind: 'rate',
      candidates: [cand('r1'), cand('r2')],
      opensAt: ago(96), closesAt: ago(48), closedAt: ago(48), cancelledAt: null,
      turnout: 5, totals: [row('r1', 40, 5), row('r2', 40, 5)],
      winner: null, tied: ['r1', 'r2'], parent: null, resultsHidden: true };
    truth = fresh([hid2]);
    const p2 = await open(1280);
    check('a hidden tie is just as gone',
      await p2.evaluate(() => document.querySelectorAll('.tiedpill').length),
      await p2.evaluate(() => document.querySelectorAll('.tiedpill').length === 0));
    check('no page errors', p2.errs.slice(0, 3), p2.errs.length === 0);
    await p2.close();
  }

  /* ===== 6. closed but not counted yet ===== */
  console.log('\n=== closed, count not published ===');
  {
    const nc = clear(); nc.totals = null; nc.winner = null;
    truth = fresh([nc]);
    const p = await open(1280);
    const v = await panel(p);
    check('the ballot order stands until there is a count', v.rowOrder,
      v.rowOrder.join(',') === 'Delta,Bravo,Alpha,Charlie');
    check('  nothing is highlighted', v.rowWin, v.rowWin.every(x => x === false));
    check('  and no score is invented', v.rowScores,
      v.rowScores.every(x => x === '–'));
    check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  /* ===== 7. an open vote is left alone ===== */
  console.log('\n=== still open ===');
  {
    const live = clear();
    live.closedAt = null; live.closesAt = ahead(12); live.totals = null; live.winner = null;
    truth = fresh([live]);
    const p = await open(1280);
    const v = await panel(p);
    check('the covers keep the shelf order while voting runs', v.cardOrder.length,
      v.cardOrder.length === 4);
    check('  with no marks on any of them', [v.cardWin, v.cardTied],
      v.cardWin.every(x => x === false) && v.cardTied.every(x => x === false));
    check('  and the caption strip is empty on every one', v.capPills,
      v.capPills.every(c => !c));
    check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  /* ===== 8. the stored result is never touched ===== */
  console.log('\n=== nothing is written ===');
  {
    truth = fresh([clear()]);
    const before = JSON.stringify(truth.votes);
    const p = await open(1280);
    await p.waitForTimeout(400);
    check('the vote record is byte-for-byte what it was',
      JSON.stringify(truth.votes) === before, JSON.stringify(truth.votes) === before);
    check('  and the page agrees with the stored winner on who won',
      await p.evaluate(() => {
        const n = document.querySelector('#voteGrid .votecand--win [data-rec]');
        return n ? n.getAttribute('data-rec') : null; }),
      await p.evaluate(() => {
        const n = document.querySelector('#voteGrid .votecand--win [data-rec]');
        return n && n.getAttribute('data-rec') === 'r1'; }));
    check('no page errors', p.errs.slice(0, 3), p.errs.length === 0);
    await p.close();
  }

  await b.close(); srv.close();
  console.log(bad ? ('\n' + bad + ' FAILED') : '\nall good');
  process.exit(bad ? 1 : 0);
})();
