'use strict';
// Songster – gra przez internet: gracze nie muszą być obok siebie. Każdy otwiera link do prywatnego pokoju na swoim
// urządzeniu (telefon, komputer), słyszy muzykę u siebie – naraz z innymi – i widzi całą planszę.
// To urządzenie (gospodarz) prowadzi grę jak w zwykłym multiplayerze; dochodzą:
// • wspólny start muzyki: gra czeka, aż fragment wczyta się u wszystkich, i każe zagrać o tej samej chwili
//   (zegary urządzeń są porównywane – „tsync”),
// • reakcje emoji wszystkich graczy i widzów, widzowie z jedną podpowiedzią na piosenkę,
// • powrót po rozłączeniu (miejsce i punkty czekają, tura rozłączonego przepada po chwili), dołączanie w trakcie gry,
// • przejęcie gry: stan gry jest na serwerze pokoju; gdy gospodarz zniknie, grę przejmuje jeden z graczy
//   (index.html?takeover=KOD), a gospodarz może wrócić jako zwykły gracz,
// • stały pokój znajomych: ten sam kod i link, a serwer pamięta tabelę wyników wszech czasów (do usunięcia przez właściciela),
// • „Kto pierwszy?”: o kolejności decyduje czas reakcji zmierzony na urządzeniu gracza (od początku fragmentu).
// Pliki js/*.js to zwykłe skrypty ładowane po kolei (index.html) – współdzielą zmienne globalne.
const ONLINE_RECOMMENDED = 8;
const REACTIONS = ['👏', '🔥', '😂', '😮', '😱', '🎉', '❤️', '👎'];
// tryby, do których można dołączyć w trakcie gry (pozostałe – nowa osoba gra od następnej gry)
const LATE_JOIN = ['multi', 'melody', 'steps', 'cover', 'words', 'mirror', 'buzz', 'year', 'artist', 'country', 'who', 'screen',
  'duel', 'mashup', 'chain', 'rush', 'together'];
// tryby, w których wszyscy odpowiadają naraz – nikt nie czeka na turę rozłączonego gracza
const ALL_AT_ONCE = ['buzz', 'royale', 'bingo', 'live', 'rush', 'together', 'seconds', 'bomb'];
const AWAY_WAIT = 20; // s – tyle czeka tura rozłączonego gracza (przy kolejnych jego turach – krócej)
const online = {
  me: '', table: null, tableName: '', hints: [], hintKey: '', lastReact: new Map(), uploadTimer: null, cand: '',
  awaySince: 0, awaySkipped: new Set(), buzz: null, resuming: null, permRetry: 0, playStart: 0,
};
const isOnline = () => !!(lobby.active && lobby.online);
const onlineServer2 = () => !!(roomCtl && roomCtl.ver >= 2);
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const onlinePerm = () => store.get('onlinePerm', null);

/* ---------- wejście: ekran startowy → lobby gry przez internet ---------- */
function openOnline() {
  if (lobby.active && !lobby.online) closeLobby();
  playCtx = 'multi';
  lobby.active = true;
  lobby.online = true;
  online.me = cleanName(store.get('onlineName', '')) || T('Gospodarz');
  online.permRetry = 0;
  if (!lobby.players.length || !lobby.players.some((p) => p.name === online.me)) lobby.players = [{ name: online.me }];
  renderLobby();
  showScreen('lobby');
  openRoom();
  window.track && window.track('gra-przez-internet');
}
$('#btn-online').addEventListener('click', openOnline);
// wyjście z lobby (menu główne) kończy też grę przez internet
{
  const baseClose = closeLobby;
  closeLobby = function onlineCloseLobby() {
    baseClose();
    lobby.online = false;
    online.table = null;
    document.body.classList.remove('online');
  };
}

/* ---------- pokój na serwerze: zwykły (nowy kod) albo stały pokój znajomych ---------- */
function onlineHostOpts() {
  if (!isOnline()) return {};
  const onServer = onlineServerMsg;
  // wznowienie przerwanej gry (ten sam kod; gdy grę przejął już ktoś inny – dołączamy jako gracz)
  if (online.resuming) {
    const r = online.resuming;
    return { code: r.code, fixed: true, onServer, perm: r.perm ? { owner: r.perm.owner, name: r.perm.name } : undefined };
  }
  const p = onlinePerm();
  if (p && p.use) return { code: p.code, fixed: true, onServer, perm: { owner: p.owner, name: p.name, create: !p.made } };
  return { fresh: true, code: store.get('onlineCode', ''), onServer };
}
function onlineRoomOpened(res) {
  if (!isOnline()) return;
  const p = onlinePerm();
  online.resuming = null;
  if (p && p.use && res.ws && res.ws.ok && res.ws.ok.perm) {
    if (!p.made) store.set('onlinePerm', { ...p, made: true });
    online.permRetry = 0;
    res.ws.send({ table: true });
  }
  onlineCand(true);
  renderLobby();
}
// pokój się nie otworzył: kod stałego pokoju zajęty przy tworzeniu – nowy kod; wznawiana gra trwa u innego gospodarza – dołączamy
function onlineRoomFailed(e) {
  if (!isOnline()) return false;
  if (online.resuming && e && e.message === 'taken') {
    const r = online.resuming;
    online.resuming = null;
    joinAsPlayer(r.code, r.me);
    return true;
  }
  const p = onlinePerm();
  if (p && p.use && e && e.message === 'taken') {
    if (!p.made && online.permRetry++ < 4) {
      store.set('onlinePerm', { ...p, code: window.SongsterNet.rand(4) });
      setTimeout(openRoom, 50);
      return true;
    }
    // własny pokój otwarty ponownie zaraz po zamknięciu – serwer może jeszcze kończyć poprzednie połączenie
    if (p.made && online.permRetry++ < 3) { setTimeout(() => { if (isOnline() && !roomCode) openRoom(); }, 1500); return true; }
    $('#lobby-status').textContent = T('Stały pokój {0} jest teraz zajęty – trwa w nim gra prowadzona przez kogoś innego. Dołącz do niej jako gracz albo zagraj w zwykłym pokoju.', p.code);
    onlinePermBox();
    return true;
  }
  return false;
}
// to urządzenie przestaje być gospodarzem: otwieramy pokój jako gracz (z zapamiętanym imieniem)
function joinAsPlayer(code, me) {
  try { if (me) localStorage.setItem('songster.me.' + code, me); } catch (e) { /* bez zapisu */ }
  window.location.href = window.SongsterNet.pageUrl('tv.html', { join: code });
}
function onlineServerMsg(m) {
  if (m.t === 'table') {
    online.table = m.perm ? m.table : null;
    online.tableName = m.name || '';
    onlinePermBox();
    onlineEndTable();
    tvSync();
  } else if (m.t === 'deleted') {
    store.set('onlinePerm', null);
    online.table = null;
    closeRoom();
    openRoom();
  } else if (m.t === 'lost') {
    // połączenie wróciło, ale w tym czasie grę przejął inny gracz – ta gra trwa już u niego
    const code = roomCode;
    alert(T('W czasie utraty połączenia grę przejął inny gracz. Dołączysz do niej jako gracz.'));
    joinAsPlayer(code, online.me);
  }
}

/* ---------- lobby: zaproszenie linkiem, widzowie, stały pokój ---------- */
const LOBBY_TEXT = {};
function onlineLobbyDecor() {
  const on = isOnline();
  document.body.classList.toggle('online', on);
  const sec = $('#lobby-room').closest('section');
  const title = $('#screen-lobby .screen-title');
  const h2 = sec.querySelector('h2');
  const lead = sec.querySelector('p.muted');
  if (!LOBBY_TEXT.title) Object.assign(LOBBY_TEXT, { title: title.textContent, h2: h2.textContent, lead: lead.textContent });
  title.textContent = on ? T('🌍 Gra przez internet – gracze') : LOBBY_TEXT.title;
  h2.textContent = on ? T('🔗 Zaproś znajomych') : LOBBY_TEXT.h2;
  lead.textContent = on ? T('Wyślij link znajomym (np. w komunikatorze). Każdy otwiera go na swoim telefonie albo komputerze, wpisuje imię i gra z dowolnego miejsca – muzyka zagra u wszystkich naraz.') : LOBBY_TEXT.lead;
  let box = $('#online-box');
  if (!on) { if (box) box.remove(); return; }
  if (!box) {
    box = el('div', { id: 'online-box', class: 'online-box' });
    $('#lobby-room').after(box);
  }
  const url = roomCode ? window.SongsterNet.pageUrl('tv.html', { join: roomCode }) : '';
  const copy = el('button', { type: 'button', class: 'ghost', disabled: !url, onclick: async () => {
    try { await navigator.clipboard.writeText(url); copy.textContent = T('✔ Skopiowano'); } catch (e) { window.prompt(T('Skopiuj link:'), url); }
  } }, T('📋 Kopiuj link'));
  const share = navigator.share ? el('button', { type: 'button', class: 'ghost', disabled: !url, onclick: () => {
    navigator.share({ title: 'Songster', text: T('Zagraj ze mną w Songstera – kod pokoju {0}', roomCode), url }).catch(() => {});
  } }, T('📤 Udostępnij')) : null;
  const watchers = [...remotes].filter((r) => r.role === 'watch' && r.name).map((r) => r.name);
  const n = lobby.players.length;
  box.replaceChildren(...[
    roomCode ? el('p', { class: 'online-link' }, T('Kod pokoju: {0}', roomCode), ' · ', el('code', {}, url)) : null,
    el('div', { class: 'online-share' }, copy, share),
    el('p', { class: 'muted small' }, n > ONLINE_RECOMMENDED
      ? T('⚠ Graczy: {0}. Najlepiej gra się do {1} osób (maksymalnie {2}) – przy większej liczbie tury trwają dłużej.', n, ONLINE_RECOMMENDED, MAX_PLAYERS)
      : T('Zalecane do {0} graczy, maksymalnie {1}. Można też dołączyć jako widz (reakcje i podpowiedzi, bez gry).', ONLINE_RECOMMENDED, MAX_PLAYERS)),
    watchers.length ? el('p', { class: 'small online-watchers' }, T('👀 Widzowie: {0}', watchers.join(', '))) : null,
    el('div', { id: 'online-perm', class: 'online-perm' })].filter(Boolean));
  onlinePermBox();
}
{
  const base = renderLobby;
  renderLobby = function onlineRenderLobby() {
    base();
    if (isOnline()) {
      // imię gospodarza (pierwszy gracz na tym urządzeniu) – zapamiętane na następne gry
      const mine = lobby.players.find((p) => !p.phone && !remoteNames().has(p.name));
      if (mine) { online.me = mine.name; store.set('onlineName', mine.name); }
    }
    onlineLobbyDecor();
    onlineLobbySave();
  };
}
// stały pokój znajomych: utworzenie, przełączenie, tabela wszech czasów, klucz właściciela, usunięcie
function onlinePermBox() {
  const box = $('#online-perm');
  if (!box) return;
  const p = onlinePerm();
  const active = !!(p && p.use);
  const reopen = () => { closeRoom(); openRoom(); };
  if (!onlineServer2() && roomCode && !active) {
    box.replaceChildren(el('p', { class: 'muted small' }, T('🏠 Stały pokój znajomych będzie dostępny po aktualizacji serwera pokoi.')));
    return;
  }
  if (!active) {
    const name = el('input', { type: 'text', maxlength: '30', placeholder: T('Nazwa paczki, np. Ekipa z liceum'), value: p ? p.name : '' });
    box.replaceChildren(el('h3', {}, T('🏠 Stały pokój znajomych')),
      el('p', { class: 'muted small' }, T('Ten sam kod i link za każdym razem, a serwer pamięta tabelę wyników wszech czasów waszej paczki – aż usuniesz pokój.')),
      p && p.made ? el('button', { type: 'button', class: 'ghost', onclick: () => { store.set('onlinePerm', { ...p, use: true }); reopen(); } },
        T('🏠 Graj w stałym pokoju „{0}” ({1})', p.name, p.code))
        : el('form', { class: 'online-perm-form', onsubmit: (e) => {
          e.preventDefault();
          const nm = name.value.trim().slice(0, 30) || T('Paczka znajomych');
          const key = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
          store.set('onlinePerm', { code: window.SongsterNet.rand(4), owner: key, name: nm, made: false, use: true });
          online.permRetry = 0;
          reopen();
        } }, name, el('button', { type: 'submit', class: 'ghost' }, T('Utwórz stały pokój'))),
      el('details', { class: 'small' }, el('summary', {}, T('Masz już stały pokój na innym urządzeniu?')), permKeyForm(reopen)));
    return;
  }
  const rows = Object.entries(online.table || {}).sort((a, b) => b[1].w - a[1].w || b[1].p - a[1].p || b[1].g - a[1].g);
  box.replaceChildren(el('h3', {}, T('🏠 Stały pokój: {0}', p.name)),
    el('p', { class: 'muted small' }, T('Kod {0} i link są zawsze te same – zapiszcie je w swojej grupie.', p.code)),
    tableEl(rows),
    el('div', { class: 'online-perm-btns' },
      el('button', { type: 'button', class: 'ghost', onclick: () => { store.set('onlinePerm', { ...p, use: false }); reopen(); } }, T('Zwykły pokój (jednorazowy)')),
      el('button', { type: 'button', class: 'ghost', onclick: (e) => { e.target.replaceWith(el('code', { class: 'online-key' }, `${p.code} · ${p.owner}`)); } }, T('🔑 Pokaż klucz właściciela')),
      el('button', { type: 'button', class: 'ghost danger', onclick: () => {
        if (!confirm(T('Usunąć stały pokój „{0}” razem z tabelą wyników? Tego nie da się cofnąć.', p.name))) return;
        if (roomCtl && roomCtl.ver >= 2) roomCtl.send({ unperm: p.owner }); else { store.set('onlinePerm', null); reopen(); }
      } }, T('🗑 Usuń stały pokój'))));
}
// stały pokój założony na innym urządzeniu: kod i klucz właściciela
function permKeyForm(reopen) {
  const code = el('input', { type: 'text', maxlength: '4', placeholder: T('Kod'), class: 'online-code-in' });
  const key = el('input', { type: 'text', maxlength: '40', placeholder: T('Klucz właściciela') });
  return el('form', { class: 'online-perm-form', onsubmit: (e) => {
    e.preventDefault();
    const c = window.SongsterNet.normCode(code.value);
    const k = key.value.replace(/^.*·\s*/, '').trim();
    if (c.length !== 4 || k.length < 8) return;
    store.set('onlinePerm', { code: c, owner: k, name: T('Stały pokój'), made: true, use: true });
    reopen();
  } }, code, key, el('button', { type: 'submit', class: 'ghost' }, T('Otwórz')));
}
function tableEl(rows) {
  if (!rows.length) return el('p', { class: 'muted small' }, T('Tabela wszech czasów jest jeszcze pusta – pierwsza gra ją zapełni.'));
  return el('table', { class: 'online-table' },
    el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, T('Gracz')), el('th', {}, T('Wygrane')), el('th', {}, T('Gry')), el('th', {}, T('Pkt')))),
    el('tbody', {}, rows.slice(0, 20).map(([n, r], i) => el('tr', {}, el('td', {}, i + 1), el('td', {}, n), el('td', {}, r.w), el('td', {}, r.g), el('td', {}, r.p)))));
}
// wynik gry do tabeli stałego pokoju: punkty za miejsce (tylu graczy pokonanych), wygrana – najlepszy wynik
{
  const base = leagueAfterGame;
  leagueAfterGame = function onlineLeague(results) {
    base(results);
    if (!isOnline() || !onlineServer2() || !roomCtl.ok || !roomCtl.ok.perm || results.length < 2) return;
    const best = Math.max(...results.map((r) => r.v));
    roomCtl.send({ result: results.map((r) => ({ name: r.name, pts: results.filter((x) => x.v < r.v).length, win: best > 0 && r.v === best })) });
  };
}
function onlineEndTable() {
  $$('.online-end-table').forEach((n) => n.remove());
  if (!isOnline() || !online.table || $('#screen-end').classList.contains('hidden')) return;
  const rows = Object.entries(online.table).sort((a, b) => b[1].w - a[1].w || b[1].p - a[1].p || b[1].g - a[1].g);
  $('#ranking').append(el('div', { class: 'online-end-table' }, el('h3', {}, T('🏠 Tabela wszech czasów – {0}', online.tableName || '')), tableEl(rows)));
}
const tableRows = () => Object.entries(online.table || {}).sort((a, b) => b[1].w - a[1].w || b[1].p - a[1].p || b[1].g - a[1].g)
  .slice(0, 20).map(([name, r]) => ({ name, w: r.w, g: r.g, p: r.p }));

/* ---------- wiadomości z urządzeń graczy i widzów ---------- */
function onlineMsg(msg, from) {
  if (!from) return false;
  // porównanie zegarów: urządzenie wysyła swój czas, gospodarz odsyła swój (z tego urządzenie liczy przesunięcie)
  if (msg.tsync != null) { try { from.conn.send({ tsync: msg.tsync, host: Date.now() }); } catch (e) { /* zerwane */ } return true; }
  if (msg.loaded) { from.loaded = String(msg.loaded); return true; }
  if (msg.react) { onlineReact(from.name || T('Gość'), String(msg.react)); return true; }
  if (msg.watch) {
    from.role = 'watch';
    from.name = cleanName(msg.watch);
    try { from.conn.send({ watching: from.name }); } catch (e) { /* zerwane */ }
    renderRemoteList();
    tvSync();
    onlineWatchInfo(from);
    return true;
  }
  if (msg.hint != null && from.role === 'watch') { onlineHint(from.name, msg.hint); return true; }
  // „Kto pierwszy?”: czas reakcji zmierzony na urządzeniu gracza
  if (msg.buzz != null && isOnline() && msg.rt != null) { onlineBuzz(Number(msg.buzz), Number(msg.rt)); return true; }
  // urządzenie (ponownie) połączone w trakcie piosenki – dołącza do grającej muzyki
  if (msg.hello && isOnline() && !audio.paused && state.preview && !$('#screen-game').classList.contains('hidden')) {
    const url = state.preview.url;
    setTimeout(() => {
      if (audio.paused || !state.preview || state.preview.url !== url) return;
      try { from.conn.send({ audioCmd: 'load', url }); from.conn.send({ audioCmd: 'play', url, t: audio.currentTime + 0.4, until: clipEnd(), at: Date.now() + 400, fx: onlineFx() }); } catch (e) { /* zerwane */ }
    }, 300);
  }
  if (msg.hello && msg.role === 'watch') { from.role = 'watch'; from.name = cleanName(msg.name); renderRemoteList(); tvSync(); onlineWatchInfo(from); return true; }
  return typeof onlineModeMsg === 'function' ? onlineModeMsg(msg, from) : false;
}

/* --- reakcje emoji: widoczne u wszystkich (gospodarz rozsyła) --- */
function onlineReact(who, e) {
  if (!REACTIONS.includes(e)) return;
  const now = Date.now();
  if (now - (online.lastReact.get(who) || 0) < 600) return;
  online.lastReact.set(who, now);
  showReaction(who, e);
  remoteSend({ reactFx: { who, e } });
}
function showReaction(who, e) {
  let layer = $('#react-layer');
  if (!layer) { layer = el('div', { id: 'react-layer', class: 'react-layer', 'aria-live': 'polite' }); document.body.append(layer); }
  const b = el('div', { class: 'react-pop' }, el('span', { class: 'react-e' }, e), el('small', {}, who));
  b.style.left = `${10 + Math.random() * 70}%`;
  layer.append(b);
  setTimeout(() => b.remove(), 2600);
}
function reactionBar() {
  let bar = $('#react-bar');
  const show = isOnline() && ['game', 'end', 'lobby', 'modes', 'lyrics'].some((s) => !$('#screen-' + s).classList.contains('hidden'));
  if (!show) { if (bar) bar.classList.add('hidden'); return; }
  if (!bar) {
    bar = el('div', { id: 'react-bar', class: 'react-bar' },
      el('button', { type: 'button', class: 'react-toggle', 'aria-label': T('Reakcje'), onclick: () => bar.classList.toggle('open') }, '😀'),
      el('div', { class: 'react-list' }, REACTIONS.map((e) => el('button', { type: 'button', onclick: () => onlineReact(online.me || T('Gospodarz'), e) }, e))));
    document.body.append(bar);
  }
  bar.classList.remove('hidden');
}

/* --- widzowie: odpowiedź tylko dla nich (żeby podpowiedź miała sens) i jedna podpowiedź na piosenkę --- */
function onlineWatchInfo(only) {
  if (!isOnline()) return;
  const s = state.current && !$('#screen-game').classList.contains('hidden') ? state.current : null;
  const info = s ? { watchInfo: { t: s.t, a: artistLine(s), y: s.y } } : { watchInfo: null };
  for (const r of only ? [only] : [...remotes].filter((x) => x.role === 'watch')) { try { r.conn.send(info); } catch (e) { /* zerwane */ } }
}
function onlineHint(who, text) {
  if (!isOnline() || !state.current || state.phase === 'revealed' || $('#screen-game').classList.contains('hidden')) return;
  const key = songKey(state.current);
  if (online.hintKey !== key) { online.hintKey = key; online.hints = []; }
  if (online.hints.some((x) => x.who === who)) return;
  const clean = String(text).replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!clean) return;
  online.hints.push({ who, text: clean });
  fx('place');
  renderHints();
  tvSync();
}
function currentHints() {
  if (!state.current || online.hintKey !== songKey(state.current)) return [];
  return online.hints;
}
function renderHints() {
  let box = $('#online-hints');
  const list = isOnline() && state.phase !== 'revealed' ? currentHints() : [];
  if (!list.length) { if (box) box.remove(); return; }
  if (!box) { box = el('div', { id: 'online-hints', class: 'online-hints' }); $('#mystery-status').after(box); }
  box.replaceChildren(...list.map((x) => el('p', {}, el('b', {}, T('💡 {0} (widz):', x.who)), ' ', x.text)));
}

/* ---------- stan gry dla urządzeń: tryb online, podpowiedzi, tabela stałego pokoju ---------- */
let watchKey = '';
function onlineSnap(snap) {
  if (!isOnline()) return;
  snap.online = { perm: !!(roomCtl && roomCtl.ok && roomCtl.ok.perm), table: online.table ? tableRows() : null, tableName: online.tableName,
    watchers: [...remotes].filter((r) => r.role === 'watch' && r.name).map((r) => r.name), max: MAX_PLAYERS, rec: ONLINE_RECOMMENDED };
  if (snap.screen === 'game') {
    snap.hints = currentHints();
    // wspólna chwila startu fragmentu – „Kto pierwszy?” liczy czas reakcji od początku fragmentu
    snap.clipStart = state.clipStart;
    if (online.awayNote) snap.away = online.awayNote;
  }
  const key = state.current ? songKey(state.current) : '';
  if (key !== watchKey) { watchKey = key; setTimeout(() => onlineWatchInfo(), 0); }
  renderHints();
  reactionBar();
}

/* ---------- wspólny start muzyki u wszystkich ---------- */
// audio.js: audioTargets() zwraca w grze przez internet wszystkie urządzenia graczy i widzów (to urządzenie gra też)
let syncSeq = 0;
function onlineFx() {
  // Krzywe zwierciadło: ten sam efekt u wszystkich (tempo, filtr, wspak)
  if (state.mode !== 'mirror' || state.phase !== 'listen' || !state.mirror) return null;
  const f = MIRROR_FX[state.mirror];
  const i = state.step || 0;
  return { rate: f.rate ? f.rate[i] : 1, lowpass: f.lowpass ? f.lowpass[i] : 0, rev: !!(f.reverse && f.reverse[i]) };
}
// Mikser: druga piosenka gra także na urządzeniach graczy (od tego samego miejsca, co tutaj)
function onlineMix() {
  const m = state.mashup;
  if (state.mode !== 'mashup' || state.phase !== 'listen' || !m || !m.b || !m.b.preview) return null;
  return { url: m.b.preview.url, off: m.start2 + Math.max(0, audio.currentTime - state.clipStart) };
}
function waitNote(text) {
  let n = $('#online-wait');
  if (!text) { if (n) n.remove(); return; }
  if (!n) { n = el('p', { id: 'online-wait', class: 'online-wait' }); $('#mystery-status').after(n); }
  n.textContent = text;
}
async function onlineSyncedPlay(base) {
  const seq = ++syncSeq;
  if (state.mode === 'timed' && state.timeLeft <= 0 && state.phase !== 'revealed') return undefined;
  if (state.mode === 'chain' && state.phase !== 'revealed') return undefined;
  const t = audioTargets();
  if (!t || !t.online || !state.preview) return base();
  const url = state.preview.url;
  // czekamy (najwyżej 5 s), aż fragment wczyta się u wszystkich; kto nie zdążył – dostanie go strumieniem
  const t0 = Date.now();
  const waiting = () => t.remotes.filter((r) => r.conn.open !== false && r.loaded !== url && remotes.has(r));
  while (waiting().length && Date.now() - t0 < 5000) {
    waitNote(T('⏳ Czekam, aż piosenka wczyta się u wszystkich ({0}/{1})…', t.remotes.length - waiting().length, t.remotes.length));
    await sleep(120);
    if (seq !== syncSeq) { waitNote(''); return undefined; }
  }
  waitNote('');
  if (audio.currentTime < state.clipStart || audio.currentTime >= clipEnd() - 0.2) audio.currentTime = state.phase === 'revealed' ? 0 : state.clipStart;
  // zapas czasu na dostarczenie polecenia najwolniejszemu urządzeniu
  const lag = Math.max(0, ...t.remotes.map((r) => (r.rtt == null ? 300 : r.rtt) / 2));
  const at = Date.now() + Math.min(1500, 250 + lag);
  sendAudioCmd({ audioCmd: 'play', url, t: audio.currentTime, until: clipEnd(), at, fx: onlineFx(), mix: onlineMix() });
  audio.dataset.synced = '1';
  await sleep(at - Date.now());
  if (seq !== syncSeq) { delete audio.dataset.synced; return undefined; }
  return base();
}
{
  const base = playClip;
  playClip = function onlinePlayClip() {
    if (!isOnline() || !state.preview || audio.dataset.prime || !audio.paused) return base();
    return onlineSyncedPlay(base);
  };
  // pauza i nowa piosenka anulują zaplanowany start
  const basePause = softPause;
  softPause = function onlineSoftPause(rewind) {
    if (isOnline() && audio.paused && audio.dataset.synced) { syncSeq++; delete audio.dataset.synced; waitNote(''); sendAudioCmd({ audioCmd: 'pause' }); }
    return basePause(rewind);
  };
  const baseStop = stopAudio;
  stopAudio = function onlineStopAudio() { syncSeq++; delete audio.dataset.synced; waitNote(''); return baseStop(); };
}
audio.addEventListener('playing', () => { online.playStart = performance.now(); });

/* --- „Kto pierwszy?”: zgłoszenia z czasem reakcji z urządzeń – wygrywa najkrótszy czas od początku fragmentu --- */
function onlineBuzz(i, rt) {
  const b = state.buzz;
  if (state.mode !== 'buzz' || !b || b.answering != null || b.locked.has(i) || !state.players[i] || !(rt >= 0)) return;
  if (!online.buzz) {
    const lag = Math.max(0, ...[...remotes].filter((r) => r.role === 'player' && r.rtt != null).map((r) => r.rtt / 2));
    online.buzz = { c: [], timer: setTimeout(() => {
      const w = online.buzz;
      online.buzz = null;
      w.c.sort((x, y) => x.rt - y.rt);
      buzz(w.c[0].i);
    }, Math.min(900, 150 + lag)) };
  }
  if (!online.buzz.c.some((x) => x.i === i)) online.buzz.c.push({ i, rt });
}
{
  const base = requestBuzz;
  requestBuzz = function onlineRequestBuzz(i, lag) {
    // gracz na tym urządzeniu (klawisz albo przycisk): czas od początku fragmentu u gospodarza
    if (isOnline() && !lag) { onlineBuzz(i, Math.max(0, (audio.currentTime - state.clipStart) * 1000)); return; }
    base(i, lag);
  };
}

/* ---------- dołączanie w trakcie gry i powrót po rozłączeniu ---------- */
function onlineLateJoin(name) {
  if (!isOnline() || $('#screen-game').classList.contains('hidden') || !state.players.length) return;
  if (playerIndexOf(name) >= 0) return; // powrót gracza – miejsce i punkty czekały
  if (!LATE_JOIN.includes(state.mode) || state.party || state.tour || state.coop) return; // zagra od następnej gry
  const ref = state.players[0];
  const p = { name, tokens: isMulti() ? clampInt($('#start-tokens').value, 0, MAX_TOKENS, 2) : 0, timeline: [], score: 0, lives: ref.lives, members: [], member: 0 };
  if (isTimeline()) {
    const pool = songPool();
    const s = pool[Math.floor(Math.random() * pool.length)];
    p.timeline.push({ y: s ? s.y : 1990, start: true });
  }
  state.players.push(p);
  if (state.buzzKeys) state.buzzKeys.push(freeBuzzKey(state.buzzKeys));
  if (typeof onlineModeJoin === 'function') onlineModeJoin(p);
  showReaction(name, '👋');
  remoteSend({ reactFx: { who: name, e: '👋' } });
  render();
}
// tura gracza, którego urządzenie jest rozłączone: po chwili przepada (przy kolejnych jego turach – od razu po kilku sekundach)
setInterval(() => {
  const playing = isOnline() && !$('#screen-game').classList.contains('hidden') && state.players.length && state.current
    && ['listen', 'placed'].includes(state.phase) && !ALL_AT_ONCE.includes(state.mode) && !state.lyrics;
  const p = playing ? activePlayer() : null;
  const names = p ? [p.name, answering(p)].filter(Boolean) : [];
  const away = p && names.some((n) => lobby.players.some((x) => x.name === n && x.phone)) && names.every((n) => !lobby.players.some((x) => x.name === n && x.phone) || phoneState(n) === 'off');
  for (const n of online.awaySkipped) if (phoneState(n) !== 'off') online.awaySkipped.delete(n);
  if (!away) {
    if (online.awaySince || online.awayNote) { online.awaySince = 0; online.awayNote = ''; awayNote(''); tvSync(); }
    return;
  }
  const who = answering(p) || p.name;
  if (!online.awaySince) online.awaySince = Date.now();
  const wait = online.awaySkipped.has(who) ? 5 : AWAY_WAIT;
  const left = Math.ceil(wait - (Date.now() - online.awaySince) / 1000);
  online.awayNote = T('📵 {0} jest rozłączony – jeśli nie wróci, jego tura przepadnie za {1} s.', who, Math.max(0, left));
  awayNote(online.awayNote);
  tvSync();
  if (left > 0) return;
  online.awaySince = 0;
  online.awayNote = '';
  online.awaySkipped.add(who);
  awayNote('');
  skipAwayTurn();
}, 1000);
function awayNote(text) {
  let n = $('#online-away');
  if (!text) { if (n) n.remove(); return; }
  if (!n) { n = el('p', { id: 'online-away', class: 'online-wait' }); $('#mystery-status').after(n); }
  n.textContent = text;
}
function skipAwayTurn() {
  // piosenka wraca do talii (nikt jej nie słyszał do końca), tura przechodzi dalej bez punktów
  if (state.current && state.deck && state.deck.release) state.deck.release(state.current, true);
  stopAudio();
  activePlayer().member += 1;
  state.turn = (state.turn + 1) % state.players.length;
  startTurn();
}

/* ---------- przejęcie gry: stan gry i kandydaci na serwerze ---------- */
// kolejność kandydatów: gracze z urządzeniami w kolejności listy (widzowie nie przejmują gry)
function onlineCand(force) {
  if (!isOnline() || !onlineServer2()) return;
  const order = lobby.players.map((p) => p.name);
  const ids = [...remotes].filter((r) => r.role === 'player' && r.name && r.conn.peerId)
    .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)).map((r) => r.conn.peerId);
  const key = ids.join(',');
  if (!force && key === online.cand) return;
  online.cand = key;
  roomCtl.send({ cand: ids });
}
{
  const base = renderRemoteList;
  renderRemoteList = function onlineRemoteList() { base(); onlineCand(); };
}
function onlineSaveExtra() {
  if (!isOnline()) return null;
  const p = onlinePerm();
  return { code: roomCode, host: online.me, phones: lobby.players.filter((x) => x.phone).map((x) => x.name),
    perm: p && p.use ? { code: p.code, owner: p.owner, name: p.name } : null };
}
// stan wysyłany na serwer (najwyżej co 1,5 s): w grze – zapis gry, poza grą – lobby (lista graczy, liga)
function onlineUpload(data) {
  if (!isOnline() || !onlineServer2()) return;
  online.pending = data;
  if (online.uploadTimer) return;
  online.uploadTimer = setTimeout(() => {
    online.uploadTimer = null;
    const d = online.pending;
    online.pending = null;
    // klucz właściciela stałego pokoju zostaje tylko na jego urządzeniu
    if (d && d.online && d.online.perm) d.online = { ...d.online, perm: { ...d.online.perm, owner: '' } };
    if (d && roomCtl && roomCtl.ver >= 2) roomCtl.send({ save: JSON.stringify(d) });
  }, 1500);
}
function onlineLobbySave() {
  if (!isOnline() || !onlineServer2() || !$('#screen-game').classList.contains('hidden')) return;
  if (state.party && !state.party.done && !$('#screen-end').classList.contains('hidden')) return; // zapis imprezy między minigrami
  onlineUpload({ v: 1, lobbyOnly: true, at: Date.now(), lobby: lobby.players.map((p) => p.name), league: lobby.league, online: onlineSaveExtra() });
}
{
  const base = clearSavedGame;
  clearSavedGame = function onlineClearSaved() { base(); onlineLobbySave(); };
}
// wznowienie zapisanej gry przez internet: ten sam kod pokoju (gdy grę przejął już ktoś inny – dołączamy jako gracz)
function onlineBeforeResume(d) {
  if (!d.online || !d.online.code) return;
  lobby.online = true;
  online.me = d.online.host || online.me;
  online.resuming = { code: d.online.code, me: online.me, perm: d.online.perm };
  if (d.online.perm && d.online.perm.owner) store.set('onlinePerm', { ...d.online.perm, made: true, use: true });
}
// urządzenia z telefonami: wszyscy poza graczami tego urządzenia (po przejęciu gry – także dawny gospodarz)
function onlineAfterResume(d, me) {
  if (!d.online) return;
  const local = me ? [me] : lobby.players.filter((p) => !d.online.phones.includes(p.name)).map((p) => p.name);
  for (const p of lobby.players) p.phone = !local.includes(p.name);
  if (me && !lobby.players.some((p) => p.name === me)) lobby.players.push({ name: me });
}

/* --- przejęcie gry na tym urządzeniu: index.html?takeover=KOD&me=IMIĘ (z telefonu gracza, gdy gospodarz zniknął) --- */
async function onlineTakeover(code, me) {
  const veil = el('div', { class: 'online-veil' }, el('div', {}, el('div', { class: 'big' }, '🔄'), el('p', {}, T('Gospodarz zniknął – przejmuję grę…'))));
  document.body.append(veil);
  playCtx = 'multi';
  lobby.active = true;
  lobby.online = true;
  online.me = me;
  history.replaceState(null, '', window.location.pathname);
  try {
    const res = await window.SongsterNet.host('room', (conn) => addRemote(conn, 'player'), code, { takeover: true, fixed: true, onServer: onlineServerMsg });
    let data = null;
    try { data = JSON.parse((res.ws && res.ws.ok && res.ws.ok.save) || 'null'); } catch (e) { data = null; }
    await roomReady(res);
    if (res.ws && res.ws.ok && res.ws.ok.perm) res.ws.send({ table: true });
    if (data && !data.lobbyOnly && data.fields) {
      resumeFrom(data, { takeover: me });
    } else {
      lobby.players = ((data && data.lobby) || []).map((name) => ({ name, phone: name !== me }));
      if (!lobby.players.some((p) => p.name === me)) lobby.players.unshift({ name: me });
      lobby.league = (data && data.league) || null;
      renderLobby();
      showScreen('lobby');
    }
    onlineCand(true);
  } catch (e) {
    // gospodarz wrócił albo grę przejął ktoś inny – zostajemy graczem
    joinAsPlayer(code, me);
    return;
  } finally {
    veil.remove();
  }
}
{
  const q = new URLSearchParams(window.location.search);
  if (q.get('takeover')) setTimeout(() => onlineTakeover(window.SongsterNet.normCode(q.get('takeover')), cleanName(q.get('me')) || T('Gracz')), 0);
}
// pasek reakcji przy zmianie ekranu
{
  const base = showScreen;
  showScreen = function onlineShowScreen(name) { base(name); reactionBar(); if (name === 'end') setTimeout(onlineEndTable, 0); };
}
