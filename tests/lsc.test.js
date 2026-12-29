// Run: node tests/lsc.test.js
const assert = require('assert');
const C = require('../core.js');
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok -', name); }
const today = '2026-09-28';
const LS = C.parseWords({ lists: [
  { date: '2026-09-27', words: [{ word: 'favourite', syllables: 'fa-vour-ite', definition: 'the one you like best', sentence: 'My favourite food is pizza.' }] },
  { date: '2026-09-28', words: [
    { word: 'separate', syllables: 'sep-a-rate', definition: 'to keep apart', sentence: 'Please separate the recycling.' },
    { word: 'cat', definition: 'a pet', sentence: 'The cat sleeps.' },
    { word: 'wait', definition: 'to stay until something happens', sentence: 'Please wait here.' }
  ] },
  { date: '2099-01-01', words: [{ word: 'future', definition: 'later', sentence: 'The future is bright.' }] }
] });
function toWriting(s) { assert(s.advance()); assert.equal(s.step, 'say'); assert(s.advance()); assert.equal(s.step, 'write'); }

t('look-say-cover: defaults to current list and supports earlier days', () => {
  const s = C.buildLSCSet(LS, today);
  assert.equal(s.listDate, today);
  assert.deepEqual(s.items.map(e => e.word), ['separate', 'cat', 'wait']);
  assert.deepEqual(C.buildLSCSet(LS, today, '2026-09-27').items.map(e => e.word), ['favourite']);
  assert.equal(C.buildLSCSet(LS, today, '2099-01-01').items.length, 0);
  assert.equal(C.buildLSCSet(LS, today, '2020-01-01').items.length, 0);
  assert.equal(C.buildLSCSet(C.parseWords({ lists: [] }), today).items.length, 0);
  assert.equal(C.buildLSCSet(LS, '2026-09-27').listDate, '2026-09-27');
});
t('look-say-cover: enforces steps and ignores empty or duplicate answers', () => {
  const s = new C.LSCSession(C.buildLSCSet(LS, today)), st = C.emptyState();
  assert.equal(s.check('separate', st, today), null);
  assert.equal(s.next(), false); assert.equal(s.retry(), false);
  toWriting(s);
  assert.equal(s.advance(), false);
  assert.equal(s.check('   ', st, today), null);
  assert.equal(st.points, 0); assert.deepEqual(st.words, {});
  const r = s.check('  SEPARATE ', st, today);
  assert.equal(r.correct, true); assert.equal(r.points, 10);
  assert.equal(s.check('separate', st, today), null);
  assert.equal(s.retry(), false);
  assert.equal(st.points, 10); assert.equal(st.words.separate.attempts, 1);
  assert.deepEqual(st.days, [today]);
  s.next(); toWriting(s); s.check('cat', st, today); s.next();
  toWriting(s); s.check('wait', st, today); s.next();
  assert(s.done()); assert.equal(s.points, 30); assert.equal(s.starsEarned(), 3);
});
t('look-say-cover: mistakes become tricky words and retries earn retry points', () => {
  const s = new C.LSCSession(C.buildLSCSet(LS, today, '2026-09-27')), st = C.emptyState();
  toWriting(s);
  const r = s.check('favorite', st, today);
  assert.equal(r.correct, false); assert.equal(r.american, true); assert.equal(r.points, 0);
  assert.equal(C.trickyWords(st, LS)[0].entry.key, 'favourite');
  assert.equal(st.words.favourite.misses, 1); assert.equal(st.words.favourite.due, today);
  assert(s.retry()); assert.equal(s.step, 'look'); assert.equal(s.draft, '');
  toWriting(s);
  const again = s.check('favourite', st, today);
  assert.equal(again.correct, true); assert.equal(again.retry, true); assert.equal(again.points, 3);
  assert.equal(st.points, 3); assert.equal(st.words.favourite.attempts, 2);
  assert.equal(st.words.favourite.streak, 0, 'retry does not grow spaced-repetition streak');
  assert.equal(s.firstTryCorrect, 0); assert.equal(s.firstTryTotal, 1);
  assert.equal(s.items.length, 1, 'no automatic requeue');

  const skip = new C.LSCSession(C.buildLSCSet(LS, today)), st2 = C.emptyState();
  toWriting(skip); skip.check('seperate', st2, today);
  assert(skip.next()); assert.equal(skip.current().word, 'cat');
  assert.equal(C.trickyWords(st2, LS)[0].entry.key, 'separate');
});
t('look-say-cover: aligned letter comparison and hidden clues', () => {
  const pairs = [['separate', 'seperate'], ['believe', 'believ'], ['cat', 'cats'], ['cat', 'category'], ['favourite', 'favourite']];
  pairs.forEach(([target, attempt]) => {
    const c = C.compareSpelling(target, attempt);
    assert.equal(c.map(x => x.correct).join(''), target);
    assert.equal(c.map(x => x.typed).join(''), attempt);
    assert.equal(c.every(x => x.status === 'match'), target === attempt);
  });
  assert(C.compareSpelling('believe', 'believ').some(x => x.status === 'missing'));
  assert(C.compareSpelling('cat', 'cats').some(x => x.status === 'extra'));
  assert.equal(C.hiddenLSCText('My favourite food.', 'favourite'), 'My _____ food.');
  assert.equal(C.hiddenLSCText('', 'cat'), '');
});
t('look-say-cover: restores saved practice and rejects invalid saved data', () => {
  const s = new C.LSCSession(C.buildLSCSet(LS, today)), st = C.emptyState();
  toWriting(s); s.draft = 'sep';
  const restored = C.LSCSession.restore(JSON.parse(JSON.stringify(s)));
  assert.equal(restored.step, 'write'); assert.equal(restored.draft, 'sep');
  restored.check('separate', st, today);
  const checked = C.LSCSession.restore(JSON.parse(JSON.stringify(restored)));
  assert.equal(checked.check('separate', st, today), null);
  assert.equal(st.points, 10);
  assert.equal(C.LSCSession.restore(null), null);
  assert.equal(C.LSCSession.restore({ mode: 'lsc', items: [] }), null);
  const bad = JSON.parse(JSON.stringify(s)); bad.pos = 99;
  assert.equal(C.LSCSession.restore(bad), null);
});
t('blanks the word in every daily spelling list', () => {
  const all = C.parseWords(JSON.parse(require('fs').readFileSync(__dirname + '/../words.json', 'utf8')));
  all.lists.forEach(l => l.words.forEach(e => {
    const b = C.hiddenLSCText(e.sentence, e.word);
    assert(b.includes('_____') && !b.toLowerCase().includes(e.key), l.date + ' ' + e.key);
  }));
});
console.log('all ' + n + ' tests passed');
