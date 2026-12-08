'use strict';
// Songster – tryby gry przez internet (każdy gracz na swoim urządzeniu, muzyka gra naraz u wszystkich):
// • Szybki quiz na czas (rush): wszyscy naraz słuchają tego samego fragmentu i wpisują odpowiedź – na zmianę tytuł,
//   wykonawcę i rok. Za poprawną odpowiedź 5 pkt (rok: 5 za dokładny, 3/2/1 za pomyłkę o 1/2/3 lata) i do 5 pkt
//   za szybkość. Czas liczy urządzenie gracza od chwili, gdy zaczęła się u niego muzyka – opóźnienie internetu
//   nie zabiera punktów.
// • Wspólna oś – wszyscy naraz (together): jedna oś czasu i jedna karta; każdy na swoim ekranie wskazuje miejsce.
//   Dobre miejsce – 2 pkt, najszybszy z trafnych – jeszcze 1 pkt; po odkryciu karta trafia na wspólną oś.
// • Pojedynek 1 na 1 („Pojedynek na żywo”): przez internet czas odpowiedzi liczy urządzenie gracza.
// • Drużyny zdalne („Oś czasu – drużyny”): członkowie drużyny głosują na swoich urządzeniach, gdzie położyć kartę.
//   Gdy zagłosują wszyscy połączeni, karta trafia tam, gdzie chce większość; odpowiadający w tej turze (kapitan)
//   może sam wskazać miejsce i to on zatwierdza odpowiedź.
// Pliki js/*.js to zwykłe skrypty ładowane po kolei (index.html) – współdzielą zmienne globalne.
const RUSH_TIME = 25; // s na odpowiedź w „Szybkim quizie” (od początku fragmentu)
const TG_TIME = 30; // s na wskazanie miejsca na wspólnej osi
const RUSH_KINDS = ['title', 'artist', 'year'];
const ONLINE_ONLY = ['rush', 'together'];
MODES.rush = { title: T('Szybki quiz na czas'), minPlayers: 1, maxPlayers: MAX_PLAYERS };
MODES.together = { title: T('Wspólna oś – wszyscy naraz'), minPlayers: 2, maxPlayers: MAX_PLAYERS };
const isOnlineMode = () => ONLINE_ONLY.includes(state.mode);

// kafelki tych trybów tylko w grze przez internet (bez internetu każdy musiałby mieć swój telefon)
{
  const baseTiles = modeTiles;
  modeTiles = function onlineModeTiles() { return baseTiles().filter((b) => isOnline() || !b.dataset.online); };
  const baseModes = renderModes;
  renderModes = function onlineRenderModes() {
    baseModes();
    if (isOnline()) {
      // „Tak to leciało!” i Sztafeta: film z YouTube gra tylko na tym urządzeniu (bez wspólnego startu u graczy)
      for (const b of $$('#screen-modes .mode[data-mode=lyrics], #screen-modes .mode[data-mode=relay]')) {
        if (!b.classList.contains('hidden')) b.append(el('span', { class: 'mode-need' }, T('🔈 Przez internet muzyka z YouTube gra tylko u gospodarza')));
      }
      return;
    }
    for (const b of $$('#screen-modes .mode[data-online]')) b.classList.add('hidden');
    for (const g of $$('#screen-modes .mode-group')) g.classList.toggle('hidden', !g.nextElementSibling.querySelector('.mode:not(.hidden)'));
  };
}

/* ---------- wspólne: czas odpowiedzi, kto gra na tym urządzeniu ---------- */
// bieżąca runda trybu „wszyscy naraz” (z chwilą startu muzyki u gospodarza)
function omRound() {
  if (state.mode === 'rush') return state.rush;
  if (state.mode === 'together') return state.tg;
  if (state.mode === 'live' && state.live) return { started: state.live.t0 };
  return null;
}
// czas odpowiedzi zmierzony na urządzeniu gracza (ms od początku fragmentu); bez pomiaru – z zegara gospodarza
// minus połowa opóźnienia połączenia. Urządzenie nie może podać czasu dłuższego niż upłynął u gospodarza (+1 s).
function omRt(from, rt) {
  const r = omRound();
  const started = r && r.started;
  const hostMs = started ? Date.now() - started - ((from && from.rtt) || 0) / 2 : null;
  if (typeof rt === 'number' && Number.isFinite(rt) && rt >= 0) return Math.round(hostMs != null ? Math.min(rt, hostMs + 1000) : rt);
  return Math.max(0, Math.round(hostMs || 0));
}
// odpowiedź gracza grającego na tym urządzeniu: miejsce we fragmencie (jak na telefonach)
function omLocalRt() {
  if (!audio.paused && state.preview) return Math.max(0, Math.round((audio.currentTime - state.clipStart) * 1000));
  const r = omRound();
  return r && r.started ? Date.now() - r.started : 0;
}
// gracze bez własnego urządzenia (gospodarz i ewentualnie dopisani ręcznie) odpowiadają na tym urządzeniu
const omHasDevice = (name) => lobby.players.some((x) => x.name === name && x.phone);
const omLocal = () => state.players.map((p, i) => i).filter((i) => !omHasDevice(state.players[i].name));
// czekamy tylko na obecnych: urządzenie rozłączone – jego odpowiedź nie wstrzymuje rundy
const omPresent = (i) => !omHasDevice(state.players[i].name) || phoneState(state.players[i].name) !== 'off';
const omSecs = (ms) => (ms / 1000).toFixed(1).replace('.', LANG === 'en' ? '.' : ',');
const omHostIndex = () => Math.max(0, playerIndexOf(online.me));
// po odkryciu: następna piosenka albo wyniki
function omNextButton() {
  const last = state.turnsPlayed >= state.rounds;
  return el('button', { class: 'primary', onclick: () => (last ? endGame() : startTurn()) }, last ? T('Zobacz wyniki →') : T('Następna piosenka →'));
}
// początek muzyki u gospodarza – od niego liczy się limit czasu rundy
audio.addEventListener('playing', () => {
  const r = state.mode === 'rush' ? state.rush : state.mode === 'together' ? state.tg : null;
  if (!r || r.started || state.phase !== 'listen' || !state.current || audio.dataset.prime) return;
  r.started = Date.now() - Math.max(0, (audio.currentTime - state.clipStart) * 1000);
  render();
});
// limit czasu: po nim odkrywamy, nawet jeśli ktoś nie odpowiedział
setInterval(() => {
  const r = state.mode === 'rush' ? state.rush : state.mode === 'together' ? state.tg : null;
  if (!r || !r.started || state.phase !== 'listen' || !state.current || $('#screen-game').classList.contains('hidden')) return;
  const limit = (state.mode === 'rush' ? RUSH_TIME : TG_TIME) * 1000 + 1500;
  if (Date.now() - r.started > limit) (state.mode === 'rush' ? rushReveal : tgReveal)();
}, 500);
const omLeft = (r, limit) => (r && r.started ? Math.max(0, limit * 1000 - (Date.now() - r.started)) : null);
function omTimer(r, limit) {
  const left = omLeft(r, limit);
  const bar = el('div', { class: 'rush-timer' }, el('span'));
  const fill = bar.firstChild;
  fill.style.transform = `scaleX(${left == null ? 1 : left / (limit * 1000)})`;
  if (left) requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transition = `transform ${left}ms linear`; fill.style.transform = 'scaleX(0)'; }));
  return bar;
}

/* ---------- Szybki quiz na czas ---------- */
const RUSH_Q = { title: () => T('Jaki to tytuł?'), artist: () => T('Kto to śpiewa?'), year: () => T('W którym roku wydano tę piosenkę?') };
function rushStartRound() {
  state.rush = { id: state.drawId, kind: RUSH_KINDS[state.turnsPlayed % RUSH_KINDS.length], answers: {}, started: 0, drafts: {} };
  // cały czas odpowiedzi z muzyką; początek fragmentu losowy, jeśli tak ustawiono
  state.clipLen = RUSH_TIME;
  state.clipStart = filterState.random ? Math.random() * (29 - RUSH_TIME) : 0;
  state.turn = omHostIndex();
}
function rushAnswer(i, value, rt) {
  const r = state.rush;
  if (state.mode !== 'rush' || !r || state.phase !== 'listen' || !state.current || !state.players[i] || r.answers[i]) return;
  const v = String(value == null ? '' : value).trim().slice(0, 80);
  if (!v) return;
  const song = state.current;
  const y = parseInt(v, 10);
  if (r.kind === 'year' && !(y >= 1900 && y <= new Date().getFullYear() + 1)) return;
  const base = r.kind === 'year' ? [5, 3, 2, 1][Math.abs(y - song.y)] || 0 : ((r.kind === 'title' ? checkTitle(v, song) : checkArtist(v, song)) ? 5 : 0);
  const shown = r.kind === 'year' ? String(y) : v;
  const limit = RUSH_TIME * 1000;
  const ms = Math.max(0, Math.min(limit, Math.round(rt || 0)));
  const bonus = base ? Math.round(base * (1 - ms / limit)) : 0;
  r.answers[i] = { v: shown, ms, pts: base + bonus, base };
  if (state.players.every((p, j) => r.answers[j] || !omPresent(j))) rushReveal();
  else render();
}
function rushReveal() {
  const r = state.rush;
  if (state.mode !== 'rush' || !r || state.phase !== 'listen' || !state.current) return;
  const song = state.current;
  const rows = state.players.map((p, i) => ({ p, i, a: r.answers[i] }));
  for (const x of rows) if (x.a) x.p.score += x.a.pts;
  rows.sort((x, y) => (y.a ? y.a.pts : -1) - (x.a ? x.a.pts : -1) || (x.a ? x.a.ms : 1e9) - (y.a ? y.a.ms : 1e9));
  const good = rows.filter((x) => x.a && x.a.base > 0);
  const lines = rows.map((x) => el('div', { class: 'verdict small-verdict ' + (x.a && x.a.base ? 'ok' : 'bad') }, x.a
    ? `${x.a.base === 5 ? '✔' : x.a.base ? '≈' : '✘'} ${x.p.name}: „${x.a.v}” · ${omSecs(x.a.ms)} s · +${x.a.pts}`
    : T('✘ {0}: bez odpowiedzi', x.p.name)));
  state.turnsPlayed += 1;
  state.history.push({ song, preview: state.preview, player: '', ok: good.length > 0,
    note: good.length ? T('najszybciej: {0}', good.slice().sort((a, b) => a.a.ms - b.a.ms)[0].p.name) : T('nikt nie trafił') });
  recordAnswer(song, good.length > 0);
  const fastest = good.slice().sort((a, b) => a.a.ms - b.a.ms)[0];
  if (fastest && fastest.a.ms < 4000) addMoment('⚡', T('{0} odpowiada w {1} s („{2}”)', fastest.p.name, omSecs(fastest.a.ms), song.t), 2);
  fx(good.length ? 'good' : 'bad');
  showReveal(...lines);
}
// pole odpowiedzi dla gracza na tym urządzeniu (wpisany tekst przetrwa odświeżenia ekranu)
function rushLocalForm(i) {
  const r = state.rush;
  const p = state.players[i];
  const year = r.kind === 'year';
  const input = el('input', { type: year ? 'number' : 'text', class: 'rush-input', 'data-player': String(i), autocomplete: 'off', spellcheck: 'false',
    inputmode: year ? 'numeric' : 'text', placeholder: year ? T('Rok, np. 1984') : (r.kind === 'title' ? T('Tytuł piosenki') : T('Wykonawca')),
    'aria-label': T('Odpowiedź – {0}', p.name), list: year ? null : 'rush-list',
    oninput: (e) => { r.drafts[i] = e.target.value; if (!year) rushSuggest(e.target.value, r.kind); } });
  input.value = r.drafts[i] || '';
  const submit = () => rushAnswer(i, input.value, omLocalRt());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  return el('div', { class: 'rush-year' }, omLocal().length > 1 ? el('b', {}, p.name) : null, input, el('button', { class: 'primary', onclick: submit }, T('✔ Wyślij')));
}
// podpowiedzi tytułów i wykonawców z bazy piosenek (lista pod polem odpowiedzi)
function rushSuggest(raw, kind) {
  let list = $('#rush-list');
  if (!list) { list = el('datalist', { id: 'rush-list' }); document.body.append(list); }
  const q = norm(raw);
  if (q.length < 3) { list.replaceChildren(); return; }
  const seen = new Set();
  const out = [];
  for (const s of window.SONGS) {
    const v = kind === 'artist' ? s.a : s.t;
    if (!seen.has(v) && norm(v).includes(q)) { seen.add(v); out.push(v); }
    if (out.length >= 8) break;
  }
  list.replaceChildren(...out.map((v) => el('option', { value: v })));
}
function rushBox() {
  const r = state.rush;
  if (!r || !state.current) return [];
  const out = [el('p', { class: 'rush-q' }, `⚡ ${RUSH_Q[r.kind]()}`)];
  if (state.phase === 'listen') {
    out.push(omTimer(r, RUSH_TIME));
    for (const i of omLocal()) {
      if (r.answers[i]) out.push(el('p', { class: 'rush-wait' }, T('✔ {0}: odpowiedź wysłana', state.players[i].name)));
      else out.push(rushLocalForm(i));
    }
    out.push(el('div', { class: 'rush-board' }, state.players.map((p, i) => el('span', { class: r.answers[i] ? 'done' : '' }, `${r.answers[i] ? '✔' : '⏳'} ${p.name}`))));
    out.push(el('button', { class: 'ghost', onclick: rushReveal }, T('⏩ Odkryj teraz (brak odpowiedzi = 0 pkt)')));
  }
  return out;
}
function rushStatus() {
  const r = state.rush;
  if (!r || state.phase !== 'listen' || !state.current) return '';
  const wait = state.players.filter((p, i) => !r.answers[i]).map((p) => p.name);
  return T('Wszyscy naraz: {0} Czas na odpowiedź: {1} s · czekamy na: {2}', RUSH_Q[r.kind](), RUSH_TIME, wait.join(', ') || '–');
}

/* ---------- Wspólna oś – wszyscy naraz ---------- */
function tgStartGame() {
  const pool = songPool();
  const s = pool[Math.floor(Math.random() * pool.length)];
  state.tg = { cards: [{ y: s ? s.y : 1990, start: true }], answers: {}, started: 0, id: 0 };
}
function tgStartRound() {
  if (!state.tg) tgStartGame();
  Object.assign(state.tg, { answers: {}, started: 0, id: state.drawId });
  state.clipLen = TG_TIME;
  state.clipStart = 0;
  state.turn = omHostIndex();
  state.slot = null;
}
// miejsce i (0 – przed pierwszą kartą) pasuje, gdy rok mieści się między sąsiednimi kartami (ten sam rok – po obu stronach)
function tgFits(cards, i, y) {
  const lo = i > 0 ? cards[i - 1].y : -Infinity;
  const hi = i < cards.length ? cards[i].y : Infinity;
  return lo <= y && y <= hi;
}
function tgAnswer(i, slot, rt) {
  const g = state.tg;
  const n = Number(slot);
  if (state.mode !== 'together' || !g || state.phase !== 'listen' || !state.current || !state.players[i] || g.answers[i]) return;
  if (!Number.isInteger(n) || n < 0 || n > g.cards.length) return;
  g.answers[i] = { slot: n, ms: Math.max(0, Math.min(TG_TIME * 1000, Math.round(rt || 0))) };
  if (i === state.turn) state.slot = n;
  if (state.players.every((p, j) => g.answers[j] || !omPresent(j))) tgReveal();
  else render();
}
function tgReveal() {
  const g = state.tg;
  if (state.mode !== 'together' || !g || state.phase !== 'listen' || !state.current) return;
  const song = state.current;
  const good = state.players.map((p, i) => i).filter((i) => g.answers[i] && tgFits(g.cards, g.answers[i].slot, song.y));
  const fastest = good.slice().sort((a, b) => g.answers[a].ms - g.answers[b].ms)[0];
  const lines = state.players.map((p, i) => {
    const a = g.answers[i];
    const pts = good.includes(i) ? (i === fastest ? 3 : 2) : 0;
    p.score += pts;
    return { pts, ms: a ? a.ms : 1e9, node: el('div', { class: 'verdict small-verdict ' + (pts ? 'ok' : 'bad') }, a
      ? `${pts ? '✔' : '✘'} ${p.name}: ${omSecs(a.ms)} s · +${pts}${i === fastest ? ' ⚡' : ''}`
      : T('✘ {0}: bez odpowiedzi', p.name)) };
  }).sort((x, y) => y.pts - x.pts || x.ms - y.ms).map((x) => x.node);
  // gdzie było miejsce tej karty (na osi przed dołożeniem) – do znaczników po odkryciu
  const at = g.cards.findIndex((c) => c.y > song.y);
  g.correct = at < 0 ? g.cards.length : at;
  g.mine = g.answers[state.turn] ? g.answers[state.turn].slot : null;
  g.mineOk = g.mine != null && tgFits(g.cards, g.mine, song.y);
  g.cards.splice(g.correct, 0, song);
  state.turnsPlayed += 1;
  state.history.push({ song, preview: state.preview, player: '', ok: good.length > 0,
    note: good.length ? T('trafili: {0}', good.map((i) => state.players[i].name).join(', ')) : T('nikt nie trafił') });
  recordAnswer(song, good.length > 0);
  if (fastest != null && g.answers[fastest].ms < 4000) addMoment('⚡', T('{0} kładzie „{1}” na osi w {2} s', state.players[fastest].name, song.t, omSecs(g.answers[fastest].ms)), 2);
  fx(good.length ? 'good' : 'bad');
  showReveal(...lines);
}
// oś na tym urządzeniu: gracz gospodarza wskazuje miejsce jak w zwykłej osi czasu (＋ między kartami)
function tgRenderTimeline() {
  const g = state.tg;
  const tl = $('#timeline');
  if (!g || !tl) return;
  tl.classList.remove('hidden');
  const open = state.phase === 'listen' && !!state.current && !g.answers[state.turn] && omLocal().includes(state.turn);
  if (state.phase === 'revealed' && state.current) {
    // po odkryciu: nowa karta na osi; „✘” przy błędnym miejscu gracza na tym urządzeniu (miejsca za nową kartą przesuwają się o 1)
    const wrong = g.mine != null && !g.mineOk;
    renderTimeline(tl, g.cards, false, wrong ? { slot: g.mine > g.correct ? g.mine + 1 : g.mine, correct: null } : null);
  } else {
    renderTimeline(tl, g.cards, open || (state.phase === 'listen' && g.answers[state.turn] != null), null);
    if (g.answers[state.turn]) tl.querySelectorAll('button.slot').forEach((b) => { b.disabled = true; });
  }
}
{
  const base = onSlotClick;
  onSlotClick = function onlineSlotClick(i) {
    if (state.mode !== 'together') return base(i);
    fx('place');
    tgAnswer(state.turn, i, omLocalRt());
    return undefined;
  };
}
// gracze bez urządzenia poza gospodarzem (rzadko): rząd przycisków „przed / między / po” kartach
function tgLocalRows() {
  const g = state.tg;
  return omLocal().filter((i) => i !== state.turn && !g.answers[i]).map((i) => el('div', { class: 'tg-local' }, el('h4', {}, state.players[i].name),
    el('div', { class: 'tg-slots' }, g.cards.map((c, k) => k).concat(g.cards.length).map((k) => el('button', { class: 'ghost', onclick: () => tgAnswer(i, k, omLocalRt()) },
      k === 0 ? T('przed {0}', g.cards[0].y) : k === g.cards.length ? T('po {0}', g.cards[k - 1].y) : `${g.cards[k - 1].y}–${g.cards[k].y}`)))));
}
function tgBox() {
  const g = state.tg;
  if (!g || !state.current || state.phase !== 'listen') return [];
  return [omTimer(g, TG_TIME), ...tgLocalRows(),
    el('div', { class: 'rush-board' }, state.players.map((p, i) => el('span', { class: g.answers[i] ? 'done' : '' }, `${g.answers[i] ? '✔' : '⏳'} ${p.name}`))),
    el('button', { class: 'ghost', onclick: tgReveal }, T('⏩ Odkryj teraz (brak odpowiedzi = 0 pkt)'))];
}
function tgStatus() {
  const g = state.tg;
  if (!g || state.phase !== 'listen' || !state.current) return '';
  const wait = state.players.filter((p, i) => !g.answers[i]).map((p) => p.name);
  return T('Wszyscy naraz: wskażcie miejsce tej piosenki na wspólnej osi (2 pkt, najszybszy +1). Czekamy na: {0}', wait.join(', ') || '–');
}

/* ---------- ekran gry: nagłówek, podpowiedź, przyciski (renderActions jest wywoływane w render() przed tvSync) ---------- */
let omBox = null;
{
  const base = renderActions;
  renderActions = function onlineRenderActions() {
    // w strefie odpowiedzi (wygląd 6.0: obok pola odpowiedzi, pod płytą – nie w siatce przycisków)
    if (!omBox) { omBox = el('div', { id: 'om-box', class: 'rush-box' }); $('#guess-form').before(omBox); }
    if (!isOnlineMode()) {
      omBox.replaceChildren();
      omBox.classList.add('hidden');
      base();
      if (state.mode === 'teams') teamVotesLine();
      return;
    }
    const rush = state.mode === 'rush';
    const songNo = Math.min(state.rounds, state.turnsPlayed + (state.phase === 'revealed' ? 0 : 1));
    $('#turn-title').textContent = T('Piosenka {0} z {1}', songNo, state.rounds);
    $('#turn-info').textContent = rush ? T('⚡ Szybki quiz na czas') : T('🕰️ Wspólna oś – wszyscy naraz');
    $('#hint').textContent = state.phase === 'listen' && state.current ? (rush ? rushStatus() : tgStatus()) : '';
    $('#btn-skip').classList.add('hidden');
    if (!rush) tgRenderTimeline();
    // pole odpowiedzi gospodarza: ten sam element między odświeżeniami (bez utraty kursora)
    const focused = document.activeElement && omBox.contains(document.activeElement) ? document.activeElement : null;
    const caret = focused && focused.type === 'text' ? focused.selectionStart : null;
    omBox.replaceChildren(...(rush ? rushBox() : tgBox()));
    omBox.classList.toggle('hidden', !omBox.children.length);
    if (focused) {
      const again = omBox.querySelector(`input[data-player="${focused.dataset.player}"]`);
      if (again) { again.focus({ preventScroll: true }); if (caret != null) try { again.setSelectionRange(caret, caret); } catch (e) { /* pole liczbowe */ } }
    }
    $('#actions').replaceChildren(...(state.phase === 'revealed' && state.current ? [omNextButton()] : []));
  };
}

/* ---------- Drużyny zdalne: głosowanie członków drużyny nad miejscem karty ---------- */
const teamVoteOpen = () => isOnline() && state.mode === 'teams' && !!state.current && ['listen', 'placed'].includes(state.phase);
function teamVotes() {
  if (!state.teamVotes || state.teamVotes.id !== state.drawId) state.teamVotes = { id: state.drawId, votes: {}, decided: null };
  return state.teamVotes;
}
// kto głosuje: członkowie drużyny z turą (z urządzeniem), poza odpowiadającym – on wskazuje miejsce sam
function teamVoters() {
  const p = activePlayer();
  const cap = answering(p);
  return (p.members || []).filter((m) => m !== cap && omHasDevice(m));
}
function teamVote(name, slot) {
  if (!teamVoteOpen() || !teamVoters().includes(name)) return;
  const n = Number(slot);
  if (!Number.isInteger(n) || n < 0 || n > activePlayer().timeline.length) return;
  const tv = teamVotes();
  tv.votes[name] = n;
  // zagłosowali wszyscy połączeni – miejsce, które wybrała większość (przy remisie decyduje odpowiadający)
  const present = teamVoters().filter((m) => phoneState(m) !== 'off');
  if (present.length && present.every((m) => tv.votes[m] != null)) {
    const count = {};
    for (const m of present) count[tv.votes[m]] = (count[tv.votes[m]] || 0) + 1;
    const best = Math.max(...Object.values(count));
    const top = Object.keys(count).filter((k) => count[k] === best).map(Number);
    if (top.length === 1 && state.slot !== top[0] && tv.decided !== top[0]) {
      tv.decided = top[0];
      onSlotClick(top[0]);
      return;
    }
  }
  render();
}
function teamVotesSummary() {
  if (!teamVoteOpen()) return '';
  const tv = teamVotes();
  const by = {};
  for (const [m, s] of Object.entries(tv.votes)) (by[s] = by[s] || []).push(m);
  const parts = Object.keys(by).sort((a, b) => a - b).map((s) => T('miejsce {0}: {1}', Number(s) + 1, by[s].join(', ')));
  const wait = teamVoters().filter((m) => tv.votes[m] == null);
  if (!parts.length && !wait.length) return '';
  return T('🗳 Głosy drużyny – {0}{1}', parts.join(' · ') || T('jeszcze nikt'), wait.length ? T(' · czekamy na: {0}', wait.join(', ')) : '');
}
function teamVotesLine() {
  const text = teamVotesSummary();
  omBox.classList.toggle('hidden', !text);
  omBox.replaceChildren(...(text ? [el('p', { class: 'rush-wait' }, text)] : []));
}

/* ---------- Pojedynek 1 na 1 przez internet: czas odpowiedzi z urządzenia gracza ---------- */
{
  const base = liveAnswer;
  liveAnswer = function onlineLiveAnswer(i, choice, ms) {
    return base(i, choice, ms == null && isOnline() ? omLocalRt() : ms);
  };
}

/* ---------- wiadomości z urządzeń graczy i stan wysyłany do nich ---------- */
function onlineModeMsg(msg, from) {
  if (!from || !from.name || from.role !== 'player') return false;
  const i = playerIndexOf(from.name);
  if (msg.rushAnswer && i >= 0) { rushAnswer(i, msg.rushAnswer.v, omRt(from, msg.rushAnswer.rt)); return true; }
  if (msg.tgSlot != null && i >= 0) { tgAnswer(i, msg.tgSlot, omRt(from, msg.rt)); return true; }
  if (msg.teamVote != null) { teamVote(from.name, msg.teamVote); return true; }
  if (msg.liveAnswer != null && state.mode === 'live' && i >= 0) { liveAnswer(i, Number(msg.liveAnswer), omRt(from, msg.rt)); return true; }
  return false;
}
// nowy gracz w trakcie gry: w „Szybkim quizie” i na wspólnej osi gra od bieżącej piosenki
function onlineModeJoin() {}
{
  const base = onlineSnap;
  onlineSnap = function onlineModesSnap(snap) {
    base(snap);
    if (!isOnline() || snap.screen !== 'game' || !state.players.length) return;
    const names = (f) => state.players.filter(f).map((p) => p.name);
    if (state.mode === 'rush' && state.rush) {
      const r = state.rush;
      snap.rush = { id: r.id, kind: r.kind, q: RUSH_Q[r.kind](), open: state.phase === 'listen' && !!state.current, limit: RUSH_TIME, left: omLeft(r, RUSH_TIME),
        done: names((p, i) => !!r.answers[i]), pending: names((p, i) => !r.answers[i]) };
    }
    if (state.mode === 'together' && state.tg) {
      const g = state.tg;
      const revealed = state.phase === 'revealed' && !!state.current;
      snap.timelines = [{ name: '', active: true, cards: g.cards.map((c) => (c.start ? { y: c.y, start: true } : { y: c.y, t: c.t, a: c.a, cc: c.cc, new: revealed && c === state.current })) }];
      snap.tg = { id: g.id, open: state.phase === 'listen' && !!state.current, limit: TG_TIME, left: omLeft(g, TG_TIME),
        picks: Object.fromEntries(Object.entries(g.answers).map(([k, a]) => [state.players[k].name, a.slot])),
        done: names((p, i) => !!g.answers[i]), pending: names((p, i) => !g.answers[i]) };
    }
    if (teamVoteOpen()) {
      const tv = teamVotes();
      snap.teamVote = { team: activePlayer().name, captain: answering(activePlayer()), voters: teamVoters(), votes: tv.votes, summary: teamVotesSummary() };
    }
  };
}
