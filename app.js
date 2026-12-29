/* Ace's Spelling Quest — UI */
(function () {
  'use strict';
  var C = window.SpellCore;
  var KEY = 'aceSpelling.v1';
  var $ = function (id) { return document.getElementById(id); };
  var parsed = null, state = load(), session = null, lastMode = 'today', lastDate = null;
  var usedHint = false, answered = false, timerId = null, timeLeft = 0;

  function load() {
    try { var s = JSON.parse(localStorage.getItem(KEY)); if (s && s.version === 1) return Object.assign(C.emptyState(), s); } catch (e) {}
    return C.emptyState();
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  function today() { return C.localDate(); }

  /* ---------- speech ---------- */
  var synth = window.speechSynthesis, voice = null;
  function pickVoice() {
    if (!synth) return;
    var vs = synth.getVoices() || [];
    var find = function (lang) { return vs.filter(function (v) { return v.lang && v.lang.replace('_', '-').toLowerCase() === lang; }); };
    var ca = find('en-ca'), us = find('en-us');
    var best = function (list) { return list.filter(function (v) { return /natural|google|samantha|enhanced|premium/i.test(v.name); })[0] || list[0]; };
    voice = best(ca) || best(us) || vs.filter(function (v) { return /^en/i.test(v.lang); })[0] || null;
  }
  if (synth) { pickVoice(); if ('onvoiceschanged' in synth) synth.onvoiceschanged = pickVoice; }
  function say(parts, rate) {
    if (!synth) return;
    synth.cancel();
    [].concat(parts).forEach(function (text) {
      var u = new SpeechSynthesisUtterance(text);
      if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'en-CA';
      u.rate = rate || 0.85; u.pitch = 1.05;
      synth.speak(u);
    });
  }
  function spokenSentence(e) { return C.blankSentence(e.sentence, e.word).replace(/_____/g, 'blank'); }
  function sayWord(slow) { var e = session.current().entry; say(slow ? [e.word, e.syllables.replace(/-/g, ', ')] : ['Spell: ' + e.word + '.'], slow ? 0.55 : 0.85); }
  function saySentence() { var e = session.current().entry; say([spokenSentence(e), 'Spell: ' + e.word + '.']); }

  /* ---------- sounds + confetti ---------- */
  var actx = null;
  function tone(freqs) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      freqs.forEach(function (f, i) {
        var o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * 0.12;
        o.frequency.value = f; o.type = 'triangle'; g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
        o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.26);
      });
    } catch (e) {}
  }
  function confetti(n) {
    var box = $('confetti'), bits = ['⭐', '🎉', '✨', '🌟', '🎈', '💜'];
    for (var i = 0; i < (n || 18); i++) {
      var s = document.createElement('span'); s.className = 'bit';
      s.textContent = bits[i % bits.length];
      s.style.left = Math.random() * 100 + 'vw'; s.style.animationDelay = Math.random() * 0.4 + 's';
      box.appendChild(s); setTimeout(function (el) { el.remove(); }.bind(null, s), 2200);
    }
  }
  var CHEERS = ['Awesome!', 'Nailed it!', 'Super speller!', 'You got it!', 'Brilliant!', 'Way to go, Ace!', 'Fantastic!', 'Spot on!'];
  var ENCOURAGE = ['Almost! Look at the pink letters.', 'Good try! Here\u2019s how it\u2019s spelled.', 'So close! This word will come back soon.', 'Nice effort! Tricky one.'];
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---------- views ---------- */
  function show(view) {
    document.querySelectorAll('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + view); });
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.view === view || (view !== 'progress' && t.dataset.view === 'home')); });
    if (view === 'progress') renderProgress();
    if (view === 'home') renderHome();
    window.scrollTo(0, 0);
  }

  function renderHome() {
    if (!parsed) return;
    var lvl = C.level(state), list = C.currentList(parsed, today());
    var msg = {
      struggling: '🌱 Warm-up mode: hints are on and sets are shorter. You\u2019ve got this!',
      steady: '🙂 Hints are ready if you need them. Keep going!',
      strong: '🔥 You\u2019re on fire! Harder words are mixed in, and Challenge has a timer with no hints.'
    }[lvl];
    $('level-badge').textContent = msg;
    $('today-desc').textContent = list ? list.words.length + ' words \u2022 ' + niceDate(list.date) : 'No words yet';
    $('challenge-desc').textContent = lvl === 'strong' ? 'Hardest words, beat the clock — no hints!' : 'The hardest words — bonus points!';
    var streak = C.dayStreak(state, today());
    $('home-sub').textContent = streak > 1 ? 'You\u2019re on a ' + streak + '-day streak! 🔥' : 'Ready to spell some words?';
    var earlier = parsed.lists.filter(function (l) { return !list || l.date !== list.date; });
    renderLSCHome(list);
    $('pick-day-wrap').hidden = !earlier.length;
    $('pick-day').innerHTML = earlier.slice().reverse().map(function (l) { return '<option value="' + l.date + '">' + niceDate(l.date) + '</option>'; }).join('');
  }
  function niceDate(d) {
    var p = d.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
  }

  /* ---------- quiz ---------- */
  function start(mode, date) {
    if (mode === 'lsc') return startLSC(date || null);
    lastMode = mode; lastDate = date || null;
    var set = C.buildSet(mode, parsed, state, today(), { date: date });
    if (!set.items.length) { alert('No words to practise yet!'); return; }
    session = new C.Session(set);
    $('quiz-points').textContent = '0';
    $('quiz-note').hidden = !set.note; $('quiz-note').textContent = set.note;
    show('quiz');
    renderQuestion(true);
  }

  function renderQuestion(speak) {
    var item = session.current(), e = item.entry;
    usedHint = false; answered = false;
    $('quiz-bar').style.width = (session.pos / session.queue.length * 100) + '%';
    var tag = $('quiz-tag');
    tag.className = 'tag' + (item.retry ? ' retry' : e.bonus ? ' bonus' : '');
    tag.textContent = item.retry ? '🔁 Try this one again' : e.bonus ? '💪 Bonus review word' :
      'Word ' + (session.results.filter(function (r) { return !r.retry; }).length + 1) + ' of ' + session.queue.filter(function (q) { return !q.retry; }).length;
    $('quiz-def').textContent = e.definition;
    $('quiz-sentence').textContent = C.blankSentence(e.sentence, e.word);
    $('hint-out').textContent = ''; delete $('hint-out').dataset.parts;
    $('feedback').hidden = true; $('btn-next').hidden = true;
    $('answer').value = ''; $('answer').disabled = false; $('btn-check').disabled = false;
    $('quiz-card').classList.remove('shake');
    renderHints(e, item.retry);
    startTimer(e);
    if (speak) sayWord(false);
    setTimeout(function () { $('answer').focus(); }, 50);
  }

  function renderHints(e, retry) {
    var s = session.settings, box = $('hints');
    var labels = { first: '🔤 First letter', count: '🔢 How many letters', syllables: '👏 Syllables' };
    box.innerHTML = '';
    s.hints.forEach(function (h) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'hint-btn' + ((s.offerHints || retry) ? ' glow' : '');
      b.textContent = labels[h]; b.dataset.hint = h;
      b.onclick = function () { useHint(h, e); b.disabled = true; b.classList.remove('glow'); };
      box.appendChild(b);
    });
    if (s.offerHints && s.hints.length) $('hint-out').textContent = 'Need help? Tap a hint button! 💡';
  }
  function useHint(h, e) {
    usedHint = true;
    var out = $('hint-out'), cur = out.dataset.parts ? JSON.parse(out.dataset.parts) : {};
    if (out.textContent.indexOf('Need help') === 0) cur = {};
    if (h === 'first') cur.first = 'Starts with "' + e.key[0].toUpperCase() + '"';
    if (h === 'count') cur.count = e.key.length + ' letters: ' + e.key.split('').map(function () { return '_'; }).join(' ');
    if (h === 'syllables') { var n = C.syllableCount(e); cur.syl = n + ' syllable' + (n > 1 ? 's' : '') + ': ' + e.syllables.split('-').map(function (p) { return p.replace(/./g, '•'); }).join(' - '); say(e.syllables.split('-').map(function (p) { return p; }).join('... '), 0.6); }
    out.dataset.parts = JSON.stringify(cur);
    out.textContent = [cur.first, cur.count, cur.syl].filter(Boolean).join('  \u2022  ');
    $('answer').focus();
  }

  function startTimer(e) {
    clearInterval(timerId);
    var wrap = $('timer-wrap');
    if (!session.settings.timer) { wrap.hidden = true; return; }
    wrap.hidden = false;
    var total = C.timerSeconds(e); timeLeft = total;
    var tick = function () {
      $('timer-bar').style.width = (timeLeft / total * 100) + '%';
      $('timer-text').textContent = '⏱ ' + timeLeft + 's';
      if (timeLeft <= 0) { clearInterval(timerId); if (!answered) submit(true); }
      timeLeft--;
    };
    tick(); timerId = setInterval(tick, 1000);
  }

  function submit(timedOut) {
    if (answered) return;
    var text = $('answer').value;
    if (!timedOut && !C.normalize(text)) { $('answer').focus(); return; }
    answered = true; clearInterval(timerId);
    var item = session.current(), e = item.entry;
    var bonusTime = session.settings.timer && !timedOut ? Math.max(0, timeLeft) : 0;
    var r = session.answer(text, usedHint, timedOut);
    if (r.correct && bonusTime > 3 && !item.retry) { session.points += 5; r.points += 5; }
    C.recordAnswer(state, e.key, r.correct, today(), !item.retry);
    state.points += r.points; save();
    $('quiz-points').textContent = session.points;
    $('answer').disabled = true; $('btn-check').disabled = true;
    document.querySelectorAll('.hint-btn').forEach(function (b) { b.disabled = true; b.classList.remove('glow'); });
    var fb = $('feedback'); fb.hidden = false;
    if (r.correct) {
      fb.className = 'feedback good';
      fb.innerHTML = '<span class="big">🎉 ' + pick(CHEERS) + '</span><div class="spell"><span class="ok">' + esc(e.word) + '</span></div>+' + r.points + ' points' + (bonusTime > 3 && !item.retry ? ' (speed bonus!)' : '');
      tone([660, 880, 1175]); confetti();
    } else {
      fb.className = 'feedback bad';
      var letters = r.diff.letters.map(function (l) { return '<span class="' + (l.ok ? 'ok' : 'bad') + '">' + esc(l.ch) + '</span>'; }).join('');
      var why = timedOut ? '⏰ Time\u2019s up!' : r.american ? '🇨🇦 So close! That\u2019s the American spelling. In Canada we write it like this:' : pick(ENCOURAGE);
      fb.innerHTML = '<span class="big">' + why + '</span><div class="spell">' + letters + '</div>' +
        (text.trim() ? '<div class="yours">You typed: ' + esc(text.trim()) + '</div>' : '') +
        (session.requeued[e.key] && session.queue.slice(session.pos + 1).some(function (q) { return q.entry.key === e.key; }) ? '<div class="yours">This word will come back in a little while. 🔁</div>' : '');
      tone([330, 262]); $('quiz-card').classList.add('shake');
      say([e.word + '. ' + e.key.split('').join(', ') + '.'], 0.75);
    }
    $('btn-next').hidden = false; $('btn-next').textContent = session.pos + 1 >= session.queue.length ? 'See results 🏁' : 'Next ➜';
    setTimeout(function () { $('btn-next').focus(); }, 30);
  }

  function next() {
    session.next();
    if (session.done()) return finish();
    renderQuestion(true);
  }

  function finish() {
    clearInterval(timerId);
    if (synth) synth.cancel();
    finishWith(session);
  }
  function finishWith(session) {
    var stars = session.starsEarned();
    state.stars += stars; state.sessions++; state.best = Math.max(state.best, session.points); save();
    $('quiz-bar').style.width = '100%';
    $('res-stars').textContent = '⭐'.repeat(stars) + '☆'.repeat(3 - stars);
    $('res-title').textContent = stars === 3 ? 'Amazing, Ace! 🏆' : stars === 2 ? 'Great job, Ace! 🎉' : 'Good practice, Ace! 💪';
    $('res-summary').textContent = 'You spelled ' + session.firstTryCorrect + ' of ' + session.firstTryTotal + ' on the first try and earned ' + session.points + ' points.';
    var missed = {};
    session.results.forEach(function (r) { if (!r.correct) missed[r.key] = parsed.byWord[r.key] ? parsed.byWord[r.key].word : r.key; });
    var keys = Object.keys(missed);
    $('res-missed').innerHTML = keys.length ? '<p>Words to practise again:</p><ul>' + keys.map(function (k) { return '<li>' + esc(missed[k]) + '</li>'; }).join('') + '</ul>' : '<p>No mistakes — perfect! 🌟</p>';
    if (stars >= 2) confetti(30);
    show('results');
  }

  /* ---------- progress ---------- */
  function renderProgress() {
    if (!parsed) return;
    var t = today(), mastered = 0;
    parsed.all.forEach(function (e) { if (C.isMastered(state.words[e.key])) mastered++; });
    $('p-points').textContent = state.points;
    $('p-stars').textContent = state.stars;
    $('p-streak').textContent = C.dayStreak(state, t);
    $('p-mastered').textContent = mastered + ' / ' + parsed.all.length;
    var acc = C.accuracy(state);
    $('p-accuracy').textContent = acc === null ? 'Play a round to start earning stars!' : 'Recent accuracy: ' + Math.round(acc * 100) + '% ' + (acc >= 0.85 ? '🔥' : acc >= 0.6 ? '👍' : '🌱');
    var tricky = C.trickyWords(state, parsed);
    $('p-tricky').innerHTML = tricky.length ? tricky.slice(0, 15).map(function (x) {
      return '<li><span class="w">' + esc(x.entry.word) + '</span><span>' + x.stat.correct + ' / ' + x.stat.attempts + ' right</span></li>';
    }).join('') : '<li>No tricky words yet. Nice! 😎</li>';
    $('p-words').innerHTML = parsed.all.slice().sort(function (a, b) { return a.key < b.key ? -1 : 1; }).map(function (e) {
      var s = state.words[e.key], cls = C.isMastered(s) ? ' m' : s && s.misses && !s.streak ? ' t' : '';
      return '<span class="chip' + cls + '" title="' + (s ? s.correct + '/' + s.attempts + ' right' : 'not tried yet') + '">' + (cls === ' m' ? '🏅 ' : '') + esc(e.word) + '</span>';
    }).join('');
  }

  /* ---------- Look, Say, Cover, Write, Check ---------- */
  var LSC_KEY = 'aceSpelling.lscwc.v1';
  var lsc = null, lscDate = null;
  try {
    var savedLSC = JSON.parse(localStorage.getItem(LSC_KEY));
    if (savedLSC && savedLSC.version === 1) {
      lsc = C.LSCSession.restore(savedLSC.session);
      lscDate = typeof savedLSC.date === 'string' ? savedLSC.date : null;
    }
  } catch (e) {}

  function saveLSC() {
    try {
      if (lsc && !lsc.done()) localStorage.setItem(LSC_KEY, JSON.stringify({ version: 1, date: lscDate, session: lsc }));
      else localStorage.removeItem(LSC_KEY);
    } catch (e) {}
  }
  function clearLSC() {
    lsc = null; lscDate = null; saveLSC();
    $('lsc-content').innerHTML = '';
  }
  function renderLSCHome(list) {
    var sel = $('lsc-day'), prev = sel.value, t = today();
    var earlier = parsed.lists.filter(function (l) { return l.date <= t && list && l.date !== list.date; });
    sel.innerHTML = '<option value="">Today\u2019s Words' + (list ? ' \u2014 ' + esc(niceDate(list.date)) : '') + '</option>' +
      earlier.slice().reverse().map(function (l) { return '<option value="' + esc(l.date) + '">Earlier list \u2014 ' + esc(niceDate(l.date)) + '</option>'; }).join('');
    if (prev && earlier.some(function (l) { return l.date === prev; })) sel.value = prev;
    var resumable = !!(lsc && !lsc.done());
    $('btn-lsc-resume').hidden = !resumable;
    if (resumable) $('btn-lsc-resume').textContent = 'Continue saved practice (word ' + (lsc.pos + 1) + ' of ' + lsc.items.length + ')';
  }

  function startLSC(date) {
    if (!parsed) return;
    var set = C.buildLSCSet(parsed, today(), date);
    if (!set.items.length) { alert('No words to practise yet!'); return; }
    if (lsc && !lsc.done() && (lsc.results.length || lsc.pos || lsc.step !== 'look' || lsc.draft)) {
      if (!confirm('Start a new Look, Say, Cover, Write, Check round? Your unfinished practice in this mode will be replaced, but your points will stay.')) return;
    }
    clearInterval(timerId);
    if (synth) synth.cancel();
    lastMode = 'lsc'; lastDate = date || null;
    lsc = new C.LSCSession(set); lscDate = date || null;
    saveLSC(); show('lsc'); renderLSC(true);
  }

  function lscComparison(e, attempt) {
    var cols = C.compareSpelling(e.word, attempt);
    function letter(ch, status, side) {
      if (!ch) return side === 'typed' ? '<span class="lsc-letter gap" title="Missing letter" aria-hidden="true">\u2013</span>' : '<span class="lsc-letter gap" title="Extra letter" aria-hidden="true">\u2013</span>';
      var bad = status !== 'match';
      return '<span class="lsc-letter ' + (bad ? 'wrong' : 'right') + '">' + esc(ch === ' ' ? '\u00a0' : ch) + '</span>';
    }
    // Pairs stay aligned and wrap together on small screens.
    var pairs = cols.map(function (c) {
      var note = c.status === 'missing' ? 'missing' : c.status === 'extra' ? 'extra' : c.status === 'different' ? 'different' : '';
      return '<span class="lsc-pair">' + letter(c.typed, c.status, 'typed') + letter(c.correct, c.status, 'correct') +
        (note ? '<span class="sr-only"> (' + note + ')</span>' : '') + '</span>';
    }).join('');
    return '<div class="lsc-compare"><p><b>You typed:</b> ' + esc(attempt) + '</p><p><b>Correct spelling:</b> ' + esc(e.word) + '</p>' +
      '<p class="lsc-legend">Top row: your spelling. Bottom row: correct spelling. Marked letters are different, missing or extra.</p>' +
      '<div class="lsc-pairs" role="img" aria-label="' + esc('You typed ' + attempt + '. Correct spelling: ' + e.word.split('').join(' ') + '.') + '">' + pairs + '</div></div>';
  }

  function lscDetails(e, hidden) {
    var def = e.definition;
    if (hidden && def.toLowerCase().indexOf(e.key) >= 0) def = C.hiddenLSCText(def, e.word);
    var sentence = hidden ? C.hiddenLSCText(e.sentence, e.word) : e.sentence;
    return '<p class="definition"><b>Meaning:</b> ' + esc(def) + '</p>' +
      (sentence ? '<p class="sentence">' + esc(sentence) + '</p>' : '');
  }
  function lscStudy(e) {
    return '<div class="lsc-study"><div class="lsc-word">' + esc(e.word) + '</div>' +
      (e.syllables ? '<div class="lsc-syllables">' + esc(e.syllables.split('-').join(' \u2022 ')) + '</div>' : '') + '</div>' +
      lscDetails(e, false);
  }
  function lscSpeech() {
    return '<div class="speak-row">' +
      '<button type="button" class="speak big" id="lsc-hear">🔊 Hear word</button>' +
      '<button type="button" class="speak" id="lsc-slow">🐢 Slow</button>' +
      '<button type="button" class="speak" id="lsc-sentence">💬 Sentence</button></div>' +
      (!synth ? '<p class="speech-warn">🔇 This browser can\u2019t read words aloud. Say the word yourself, or ask a grown-up to read it.</p>' : '');
  }

  function renderLSC(focus) {
    if (!lsc || lsc.done()) return;
    var e = lsc.current(), step = lsc.step, names = ['Look', 'Say', 'Cover', 'Write', 'Check'];
    var current = { look: 0, say: 1, write: 3, check: 4 }[step];
    var doneWords = lsc.pos + (step === 'check' ? 1 : 0);
    var pct = doneWords / lsc.items.length * 100;
    $('lsc-bar').style.width = pct + '%';
    $('lsc-progress').setAttribute('aria-valuenow', String(Math.round(pct)));
    $('lsc-points').textContent = lsc.points;
    $('lsc-tag').className = 'tag' + (lsc.attempts && step !== 'check' ? ' retry' : '');
    $('lsc-tag').textContent = 'Word ' + (lsc.pos + 1) + ' of ' + lsc.items.length + ' \u2022 ' + niceDate(lsc.listDate) +
      (lsc.attempts && step !== 'check' ? ' \u2022 Try again' : '');
    $('lsc-steps').innerHTML = names.map(function (name, i) {
      return '<li class="' + (i < current ? 'done' : i === current ? 'current' : '') + '"' + (i === current ? ' aria-current="step"' : '') + '>' +
        '<span class="lsc-num" aria-hidden="true">' + (i < current ? '✓' : i + 1) + '</span><span>' + name + '</span></li>';
    }).join('');

    var html = '', title = '';
    $('lsc-card').classList.remove('shake');
    if (step === 'look') {
      title = '👀 Look at the word';
      html = lscStudy(e) + '<p class="lsc-tip">Study how the word looks and remember the order of its letters.</p>' +
        '<button type="button" class="go next" id="lsc-to-say">I looked at it. Now say it ➜</button>';
    } else if (step === 'say') {
      title = '🗣️ Say the word';
      html = lscStudy(e) + lscSpeech() + '<p class="lsc-tip">Listen, then say the word aloud. Try spelling it aloud too!</p>' +
        '<button type="button" class="go next" id="lsc-cover">🙈 Cover &amp; Write</button>';
    } else if (step === 'write') {
      title = '✏️ Write the word from memory';
      html = '<div class="lsc-study lsc-covered">🙈 The word is covered</div>' + lscDetails(e, true) +
        '<form id="lsc-form" autocomplete="off"><label for="lsc-answer">Your spelling</label>' +
        '<div class="lsc-input-row"><input id="lsc-answer" type="text" inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" maxlength="100" placeholder="Type the word here">' +
        '<button type="submit" class="go" id="lsc-check">Check ✔</button></div><p class="lsc-error" id="lsc-error" role="status"></p></form>';
    } else if (step === 'check') {
      var r = lsc.last, last = lsc.pos + 1 >= lsc.items.length;
      title = r.correct ? '🎉 ' + pick(CHEERS) : 'Check your spelling';
      if (r.correct) {
        html = '<div class="feedback good" role="status"><div class="lsc-word lsc-good">' + esc(e.word) + '</div>' +
          '<p>You spelled it correctly! +' + r.points + ' points</p></div>';
      } else {
        html = '<div class="feedback bad" role="status"><p><b>' +
          (r.american ? '🇨🇦 So close! That\u2019s the American spelling. In Canada we write it like this:' : 'Good try! Compare the letters and try again, or go on to the next word.') +
          '</b></p>' + lscComparison(e, r.attempt) + '</div>';
      }
      html += '<div class="lsc-actions">' +
        (!r.correct ? '<button type="button" class="go" id="lsc-retry">🔁 Try again (Look &amp; Cover)</button>' : '') +
        '<button type="button" class="go next" id="lsc-next">' + (last ? 'See results 🏁' : 'Next ➜') + '</button></div>';
    }
    $('lsc-content').innerHTML = '<h2 id="lsc-heading" tabindex="-1">' + esc(title) + '</h2>' + html;

    function on(id, event, fn) { var el = $(id); if (el) el[event] = fn; }
    on('lsc-to-say', 'onclick', function () { if (lsc.step === 'look' && lsc.advance()) { saveLSC(); renderLSC(true); } });
    on('lsc-hear', 'onclick', function () { if (synth) say([e.word], 0.85); });
    on('lsc-slow', 'onclick', function () { if (synth) say([e.word, e.syllables.replace(/-/g, ', ')], 0.55); });
    on('lsc-sentence', 'onclick', function () { if (synth) say([e.sentence || e.word], 0.85); });
    on('lsc-cover', 'onclick', function () {
      if (lsc.step !== 'say') return;
      if (synth) synth.cancel();
      lsc.advance(); saveLSC(); renderLSC(true);
    });
    on('lsc-answer', 'oninput', function () {
      if (!lsc || lsc.step !== 'write') return;
      lsc.draft = $('lsc-answer').value; $('lsc-error').textContent = ''; saveLSC();
    });
    if ($('lsc-answer')) $('lsc-answer').value = lsc.draft;
    on('lsc-form', 'onsubmit', function (ev) {
      ev.preventDefault();
      if (!lsc || lsc.step !== 'write') return;
      var text = $('lsc-answer').value;
      if (!C.normalize(text)) {
        $('lsc-error').textContent = 'Type the word first, then press Check.';
        $('lsc-answer').focus(); return;
      }
      var result = lsc.check(text, state, today());
      if (!result) return;
      save(); saveLSC(); renderLSC(true);
      if (result.correct) { tone([660, 880, 1175]); confetti(); }
      else { tone([330, 262]); $('lsc-card').classList.add('shake'); }
    });
    on('lsc-retry', 'onclick', function () {
      if (!lsc || !lsc.retry()) return;
      if (synth) synth.cancel();
      saveLSC(); renderLSC(true);
    });
    on('lsc-next', 'onclick', function () {
      if (!lsc || !lsc.next()) return;
      if (synth) synth.cancel();
      if (lsc.done()) return finishLSC();
      saveLSC(); renderLSC(true);
    });
    if (focus) {
      var target = step === 'write' ? $('lsc-answer') : step === 'check' ? $('lsc-next') : $('lsc-heading');
      if (step === 'check' && !lsc.last.correct) target = $('lsc-heading');
      if (target) target.focus({ preventScroll: true });
    }
  }

  function finishLSC() {
    if (!lsc) return;
    var finished = lsc;
    clearInterval(timerId);
    if (synth) synth.cancel();
    clearLSC();
    lastMode = 'lsc';
    lastDate = finished.listDate && C.currentList(parsed, today()) && finished.listDate !== C.currentList(parsed, today()).date ? finished.listDate : null;
    finishWith(finished);
  }

  $('btn-lsc-resume').onclick = function () {
    if (!lsc || lsc.done()) return;
    clearInterval(timerId);
    lastMode = 'lsc'; lastDate = lscDate;
    show('lsc'); renderLSC(true);
  };
  $('btn-lsc-pause').onclick = function () {
    saveLSC(); if (synth) synth.cancel(); show('home');
  };
  $('btn-lsc-stop').onclick = function () {
    if (!lsc) { show('home'); return; }
    if (lsc.results.length) finishLSC();
    else {
      clearLSC(); if (synth) synth.cancel(); show('home');
    }
  };

  /* ---------- wiring ---------- */
  document.querySelectorAll('.tab').forEach(function (t) { t.onclick = function () { if ($('view-lsc').classList.contains('active')) { saveLSC(); if (synth) synth.cancel(); show(t.dataset.view); return; } if (session && !session.done() && $('view-quiz').classList.contains('active') && !confirm('Stop this round?')) return; clearInterval(timerId); show(t.dataset.view); }; });
  document.querySelectorAll('.mode-card').forEach(function (b) { b.onclick = function () { if (b.dataset.mode === 'lsc') start('lsc', $('lsc-day').value || null); else start(b.dataset.mode); }; });
  $('btn-pick-day').onclick = function () { start('today', $('pick-day').value); };
  $('btn-say-word').onclick = function () { sayWord(false); $('answer').focus(); };
  $('btn-say-slow').onclick = function () { sayWord(true); $('answer').focus(); };
  $('btn-say-sentence').onclick = function () { saySentence(); $('answer').focus(); };
  $('answer-form').onsubmit = function (ev) { ev.preventDefault(); submit(false); };
  $('btn-next').onclick = next;
  $('btn-quit').onclick = function () { clearInterval(timerId); if (synth) synth.cancel(); if (session.results.length) finish(); else show('home'); };
  $('btn-again').onclick = function () { start(lastMode, lastDate); };
  $('btn-home').onclick = function () { show('home'); };
  $('btn-reset').onclick = function () { if (confirm('Erase all progress on this device? This can\u2019t be undone.')) { state = C.emptyState(); clearLSC(); save(); renderProgress(); } };
  if (!synth) $('speech-warn').hidden = false;

  fetch('words.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (data) { parsed = C.parseWords(data); renderHome(); window.__aceReady = true; })
    .catch(function (err) { $('home-sub').textContent = 'Oops, couldn\u2019t load the words (' + err.message + '). Try refreshing!'; window.__aceError = String(err); });

  window.AceApp = { get state() { return state; }, get session() { return session; }, get lsc() { return lsc; }, start: start };
})();
