'use strict';
// Songster – gra przez internet na urządzeniu gracza i widza (tv.html?join=KOD). Ładowane po tv.js – te same zmienne globalne.
// • zegar: urządzenie porównuje swój czas z gospodarzem (tsync) – muzyka rusza u wszystkich o tej samej chwili (at),
// • wczytany fragment zgłaszamy gospodarzowi (loaded) – gra czeka, aż piosenka będzie gotowa u wszystkich,
// • reakcje emoji (przycisk 😀 w rogu) i dymki reakcji innych,
// • widz: dołącza bez gry, widzi planszę i odpowiedź, raz na piosenkę może wysłać podpowiedź,
// • zerwane połączenie – łączymy się ponownie (miejsce i punkty czekają), gospodarz zniknął – pasek „czekam”,
//   a gdy serwer wskaże to urządzenie (promote) – przejmujemy grę (index.html?takeover=KOD).
const REACTIONS_TV = ['👏', '🔥', '😂', '😮', '😱', '🎉', '❤️', '👎'];
const watchKey = 'songster.watch.' + (JOIN || '');
let watchAs = (() => { try { return localStorage.getItem(watchKey) || ''; } catch (e) { return ''; } })();
let watchInfo = null; // odpowiedź dla widza (tytuł, wykonawca, rok bieżącej piosenki)
let watchHintFor = ''; // piosenka, do której widz wysłał już podpowiedź
const isOnlineSnap = () => !!(last && last.online);

/* --- zegar gospodarza: najlepsza próbka (najkrótszy czas odpowiedzi) z ostatnich pomiarów --- */
const clock = { samples: [], offset: 0, timer: null };
const hostNow = () => Date.now() + clock.offset;
function clockSync() { send({ tsync: Date.now() }); }
function clockStart() {
  if (clock.timer) return;
  let n = 0;
  // kilka szybkich pomiarów na początek, potem co 15 s
  const burst = setInterval(() => { clockSync(); if (++n >= 5) clearInterval(burst); }, 700);
  clock.timer = setInterval(clockSync, 15000);
}
function clockSample(t0, host) {
  const now = Date.now();
  const rtt = now - t0;
  if (rtt < 0 || rtt > 10000) return;
  clock.samples.push({ rtt, offset: host + rtt / 2 - now, at: now });
  clock.samples = clock.samples.filter((x) => now - x.at < 120000).slice(-10);
  clock.offset = clock.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).offset;
}

/* --- wiadomości od gospodarza --- */
function tvOnlineMsg(m) {
  if (m.tsync != null && m.host != null) { clockSample(m.tsync, m.host); return true; }
  if (m.reactFx) { popReaction(m.reactFx.who, m.reactFx.e); return true; }
  if (m.watching) {
    watchAs = m.watching;
    try { localStorage.setItem(watchKey, watchAs); } catch (e) { /* bez zapisu */ }
    lastKey = '';
    if (last) render(last);
    return true;
  }
  if ('watchInfo' in m) { watchInfo = m.watchInfo; lastKey = ''; if (last) render(last); return true; }
  if (m.screen && m.online) clockStart();
  return false;
}
function tvHello() {
  return watchAs ? { hello: true, role: 'watch', name: watchAs } : { hello: true, role: 'player', name: me };
}

/* --- muzyka: start o wspólnej chwili (at), efekty „Krzywego zwierciadła”, zgłoszenie wczytanego fragmentu --- */
let syncTok = 0;
let clipT0 = 0; // początek fragmentu (do czasu reakcji w „Kto pierwszy?”)
let fxGraph = null;
function applyFx(fx) {
  const rate = fx && fx.rate ? fx.rate : 1;
  music.defaultPlaybackRate = rate;
  music.playbackRate = rate;
  music.preservesPitch = rate === 1;
  music.webkitPreservesPitch = rate === 1;
  const lp = fx && fx.lowpass ? fx.lowpass : 0;
  if (lp && !fxGraph) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaElementSource(music);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 22000;
      src.connect(filter).connect(ctx.destination);
      fxGraph = { ctx, filter };
    } catch (e) { fxGraph = null; }
  }
  if (fxGraph) {
    fxGraph.filter.frequency.value = lp || 22000;
    if (fxGraph.ctx.state === 'suspended') fxGraph.ctx.resume().catch(() => {});
  }
}
// odwrócony fragment („wspak”) – liczony z pobranego pliku na tym urządzeniu
const revCache = new Map();
async function reversedTrack(url) {
  if (revCache.has(url)) return revCache.get(url);
  const p = (async () => {
    const buf = await (await fetch(blobs.get(url) || url)).arrayBuffer();
    const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, 44100, 44100);
    const data = await ctx.decodeAudioData(buf);
    const ch = data.numberOfChannels;
    const len = data.length;
    const chans = [...Array(ch).keys()].map((c) => data.getChannelData(c).slice().reverse());
    const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
    const w = (o, t) => [...t].forEach((x, i) => out.setUint8(o + i, x.charCodeAt(0)));
    w(0, 'RIFF'); out.setUint32(4, 36 + len * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt '); out.setUint32(16, 16, true);
    out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, data.sampleRate, true);
    out.setUint32(28, data.sampleRate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
    w(36, 'data'); out.setUint32(40, len * ch * 2, true);
    let o = 44;
    for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) { out.setInt16(o, Math.max(-1, Math.min(1, chans[c][i])) * 0x7fff, true); o += 2; }
    const key = url + '#wspak';
    blobs.set(key, URL.createObjectURL(new Blob([out], { type: 'audio/wav' })));
    return key;
  })();
  revCache.set(url, p);
  p.catch(() => revCache.delete(url));
  return p;
}
// Mikser: druga piosenka (Web Audio) gra razem z pierwszą – od miejsca off, przesuniętego o to, co już zagrało
let mixCtx = null;
let mixSrc = null;
function stopMix() {
  if (!mixSrc) return;
  try { mixSrc.stop(); } catch (e) { /* już zatrzymana */ }
  mixSrc = null;
}
async function startMix(mix, tok, t0, until) {
  try {
    mixCtx = mixCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (mixCtx.state === 'suspended') mixCtx.resume().catch(() => {});
    const data = await (await fetch(mix.url)).arrayBuffer();
    const buf = await new Promise((resolve, reject) => { const p = mixCtx.decodeAudioData(data, resolve, reject); if (p && p.then) p.then(resolve, reject); });
    if (tok !== syncTok || music.paused) return;
    stopMix();
    const src = mixCtx.createBufferSource();
    const gain = mixCtx.createGain();
    gain.gain.value = 0.85;
    src.buffer = buf;
    src.connect(gain).connect(mixCtx.destination);
    const played = Math.max(0, music.currentTime - t0);
    src.start(0, Math.min(mix.off + played, Math.max(0, buf.duration - 0.5)));
    if (until != null) src.stop(mixCtx.currentTime + Math.max(0.2, until - music.currentTime));
    mixSrc = src;
  } catch (e) { console.warn('Mikser: druga piosenka nie zagra na tym urządzeniu', e); }
}
function reportLoaded(url) {
  const t0 = Date.now();
  const check = () => {
    if (typeof blobs.get(url) === 'string') { send({ loaded: url }); return; }
    if (!blobs.has(url) || Date.now() - t0 > 20000) return;
    setTimeout(check, 120);
  };
  check();
}
{
  const base = musicCmd;
  musicCmd = function onlineMusicCmd(m) {
    if (m.audioCmd === 'load') { base(m); if (isOnlineSnap()) reportLoaded(m.url); return; }
    if (m.audioCmd === 'pause' || m.audioCmd === 'stop') { syncTok++; stopMix(); base(m); return; }
    if (m.audioCmd === 'play') stopMix();
    if (m.audioCmd !== 'play' || (!m.at && !m.fx)) { if (m.audioCmd === 'play') { applyFx(null); clipT0 = m.t; } base(m); return; }
    const tok = ++syncTok;
    if (!blobs.has(m.url)) loadTrack(m.url);
    clipT0 = last && last.clipStart != null ? last.clipStart : m.t;
    // bez porównanego zegara (np. tuż po ponownym połączeniu) – gramy od razu
    const synced = clock.samples.length > 0;
    const go = (url) => {
      if (tok !== syncTok) return;
      applyFx(m.fx);
      // spóźnione polecenie – zaczynamy od miejsca, w którym muzyka gra już u innych
      const late = m.at && synced ? Math.max(0, hostNow() - m.at) / 1000 : 0;
      const rate = m.fx && m.fx.rate ? m.fx.rate : 1;
      const t = m.t + late * rate;
      if (m.until != null && t >= m.until - 0.2) return;
      base({ ...m, url, t, at: undefined });
      if (m.mix) startMix(m.mix, tok, m.t, m.until);
    };
    const start = (url) => {
      // źródło ustawiamy od razu – w chwili startu zostaje tylko play()
      const src = blobs.get(url) || url;
      if (music.dataset.url !== url && typeof src === 'string') { music.src = src; music.dataset.url = url; music.load(); }
      const wait = m.at && synced ? m.at - hostNow() : 0;
      if (wait > 15) setTimeout(() => go(url), wait); else go(url);
    };
    if (m.fx && m.fx.rev) reversedTrack(m.url).then(start, () => start(m.url)); else start(m.url);
  };
}
// „Kto pierwszy?”: ile milisekund fragmentu minęło na tym urządzeniu, gdy gracz nacisnął przycisk
function tvBuzzRt() {
  if (!isOnlineSnap() || !music.dataset.url || music.currentTime <= 0) return undefined;
  return Math.max(0, Math.round((music.currentTime - (last.clipStart != null ? last.clipStart : clipT0)) * 1000));
}

// dźwięk wstrzymany przez przeglądarkę: przez internet muzyka nie gra „u gospodarza” – wystarczy stuknąć ekran
{
  const base = soundHint;
  soundHint = function onlineSoundHint(show) {
    base(show);
    const box = document.getElementById('sound-unlock');
    if (box && isOnlineSnap()) box.textContent = T('🔈 Przeglądarka wstrzymała dźwięk – stuknij ekran, a muzyka zagra także tutaj.');
  };
}

/* --- reakcje emoji --- */
function popReaction(who, e) {
  let layer = document.getElementById('react-layer');
  if (!layer) { layer = h('div', 'react-layer'); layer.id = 'react-layer'; document.body.append(layer); }
  const b = h('div', 'react-pop', h('span', 'react-e', e), h('small', '', who));
  b.style.left = `${10 + Math.random() * 70}%`;
  layer.append(b);
  setTimeout(() => b.remove(), 2600);
}
function reactBar(show) {
  let bar = document.getElementById('react-bar');
  if (!show) { if (bar) bar.classList.add('hidden'); return; }
  if (!bar) {
    const list = h('div', 'react-list', REACTIONS_TV.map((e) => {
      const b = h('button', '', e);
      b.type = 'button';
      b.addEventListener('click', () => { send({ react: e }); bar.classList.remove('open'); });
      return b;
    }));
    const tog = h('button', 'react-toggle', '😀');
    tog.type = 'button';
    tog.setAttribute('aria-label', T('Reakcje'));
    tog.addEventListener('click', () => bar.classList.toggle('open'));
    bar = h('div', 'react-bar', tog, list);
    bar.id = 'react-bar';
    document.body.append(bar);
  }
  bar.classList.remove('hidden');
}

/* --- widok: podpowiedzi widzów, widz, tabela stałego pokoju --- */
function hintsEl(s) {
  if (!(s.hints || []).length || s.phase === 'revealed') return null;
  return h('div', 'online-hints', s.hints.map((x) => h('p', '', h('b', '', T('💡 {0} (widz):', x.who)), ' ', x.text)));
}
function tableEl(rows, title) {
  if (!rows || !rows.length) return null;
  const t = h('table', 'online-table', h('thead', '', h('tr', '', h('th', '', '#'), h('th', '', T('Gracz')), h('th', '', T('Wygrane')), h('th', '', T('Gry')), h('th', '', T('Pkt')))),
    h('tbody', '', rows.map((r, i) => h('tr', '', h('td', '', i + 1), h('td', '', r.name), h('td', '', r.w), h('td', '', r.g), h('td', '', r.p)))));
  return h('div', 'p-table', h('h3', '', title), t);
}
function watchBox(s) {
  const songKey = watchInfo ? `${watchInfo.t}|${watchInfo.a}` : '';
  const kids = [h('p', '', h('b', '', T('👀 Oglądasz jako {0}', watchAs)))];
  if (s.screen === 'game' && watchInfo && s.phase !== 'revealed') {
    kids.push(h('p', 'watch-answer', T('🤫 Tylko dla widzów: {0} — {1} ({2})', watchInfo.t, watchInfo.a, watchInfo.y)));
    if (watchHintFor === songKey) kids.push(h('p', 'muted', T('✔ Podpowiedź wysłana – następna przy kolejnej piosence.')));
    else {
      const input = h('input', '');
      input.type = 'text'; input.maxLength = 80; input.placeholder = T('Podpowiedź dla graczy (bez tytułu!)');
      const go = h('button', 'primary', T('💡 Wyślij'));
      const form = h('form', '', input, go);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!input.value.trim()) return;
        send({ hint: input.value.trim() });
        watchHintFor = songKey;
        lastKey = '';
        render(last);
      });
      kids.push(form);
    }
  }
  const stop = h('button', 'link', T('przestań oglądać'));
  stop.addEventListener('click', () => {
    watchAs = '';
    try { localStorage.removeItem(watchKey); } catch (e) { /* bez zapisu */ }
    window.location.reload();
  });
  kids.push(stop);
  return h('div', 'watch-box', ...kids);
}
// widz: plansza jak u gracza (bez sterowania) albo informacja o grze; poza rozgrywką – lista graczy i tabela
function watchView(s) {
  if (s.screen === 'game' && (s.players || []).length) {
    const keepMe = me;
    me = '';
    try { renderPlayer(s); } finally { me = keepMe; }
    const top = app.querySelector('.p-top');
    if (top) top.replaceChildren(h('span', 'muted', T('👀 Widz: {0}', watchAs)));
    const card = app.querySelector('.ht-card');
    if (card) card.prepend(watchBox(s));
    return;
  }
  if (s.screen === 'end') {
    app.replaceChildren(phoneInfo(s.winner || T('Koniec gry'), h('ol', 'p-rank', (s.ranking || []).map((r) => h('li', '', r))),
      s.online && s.online.table ? tableEl(s.online.table, T('🏠 Tabela wszech czasów')) : null, watchBox(s)));
    return;
  }
  const names = s.lobby ? s.lobby.names : (s.players || []);
  app.replaceChildren(phoneInfo(T('👀 Oglądasz grę'), h('p', 'muted', T('Gospodarz wybiera tryb i ustawia grę – rozgrywkę zobaczysz tutaj.')),
    names.length ? h('p', 'muted', T('Gracze: {0}', names.join(', '))) : null,
    s.online && s.online.table ? tableEl(s.online.table, T('🏠 Tabela wszech czasów')) : null, watchBox(s)));
}
/* --- tryby przez internet: Szybki quiz, Wspólna oś, głosowanie drużyny (stan od gospodarza: s.rush, s.tg, s.teamVote) --- */
// pasek czasu: od tego, co zostało (wg gospodarza), do zera
function timerEl(left, limit) {
  const bar = h('div', 'rush-timer', h('span', ''));
  const fill = bar.firstChild;
  fill.style.transform = `scaleX(${left == null ? 1 : left / (limit * 1000)})`;
  if (left) requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transition = `transform ${left}ms linear`; fill.style.transform = 'scaleX(0)'; }));
  return bar;
}
// pole odpowiedzi „Szybkiego quizu” – ten sam element przez całą rundę (wpisany tekst i kursor przetrwają odświeżenia)
const rushUi = { id: null, node: null, input: null, sent: null };
function rushForm(r) {
  if (rushUi.id === r.id && rushUi.node) return rushUi.node;
  loadDb();
  const year = r.kind === 'year';
  const input = h('input', 'guess-input');
  input.type = year ? 'number' : 'text'; input.autocomplete = 'off'; input.spellcheck = false;
  if (year) input.inputMode = 'numeric';
  input.placeholder = year ? T('Rok, np. 1984') : (r.kind === 'title' ? T('Tytuł – stuknij podpowiedź, aby wysłać') : T('Wykonawca – stuknij podpowiedź, aby wysłać'));
  const list = h('ul', 'suggest hidden');
  const go = h('button', 'primary', T('✔ Wyślij'));
  const form = h('form', 'guess-form rush-form', h('div', 'suggest-wrap', list, input), go);
  const submit = () => {
    const v = input.value.trim();
    if (!v) return;
    send({ rushAnswer: { v, rt: buzzRt() } });
    rushUi.sent = r.id;
    input.blur();
    lastKey = '';
    render(last);
  };
  if (!year) {
    input.addEventListener('input', () => {
      const items = suggestions(input.value, r.kind);
      list.replaceChildren(...items.map((x) => {
        const li = h('li', '', h('b', '', x.label));
        li.addEventListener('click', () => { input.value = x.label; list.classList.add('hidden'); submit(); });
        return li;
      }));
      list.classList.toggle('hidden', !items.length);
    });
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  Object.assign(rushUi, { id: r.id, node: form, input, sent: null });
  setTimeout(() => { if (document.contains(input)) input.focus(); }, 0);
  return form;
}
function rushPhone(s) {
  const r = s.rush;
  if (!r || !r.open) return null;
  const kids = [h('p', 'rush-q', `⚡ ${r.q}`), timerEl(r.left, r.limit)];
  const playing = (s.players || []).includes(me);
  if (playing && r.pending.includes(me) && rushUi.sent !== r.id) kids.push(rushForm(r));
  else if (playing) kids.push(h('p', 'rush-wait', T('✔ Odpowiedź wysłana – czekamy na pozostałych.')));
  kids.push(h('div', 'rush-board', r.done.map((n) => h('span', 'done', `✔ ${n}`)), r.pending.map((n) => h('span', '', `⏳ ${n}`))));
  return h('div', 'rush-box', ...kids);
}
// wiersz karty na osi (jak w vTimeline)
const tlRow = (c) => (c.start
  ? h('div', 'vrow vcard vstart', h('span', 'y', yearOf(c)), h('span', 'ta', h('small', 'vstart-lbl', T('karta startowa'))))
  : h('div', 'vrow vcard' + (c.new ? ' vnew' : ''), h('span', 'y', yearOf(c)), h('span', 'ta', h('b', '', c.t), h('small', '', c.a)), flag(c.cc)));
// oś z miejscami do wskazania; label(i) – napis na „＋”, chosen – wybrane miejsce, onPick(i)
function pickTimeline(cards, title, { chosen, label, onPick }) {
  const box = h('div', 'vtl');
  if (title) box.append(h('div', 'vtl-title', title));
  box.append(h('div', 'vtl-hint', T('↑ starsze')));
  for (let i = 0; i <= cards.length; i++) {
    if (onPick) {
      const one = cards.length === 1;
      const b = h('button', 'vslot' + (one ? ' labeled' : '') + (chosen === i ? ' chosen' : ''), label ? label(i) : (one ? (i === 0 ? T('＋ Wcześniej') : T('＋ Później')) : '＋'));
      b.setAttribute('aria-label', T('Miejsce {0}', i + 1));
      b.addEventListener('click', () => onPick(i));
      box.append(b);
    } else if (chosen === i) box.append(h('div', 'vrow vmys', T('✔ Twój wybór')));
    if (i < cards.length) box.append(tlRow(cards[i]));
  }
  box.append(h('div', 'vtl-hint', T('↓ nowsze')));
  return box;
}
const tgUi = { id: null, slot: null };
function tgPhone(s) {
  const g = s.tg;
  const t = (s.timelines || [])[0];
  if (!g || !t || !g.open) return null;
  const playing = (s.players || []).includes(me);
  const mine = g.picks[me] != null ? g.picks[me] : (tgUi.id === g.id ? tgUi.slot : null);
  const kids = [timerEl(g.left, g.limit)];
  if (playing && mine == null) {
    kids.push(pickTimeline(t.cards, T('🕰️ Gdzie pasuje ta piosenka? Stuknij ＋'), { onPick: (i) => {
      tgUi.id = g.id; tgUi.slot = i;
      send({ tgSlot: i, rt: buzzRt() });
      lastKey = '';
      render(last);
    } }));
  } else {
    if (playing) kids.push(h('p', 'rush-wait', T('✔ Miejsce wskazane – czekamy na pozostałych.')));
    kids.push(pickTimeline(t.cards, null, { chosen: mine }));
  }
  kids.push(h('div', 'rush-board', g.done.map((n) => h('span', 'done', `✔ ${n}`)), g.pending.map((n) => h('span', '', `⏳ ${n}`))));
  return h('div', 'rush-box tg-box', ...kids);
}
// Drużyny zdalne: członek drużyny z turą (poza odpowiadającym) głosuje na miejsce karty
function teamVotePhone(s) {
  const tv = s.teamVote;
  const t = (s.timelines || []).find((x) => x.active);
  if (!tv || !t || !tv.voters.includes(me)) return null;
  const count = {};
  for (const v of Object.values(tv.votes)) count[v] = (count[v] || 0) + 1;
  return pickTimeline(t.cards, T('🗳 Twój głos: gdzie położyć kartę? Gdy zagłosują wszyscy, wygrywa większość; zatwierdza {0}.', tv.captain || tv.team), {
    chosen: tv.votes[me], label: (i) => (count[i] ? T('＋ 🗳 {0}', count[i]) : '＋'), onPick: (i) => send({ teamVote: i }) });
}
function onlineModesPhone(s) {
  const card = app.querySelector('.ht-card');
  if (!card) return;
  const after = card.querySelector('.ht-mystery') || card.firstChild;
  if (['rush', 'together'].includes(s.mode)) {
    // muzyka startuje sama naraz u wszystkich – bez ▶/⏸ na telefonach
    card.querySelectorAll('.p-play').forEach((b) => b.remove());
    const box = s.mode === 'rush' ? rushPhone(s) : tgPhone(s);
    if (box) {
      after.after(box);
      if (s.mode === 'together') { const old = card.querySelector(':scope > .vtl'); if (old) old.remove(); }
    }
  }
  if (s.teamVote) {
    if (s.teamVote.summary && (s.teamOf || {})[me] === s.teamVote.team) after.after(h('p', 'online-wait', s.teamVote.summary));
    const vote = teamVotePhone(s);
    const own = app.querySelector('.ht-tl');
    if (vote && own) own.replaceChildren(vote);
    else if (vote) card.after(h('section', 'ht-tl', vote));
  }
}
{
  const base = renderPhone;
  renderPhone = function onlineRenderPhone(s) {
    // pole odpowiedzi „Szybkiego quizu” zachowuje kursor między odświeżeniami
    const typing = rushUi.input && document.activeElement === rushUi.input;
    // gra trwa, a ta osoba jeszcze w niej nie jest: dołączenie od razu (nowe imię) albo powrót (wybór siebie z listy)
    const lateJoin = !!(s && s.online && PLAYER && !watchAs && s.screen === 'game' && !inGame(s) && !joinedLobby(s));
    if (lateJoin && app.querySelector('.join-view .join-form')) return; // pole imienia nie znika w trakcie pisania
    if (lateJoin) app.replaceChildren(joinView(s), playerPicker(s));
    else if (s && s.online && watchAs) watchView(s);
    else base(s);
    if (s && s.online && !watchAs) {
      {
        // dołączanie: także jako widz
        const form = app.querySelector('.join-view .join-form');
        if (form && !app.querySelector('.join-watch')) {
          const w = h('button', 'ghost join-watch', T('👀 Tylko oglądam (widz)'));
          w.type = 'button';
          w.addEventListener('click', () => {
            const name = (form.querySelector('.join-name').value || '').trim() || T('Widz');
            send({ watch: name });
          });
          form.after(w);
        }
        // tabela stałego pokoju – w lobby i po grze
        if (['lobby', 'end'].includes(s.screen) && s.online.table && !app.querySelector('.p-table')) {
          const box = app.querySelector('.phone-info');
          const t = tableEl(s.online.table, T('🏠 Tabela wszech czasów{0}', s.online.tableName ? ` – ${s.online.tableName}` : ''));
          if (box && t) box.append(t);
        }
      }
    }
    if (s && s.online && s.screen === 'game') {
      const card = app.querySelector('.ht-card');
      const hints = hintsEl(s);
      if (card && hints) (card.querySelector('.ht-mystery') || card.firstChild).after(hints);
      if (card && s.away) card.querySelector('.ht-head').after(h('p', 'online-wait', s.away));
      if (!watchAs) onlineModesPhone(s);
      if (typing && document.contains(rushUi.input)) rushUi.input.focus({ preventScroll: true });
    }
  };
}
{
  // duży ekran (telewizor) w grze przez internet: podpowiedzi widzów pod kartą tury
  const base = render;
  render = function onlineRender(s) {
    base(s);
    reactBar(!!(s && s.online && PLAYER));
    if (!PLAYER && s && s.online && s.screen === 'game') {
      const card = app.querySelector('.turn-card');
      const hints = hintsEl(s);
      if (card && hints) card.append(hints);
    }
  };
}

/* --- połączenie: gospodarz zniknął, wrócił, to urządzenie przejmuje grę; zerwane połączenie --- */
function banner(text) {
  let b = document.getElementById('net-banner');
  if (!text) { if (b) b.remove(); return; }
  if (!b) { b = h('div', 'net-banner'); b.id = 'net-banner'; document.body.append(b); }
  b.textContent = text;
}
function tvOnlineServer(m) {
  if (m.t === 'hostwait') banner(T('⏳ Gospodarz stracił połączenie – czekam chwilę, potem grę przejmie jeden z graczy…'));
  else if (m.t === 'host') { banner(''); clockSync(); }
  else if (m.t === 'promote') {
    if (watchAs || !me) return;
    banner(T('🔄 Przejmujesz grę jako gospodarz…'));
    window.location.href = window.SongsterNet.pageUrl('index.html', { takeover: JOIN.toUpperCase(), me });
  }
}
// zerwane połączenie w grze przez internet (nie koniec gry) – łączymy się ponownie, miejsce i punkty czekają
function tvOnlineLost(conn) {
  if (conn.bye || !isOnlineSnap()) return false;
  banner(T('📶 Połączenie przerwane – łączę ponownie…'));
  setTimeout(() => window.location.reload(), 2500);
  return true;
}
