/* The Split / Together tag on a nomination, against the real backend/Code.gs.
 *
 *   NODE_PATH=/opt/node-tools/node_modules node tests/nomtag-script.js
 *
 * nom-tag is blocked on the test site like every other writing endpoint, so
 * this is the only place short of the live site where it can be proved. The
 * one that matters most is the last section: nomCounts() rebuilds the
 * published `nominated` array from scratch on every change, so a tag has to
 * come back out of the private store each time or it would quietly vanish
 * the next time somebody nominated.
 */
const gas = require('./lib/gas');

let bad = 0;
const check = (label, value, ok) => {
  if (typeof ok !== 'boolean') {
    bad++; console.log(' BUG  ' + String(label).padEnd(56),
      'verdict is not a boolean: ' + JSON.stringify(ok)); return;
  }
  if (!ok) bad++;
  console.log((ok ? '  ok  ' : ' FAIL ') + String(label).padEnd(56), JSON.stringify(value));
};

const NOW = '2026-12-01T12:00:00.000Z';
const ago = (h) => new Date(Date.parse(NOW) - h * 3600000).toISOString();
const ahead = (h) => new Date(Date.parse(NOW) + h * 3600000).toISOString();

const ORG = 'organiser@example.com';
const MEM = 'member@example.com';

/* Open by default; the closed case passes closedAt. */
const round = (o) => Object.assign({
  id: 'nom-1', type: 'nomination', kind: 'nominate', candidates: [],
  opensAt: ago(48), closesAt: ahead(48), cancelledAt: null, closedAt: null,
  turnout: 2, nominated: [{ id: 'r1', n: 2, org: false }],
  totals: null, winner: null, tied: null, parent: null }, o || {});

const baseState = (rounds) => ({
  rev: 10,
  club: { name: 'Cousins Book Club' },
  members: [
    { id: 'mb-org', name: 'Saira', notifyRef: 'ref-org' },
    { id: 'mb-two', name: 'Pareesa', notifyRef: 'ref-two' },
  ],
  recs: [
    { id: 'r1', title: 'The Book Thief', status: 'approved' },
    { id: 'r2', title: 'Piranesi', status: 'approved' },
    { id: 'r3', title: 'The Last Graduate', status: 'approved' },
  ],
  books: [], meetings: [], votes: rounds,
});

function boot(rounds, noms) {
  const s = gas.load({ state: baseState(rounds), now: NOW, props: {
    'sess:org-token': JSON.stringify({ email: ORG, expires: Date.parse(NOW) + 60 * 86400000 }),
    'sess:mem-token': JSON.stringify({ email: MEM, expires: Date.parse(NOW) + 60 * 86400000 }),
    'email:ref-org': ORG,
    'email:ref-two': MEM,
  }});
  s.props['noms:nom-1'] = JSON.stringify(noms || {
    members: { 'mb-org': { recId: 'r1', at: ago(20) }, 'mb-two': { recId: 'r1', at: ago(10) } },
    organiser: ['r3'] });
  return s;
}
const tag = (s, recId, pair, who) => s.call('nom-tag',
  { token: who || 'org-token', roundId: 'nom-1', recId: recId, pair: pair });
const theRound = (s) => (s.state().votes || []).filter(v => v.id === 'nom-1')[0];
const entry = (s, id) => (theRound(s).nominated || []).filter(x => x.id === id)[0] || null;
const stored = (s) => JSON.parse(s.props['noms:nom-1'] || '{}');

console.log('=== setting one, on an open round ===');
{
  const s = boot([round()]);
  check('before anything, nothing is tagged',
    (theRound(s).nominated || []).map(x => x.pair),
    (theRound(s).nominated || []).every(x => x.pair === undefined));

  const res = tag(s, 'r1', 'split');
  check('the call is taken', res, res.ok === true && res.pair === 'split');
  check('  it is on the published entry', entry(s, 'r1'),
    (entry(s, 'r1') || {}).pair === 'split');
  check('  and in the private store', stored(s).tags, stored(s).tags.r1 === 'split');
  check('  the other book is untouched', entry(s, 'r3'),
    (entry(s, 'r3') || {}).pair === undefined);
  check('  counts and turnout are unchanged',
    { n: (entry(s, 'r1') || {}).n, turnout: theRound(s).turnout },
    (entry(s, 'r1') || {}).n === 2 && theRound(s).turnout === 2);
  check('  the nominations themselves are untouched',
    Object.keys(stored(s).members).sort().join(','),
    Object.keys(stored(s).members).sort().join(',') === 'mb-org,mb-two');
  check('  one write, and the lock was given back',
    [s.fetched.filter(f => f.method === 'put').length, s.locksHeld()],
    s.fetched.filter(f => f.method === 'put').length === 1 && s.locksHeld() === 0);
  check('  nothing was emailed', s.mail.length, s.mail.length === 0);
}

console.log('\n=== the organiser’s own book, and the other value ===');
{
  const s = boot([round()]);
  const res = tag(s, 'r3', 'together');
  check('a book the organiser added can be tagged', res, res.ok === true);
  check('  and it reads Together', entry(s, 'r3'),
    (entry(s, 'r3') || {}).pair === 'together');
  check('  with its org flag intact', entry(s, 'r3'), (entry(s, 'r3') || {}).org === true);
}

console.log('\n=== changing it, and clearing it ===');
{
  const s = boot([round()]);
  tag(s, 'r1', 'split');
  tag(s, 'r1', 'together');
  check('the last one wins', entry(s, 'r1'), (entry(s, 'r1') || {}).pair === 'together');
  const res = tag(s, 'r1', '');
  check('an empty value clears it', res, res.ok === true && res.pair === '');
  check('  the field goes away rather than going blank', entry(s, 'r1'),
    !!entry(s, 'r1') && entry(s, 'r1').pair === undefined);
  check('  and it is out of the store too', stored(s).tags,
    stored(s).tags.r1 === undefined);
}

console.log('\n=== what is refused ===');
{
  const s = boot([round()]);
  check('a member cannot set one', tag(s, 'r1', 'split', 'mem-token'),
    tag(s, 'r1', 'split', 'mem-token').error === 'organiser only');
  check('  nor can a signed-out caller',
    s.call('nom-tag', { roundId: 'nom-1', recId: 'r1', pair: 'split' }).error,
    s.call('nom-tag', { roundId: 'nom-1', recId: 'r1', pair: 'split' }).error === 'signed out');
  check('a value that is neither is refused', tag(s, 'r1', 'maybe'),
    tag(s, 'r1', 'maybe').error === 'not a tag');
  check('  and nothing was stored for it', stored(s).tags,
    Object.keys(stored(s).tags || {}).length === 0);
  check('a book that is not standing is refused', tag(s, 'r2', 'split'),
    /not standing/.test(tag(s, 'r2', 'split').error || ''));
  check('a round that does not exist is refused',
    s.call('nom-tag', { token: 'org-token', roundId: 'nope', recId: 'r1', pair: 'split' }).error,
    s.call('nom-tag', { token: 'org-token', roundId: 'nope', recId: 'r1', pair: 'split' })
      .error === 'no such round');
  check('  and no book at all is refused', tag(s, '', 'split'),
    tag(s, '', 'split').error === 'no book');
  check('the refusals left the lock alone', s.locksHeld(), s.locksHeld() === 0);
}

console.log('\n=== a closed round can still be tagged ===');
{
  /* The vote is launched from the closed pane, so an untagged candidate has
     to be fixable there. */
  const s = boot([round({ closedAt: ago(2), closesAt: ago(2) })]);
  const res = tag(s, 'r1', 'split');
  check('it is allowed after the round shuts', res, res.ok === true);
  check('  and lands on the entry', entry(s, 'r1'), (entry(s, 'r1') || {}).pair === 'split');
}

console.log('\n=== THE ONE THAT MATTERS: it survives a republish ===');
{
  const s = boot([round()]);
  tag(s, 'r1', 'split');
  tag(s, 'r3', 'together');

  /* Somebody nominates. nomCounts() rebuilds the whole published array. */
  const cast = s.call('nom-cast', { token: 'mem-token', roundId: 'nom-1', recId: 'r2' });
  check('a member nominates something else', cast, cast.ok === true);
  check('  which rebuilt the published list',
    (theRound(s).nominated || []).map(x => x.id).sort().join(','),
    (theRound(s).nominated || []).map(x => x.id).sort().join(',') === 'r1,r2,r3');
  check('  Split survived it', entry(s, 'r1'), (entry(s, 'r1') || {}).pair === 'split');
  check('  Together survived it', entry(s, 'r3'), (entry(s, 'r3') || {}).pair === 'together');
  check('  and the new arrival is Not set', entry(s, 'r2'),
    !!entry(s, 'r2') && entry(s, 'r2').pair === undefined);

  /* And through the organiser adding a book, which republishes too. */
  const add = s.call('nom-add', { token: 'org-token', roundId: 'nom-1', recId: 'r2' });
  check('the organiser adds one as well', add, add.ok === true);
  check('  the tags are still there',
    (theRound(s).nominated || []).map(x => x.id + ':' + (x.pair || '-')).sort().join(','),
    (theRound(s).nominated || []).filter(x => x.id === 'r1')[0].pair === 'split' &&
    (theRound(s).nominated || []).filter(x => x.id === 'r3')[0].pair === 'together');
}

console.log('\n=== withdrawn and put forward again ===');
{
  const s = boot([round()]);
  tag(s, 'r3', 'split');
  /* r3 is the organiser's own, so she can take it back off and put it on. */
  const del = s.call('nom-del', { token: 'org-token', roundId: 'nom-1', recId: 'r3' });
  check('it comes off the list', del,
    del.ok === true && !entry(s, 'r3'));
  const back = s.call('nom-add', { token: 'org-token', roundId: 'nom-1', recId: 'r3' });
  check('and goes back on', back, back.ok === true && !!entry(s, 'r3'));
  check('  wearing what it wore before', entry(s, 'r3'),
    (entry(s, 'r3') || {}).pair === 'split');
  check('  and it can still be changed', tag(s, 'r3', 'together'),
    tag(s, 'r3', 'together').ok === true);
  check('  to the new value', entry(s, 'r3'), (entry(s, 'r3') || {}).pair === 'together');
}

console.log('\n=== the explanation beside the tag ===');
{
  const s = boot([round()]);
  const why = (recId, text) => s.call('nom-tag',
    { token: 'org-token', roundId: 'nom-1', recId: recId, why: text });

  const res = why('r1', 'Heavy on grief in the back half.');
  check('it is taken on its own', res, res.ok === true &&
    res.why === 'Heavy on grief in the back half.');
  check('  and lands on the published entry', entry(s, 'r1'),
    (entry(s, 'r1') || {}).why === 'Heavy on grief in the back half.');
  check('  in the private store beside the tags', stored(s).whys,
    stored(s).whys.r1 === 'Heavy on grief in the back half.');
  check('  without inventing a tag', entry(s, 'r1'),
    (entry(s, 'r1') || {}).pair === undefined);

  /* the two are set separately and must not tread on each other */
  tag(s, 'r1', 'split');
  check('tagging afterwards keeps the words',
    [(entry(s, 'r1') || {}).pair, (entry(s, 'r1') || {}).why],
    (entry(s, 'r1') || {}).pair === 'split' &&
    (entry(s, 'r1') || {}).why === 'Heavy on grief in the back half.');
  why('r1', 'Two sittings suits it better.');
  check('  and rewriting them keeps the tag',
    [(entry(s, 'r1') || {}).pair, (entry(s, 'r1') || {}).why],
    (entry(s, 'r1') || {}).pair === 'split' &&
    (entry(s, 'r1') || {}).why === 'Two sittings suits it better.');
  tag(s, 'r1', '');
  check('clearing the tag does NOT throw the words away', entry(s, 'r1'),
    (entry(s, 'r1') || {}).pair === undefined &&
    (entry(s, 'r1') || {}).why === 'Two sittings suits it better.');
  check('  and an empty string clears them deliberately', why('r1', ''),
    why('r1', '').ok === true && (entry(s, 'r1') || {}).why === undefined);
  check('  which also takes it out of the store', stored(s).whys,
    stored(s).whys.r1 === undefined);
}

console.log('\n=== what the explanation refuses ===');
{
  const s = boot([round()]);
  const why = (recId, text, who) => s.call('nom-tag',
    { token: who || 'org-token', roundId: 'nom-1', recId: recId, why: text });
  check('a member cannot write one', why('r1', 'hello', 'mem-token'),
    why('r1', 'hello', 'mem-token').error === 'organiser only');
  const long = new Array(520).join('x');
  const big = why('r1', long);
  check('over 500 characters is refused', [big.error, big.detail],
    big.ok === false && /too long/.test(big.error));
  check('  and nothing was stored', stored(s).whys,
    Object.keys(stored(s).whys || {}).length === 0);
  const edge = why('r1', new Array(501).join('y'));
  check('exactly 500 is taken', [edge.ok, (entry(s, 'r1') || {}).why.length],
    edge.ok === true && (entry(s, 'r1') || {}).why.length === 500);
  check('a book that is not standing is refused', why('r2', 'hello'),
    /not standing/.test(why('r2', 'hello').error || ''));
  check('sending neither field is refused',
    s.call('nom-tag', { token: 'org-token', roundId: 'nom-1', recId: 'r1' }).error,
    s.call('nom-tag', { token: 'org-token', roundId: 'nom-1', recId: 'r1' })
      .error === 'nothing to set');
  check('the refusals left the lock alone', s.locksHeld(), s.locksHeld() === 0);
}

console.log('\n=== line breaks and odd text ===');
{
  const s = boot([round()]);
  const why = (text) => s.call('nom-tag',
    { token: 'org-token', roundId: 'nom-1', recId: 'r1', why: text });
  why('One line.\r\nAnd another.\r\n\r\nA third.');
  check('carriage returns are normalised away', JSON.stringify((entry(s, 'r1') || {}).why),
    (entry(s, 'r1') || {}).why === 'One line.\nAnd another.\n\nA third.');
  why('   \n  ');
  check('a box of whitespace counts as empty', entry(s, 'r1'),
    (entry(s, 'r1') || {}).why === undefined);
  /* stored verbatim: escaping is the page's job, at the point of display */
  why('<script>alert(1)</script> & "quotes"');
  check('markup is stored as written, not mangled', (entry(s, 'r1') || {}).why,
    (entry(s, 'r1') || {}).why === '<script>alert(1)</script> & "quotes"');
}

console.log('\n=== it survives a republish, like the tag ===');
{
  const s = boot([round()]);
  s.call('nom-tag', { token: 'org-token', roundId: 'nom-1', recId: 'r1',
    pair: 'split', why: 'Split for the grief.' });
  check('both can be sent in one call',
    [(entry(s, 'r1') || {}).pair, (entry(s, 'r1') || {}).why],
    (entry(s, 'r1') || {}).pair === 'split' &&
    (entry(s, 'r1') || {}).why === 'Split for the grief.');
  const cast = s.call('nom-cast', { token: 'mem-token', roundId: 'nom-1', recId: 'r2' });
  check('somebody nominates, rebuilding the list', cast, cast.ok === true);
  check('  the words are still there', entry(s, 'r1'),
    (entry(s, 'r1') || {}).why === 'Split for the grief.');
  check('  and the new arrival has none', entry(s, 'r2'),
    !!entry(s, 'r2') && entry(s, 'r2').why === undefined);
  /* withdrawn and back again, the way the tag behaves */
  s.call('nom-tag', { token: 'org-token', roundId: 'nom-1', recId: 'r3', why: 'Organiser pick.' });
  s.call('nom-del', { token: 'org-token', roundId: 'nom-1', recId: 'r3' });
  s.call('nom-add', { token: 'org-token', roundId: 'nom-1', recId: 'r3' });
  check('a book put forward again brings its words back', entry(s, 'r3'),
    (entry(s, 'r3') || {}).why === 'Organiser pick.');
}

console.log('\n=== the version pair ===');
{
  const s = boot([round()]);
  const ping = s.call('ping', {});
  check('the script says which copy it is', ping.version, ping.version === '2026-12-01b');
}

console.log(bad ? ('\n' + bad + ' FAILED') : '\nall good');
process.exit(bad ? 1 : 0);
