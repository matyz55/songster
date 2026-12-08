'use strict';
// Songster – tryb „Tak to leciało!”: piosenka gra z YouTube od początku, tekst przewija się jak w karaoke,
// a w wybranym miejscu muzyka staje – trzeba dokończyć wers (puste pola na brakujące słowa).
// Teksty z czasami wersów pobieramy w trakcie gry z lrclib.net (nie są zapisane w grze), filmy – z YouTube
// (oficjalny osadzany odtwarzacz); lista piosenek z filmem i tekstem: lyrics-catalog.js (tools/lyrics-catalog.mjs).
// Pliki js/*.js to zwykłe skrypty ładowane po kolei (index.html) – współdzielą zmienne globalne.

/* ---------- zasady: drabinka (jak w teleturnieju, serie 10–18), progi gwarantowane, koła ratunkowe ---------- */
const LY_LADDER = [500, 1000, 2000, 5000, 10000, 15000, 25000, 50000, 75000, 100000];
// po 5. piosence 10 000 zł jest gwarantowane; po 9. można zrezygnować z 75 000 zł albo grać o 100 000 zł (już bez kół)
// – pomyłka w finale daje 50 000 zł
const LY_SAFE = 4;
const LY_FINAL_MISS = 50000;
const lyGuaranteed = (stage) => (stage === 10 ? LY_FINAL_MISS : stage > LY_SAFE + 1 ? LY_LADDER[LY_SAFE] : 0);
// przerwa: cały wers, który wcześniej w piosence nie padł; z etapem rośnie liczba słów (od–do) i przerwa wypada
// dalej w piosence (ułamek długości); na ostatnich etapach przy krótkim wersie – dwa kolejne wersy
const LY_WORDS = [[3, 6], [3, 6], [3, 7], [4, 8], [4, 8], [5, 9], [5, 10], [6, 12], [6, 14], [7, 16]];
const LY_BANDS = [[0.08, 0.45], [0.08, 0.45], [0.1, 0.5], [0.2, 0.65], [0.2, 0.7], [0.25, 0.75], [0.3, 0.8], [0.4, 0.9], [0.45, 0.92], [0.5, 0.94]];
const LY_CATS = 9;
const lyMoney = (v) => T('{0} zł', v.toLocaleString(LANG === 'en' ? 'en-US' : 'pl-PL'));

/* ---------- kategorie: lyrics-cats.js (wspólne z tools/lyrics-catalog.mjs) ---------- */
const LY_THEMES = window.LY_THEMES;
const LY_SETS = window.LY_SETS;

// filmy, które na tym urządzeniu nie dały się odtworzyć (np. właściciel zablokował osadzanie) – pomijane w kolejnych grach
// jednorazowo (5.57, ponownie 5.58): filmy odrzucone dawniej samoczynnie na tym urządzeniu (brak autoodtwarzania, błąd,
// sprawdzarka) wracają do wyboru – gracz wybiera film sam; zostają odrzucone tylko te, które gracz zgłosił (błędy
// YouTube liczy teraz dziennik startów – lyDeadHere)
if (!store.get('lyBadReset2', false)) {
  const reports = store.get('lyReports', []).filter((r) => r.why !== 'autoplay');
  const keep = new Set(reports.map((r) => r.v));
  store.set('lyReports', reports);
  store.set('lyBadVideos', store.get('lyBadVideos', []).filter((id) => keep.has(id)));
  store.set('lyBadReset2', true);
}
const lyBad = () => new Set(store.get('lyBadVideos', []));
function lyMarkBad(id) {
  const list = store.get('lyBadVideos', []);
  if (!list.includes(id)) store.set('lyBadVideos', [...list, id].slice(-800));
}
// piosenki z katalogu (polskie, z tekstem i filmem) – obiekty z bazy; wpis: [[film, tekst, długość], …] – każdy film
// ma tekst dopasowany do swojej długości (dawny zapis: [film albo lista filmów, tekst, długość])
const LY_MAX_DIFF = 3; // tyle sekund może się różnić film od nagrania z tekstem (tak samo w tools/lyrics-catalog.mjs)
// język piosenek (ustawienie na ekranie trybu): „pl” – z polskim tekstem, „en” – z angielskim (zagraniczne przeboje),
// „mix” – jedne i drugie; piosenka zagraniczna w katalogu ma tekst po angielsku
const lyLangOf = (s) => (s.c === 'PL' ? 'pl' : 'en');
const lyLangCount = (lang) => window.SONGS.filter((s) => (window.LYRICS_SONGS || {})[songKey(s)] && (lang === 'mix' || lyLangOf(s) === lang)).length;
// wybór z za małą liczbą piosenek (np. katalog zagranicznych dopiero się zapełnia) – polskie
const lyLangPref = () => { const v = store.get('lyLang', 'pl'); return ['en', 'mix'].includes(v) && lyLangCount(v) >= 40 ? v : 'pl'; };
function lyCatalog() {
  const cat = window.LYRICS_SONGS || {};
  const want = lyLangPref();
  const bad = lyBad();
  const log = store.get('lyVidLog', {});
  return window.SONGS.filter((s) => cat[songKey(s)] && (want === 'mix' || lyLangOf(s) === want)).map((s) => {
    const raw = cat[songKey(s)];
    const all = typeof raw[1] === 'number' ? (Array.isArray(raw[0]) ? raw[0] : [raw[0]]).map((id) => ({ id, lr: raw[1], d: raw[2] }))
      : raw.map(([id, lr, d, , kind]) => ({ id, lr, d, ...(kind ? { kar: kind } : {}) })); // kind: „i” podkład, „k” karaoke
    // czwarta liczba (o ile jest) – przesunięcie tekstu względem filmu w sekundach (ustalone przez graczy)
    if (typeof raw[1] !== 'number') raw.forEach(([, , , off], i) => { if (off) all[i].off = off; });
    // ukryte są filmy zgłoszone albo niedostępne na YouTube; taki, który przy sprawdzaniu tylko nie ruszył w czasie,
    // zostaje do wyboru (z oznaczeniem)
    const checked = store.get('lyChecked', {});
    const vids = all.filter((v) => (!bad.has(v.id) || (checked[v.id] && checked[v.id].err === 'timeout')) && !lyDeadHere(log[v.id]));
    return { song: s, vids, yts: vids.map((v) => v.id), lr: vids.length ? vids[0].lr : 0, d: vids.length ? vids[0].d : 0 };
  }).filter((it) => it.yts.length);
}
function lyCategoryList(items) {
  const out = [];
  const byArtist = new Map();
  for (const it of items) {
    const a = mainArtist(it.song);
    if (!byArtist.has(a)) byArtist.set(a, []);
    byArtist.get(a).push(it);
  }
  for (const [a, list] of byArtist) if (list.length >= 2) out.push({ name: a, kind: 'artist', items: list });
  for (const th of LY_THEMES) out.push({ name: th.name(), kind: 'theme', items: items.filter((it) => window.lyThemeHas(th, it.song)) });
  for (const st of LY_SETS) out.push({ name: st.name(), kind: 'set', items: items.filter((it) => st.test(it.song)) });
  return out.filter((c) => c.items.length >= 2);
}
// plansza gracza: 9 kategorii po 2 piosenki (najwyżej 3 kategorie-wykonawcy); najpierw kategorie, których nie było
// w ostatnich grach na tym urządzeniu; piosenki nie powtarzają się w grze (gdy ich zabraknie – mogą się powtórzyć
// u różnych graczy)
// dwie piosenki wykonawcy: losowa ze starszej połowy i losowa z nowszej (różne lata, gdy się da)
function lyOldNew(items) {
  const byYear = shuffle(items).sort((a, b) => a.song.y - b.song.y);
  if (byYear.length < 2) return byYear;
  const half = Math.ceil(byYear.length / 2);
  const old = byYear[Math.floor(Math.random() * Math.min(half, byYear.length - 1))];
  const newer = byYear.filter((it) => it !== old && it.song.y > old.song.y);
  const pool = newer.length ? newer.slice(Math.max(0, newer.length - half)) : byYear.filter((it) => it !== old);
  return [old, pool[Math.floor(Math.random() * pool.length)]];
}
function lyMakeBoard(used) {
  const recent = new Set(store.get('lyRecentCats', []));
  const pick = (avoid) => {
    const all = lyCategoryList(lyCatalog().filter((it) => !avoid.has(songKey(it.song))));
    const fresh = shuffle(all.filter((c) => !recent.has(c.name)));
    const old = shuffle(all.filter((c) => recent.has(c.name)));
    const board = [];
    const busy = new Set();
    let artists = 0;
    for (const c of [...fresh, ...old]) {
      if (board.length >= LY_CATS) break;
      if (c.kind === 'artist' && artists >= 3) continue;
      const two = [];
      // kategoria z wykonawcą: jak w programie – starsza i nowsza piosenka (poza Męskim Graniem – to jeden projekt rok w rok)
      const span = c.kind === 'artist' && !/^m[eę]skie granie/i.test(c.name);
      const items = span ? lyOldNew(c.items.filter((it) => !busy.has(songKey(it.song)))) : shuffle(c.items);
      for (const it of items) {
        if (two.length === 2) break;
        if (busy.has(songKey(it.song))) continue;
        if (c.kind !== 'artist' && two.some((p) => mainArtist(p.song) === mainArtist(it.song))) continue;
        two.push(it);
      }
      if (two.length < 2) continue;
      two.forEach((it) => busy.add(songKey(it.song)));
      board.push({ name: c.name, kind: c.kind, songs: two, done: false });
      if (c.kind === 'artist') artists += 1;
    }
    return board;
  };
  let board = pick(used);
  if (board.length < LY_CATS) board = pick(new Set());
  if (board.length < LY_CATS) return null;
  board.forEach((c) => c.songs.forEach((it) => used.add(songKey(it.song))));
  store.set('lyRecentCats', [...board.map((c) => c.name), ...store.get('lyRecentCats', [])].filter((x, i, a) => a.indexOf(x) === i).slice(0, 40));
  return board;
}

/* ---------- tekst z czasami (LRC z lrclib.net) ---------- */
const lyLyricsCache = new Map();
const lyLyricsDone = new Map(); // teksty już pobrane – piosenka może ruszyć od razu po wyborze filmu
// pamięć obietnic – ten sam tekst pobierany raz, także gdy wczytywanie w tle jeszcze trwa; chwilowy błąd serwera
// (przeciążenie, zerwane połączenie) – jeszcze jedna próba po chwili
function lyFetchLyrics(id) {
  if (!lyLyricsCache.has(id)) {
    const get = () => fetch(`https://lrclib.net/api/get/${id}`).then((res) => {
      if (!res.ok) throw Object.assign(new Error('lrclib ' + res.status), { retry: res.status >= 500 || res.status === 429 });
      return res.json();
    });
    // serwer LRCLIB bywa przeciążony (503) – kolejne próby po 1,5 s, 3 s i 6 s, zanim uznamy, że tekstu nie ma
    const delays = window.__lrRetryMs ? [1, 2, 3].map(() => window.__lrRetryMs) : [1500, 3000, 6000];
    const attempt = (k) => get().catch((e) => {
      if (e.retry === false || k >= delays.length) throw e;
      lyRetryNote(id);
      return new Promise((r) => setTimeout(r, delays[k])).then(() => attempt(k + 1));
    });
    const p = attempt(0).then((data) => {
      const lines = lyParseLrc(data.syncedLyrics || '');
      if (lines.length < 8) throw new Error('brak tekstu');
      lyLyricsDone.set(id, lines);
      return lines;
    });
    p.catch(() => lyLyricsCache.delete(id));
    lyLyricsCache.set(id, p);
  }
  return lyLyricsCache.get(id);
}
// ponowna próba pobrania tekstu bieżącej piosenki – krótka informacja dla gracza
function lyRetryNote(id) {
  const cur = state.lyrics && state.lyrics.cur;
  if (cur && cur.lrId === id && state.phase === 'loading') lyFlash(T('Serwer z tekstami jest przeciążony – próbuję jeszcze raz…'));
}
// teksty piosenek z planszy pobierane w tle (po dwa naraz), żeby po wyborze piosenka startowała od razu
let lyPrefetchQueue = [];
let lyPrefetching = 0;
function lyPrefetch(ids) {
  lyPrefetchQueue.push(...ids.filter((id) => !lyLyricsCache.has(id) && !lyPrefetchQueue.includes(id)));
  const next = () => {
    if (lyPrefetching >= 2 || !lyPrefetchQueue.length) return;
    lyPrefetching += 1;
    lyFetchLyrics(lyPrefetchQueue.shift()).catch(() => {}).finally(() => { lyPrefetching -= 1; next(); });
    next();
  };
  next();
}
function lyParseLrc(text) {
  const out = [];
  for (const raw of text.split('\n')) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const words = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (!stamps.length || !words) continue;
    for (const m of stamps) out.push({ t: Number(m[1]) * 60 + Number(m[2]), text: words });
  }
  return out.sort((a, b) => a.t - b.t);
}
const lyWords = (text) => text.split(/\s+/).filter(Boolean);
// porównanie słów: bez wielkości liter, interpunkcji i (gdy trzeba) polskich znaków, z tolerancją jednej literówki
const lyNorm = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const lyFold = (w) => lyNorm(w).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');
function lyDist(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}
function lyWordOk(given, want) {
  const g = lyFold(given); const w = lyFold(want);
  if (!w) return true; // np. sam znak interpunkcyjny
  if (g === w) return true;
  return w.length >= 5 && lyDist(g, w) <= 1;
}

// miejsce przerwy: cały wers (same słowa, bez znaków interpunkcyjnych jako osobnych pól), który do tej pory
// nie padł w piosence; liczba słów i miejsce w piosence zależą od etapu – gdy nic nie pasuje, warunki łagodnieją
const lyKey = (text) => lyWords(text).map(lyFold).filter(Boolean).join(' ');
// wers nadaje się na zagadkę? Nie: didaskalia i zapowiedzi z koncertów („(Dzięki wielkie Poznań!)”, „Jeszcze raz!”),
// chórki w nawiasach i wykrzyknienia / onomatopeje („la la la”, „hej hej”, „uuu”, „yeah”)
const LY_TALK = /\b(dzi[eę]k\p{L}*|brawo|kochani|dobry wiecz[oó]r|dobranoc|jeszcze raz|wszyscy razem|r[eę]ce w g[oó]r[eę]|g[lł]o[sś]niej|nie s[lł]ysz[eę]|klaszcz\p{L}*|[sś]piewa(my|cie|jcie)( razem| g[lł]o[sś]no)?|pozna[nń]\p{L}*|warszaw\p{L}*|krak[oó]w\p{L}*|wroc[lł]aw\p{L}*|gda[nń]sk\p{L}*|[lł][oó]d[zź]\p{L}*|katowic\p{L}*|sopo[tc]\p{L}*|jarocin\p{L}*|szczecin\p{L}*|lublin\p{L}*|bia[lł]ystok\p{L}*|opol[eu]|toru[nń]\p{L}*)\b/iu;
const LY_INTERJ = new Set(['la', 'lala', 'nana', 'oh', 'och', 'ach', 'ah', 'aha', 'uh', 'uhu', 'ooh', 'hej', 'hey', 'jee', 'yeah', 'yeh', 'mmm', 'hmm', 'mhm',
  'dum', 'bum', 'bam', 'łaj', 'aj', 'oj', 'ej', 'eh', 'he', 'hu', 'ha', 'hi', 'ou', 'uo', 'wow', 'yo', 'ye', 'tralala', 'lalala', 'nanana', 'szubidubi', 'daba', 'dabadu']);
function lyGapLineOk(text) {
  if (/[()[\]]/.test(text) || LY_TALK.test(text)) return false;
  const ws = lyWords(text).map(lyNorm).filter(Boolean);
  // powtórzona sylaba w słowie („lalala”, „nanana”) albo przeciągnięta głoska („uuuu”, „jeeeee”) – tylko litery
  // (liczby jak „1000” czy „2000” to nie okrzyki)
  if (ws.some((w) => /(\p{L})\1\1/u.test(w) || (w.length >= 4 && /^(\p{L}{1,3})\1+$/u.test(w)))) return false;
  // to samo krótkie słowo dwa razy z rzędu („na na”, „hej hej”) albo wykrzyknienia
  if (ws.some((w, i) => i && w.length <= 3 && w === ws[i - 1])) return false;
  if (ws.filter((w) => LY_INTERJ.has(w)).length >= 1 && ws.length <= 3) return false;
  return ws.filter((w) => LY_INTERJ.has(w)).length < 2;
}
function lyPickGap(lines, stage, duration, minT = 0, lang = 'pl') {
  const other = lang === 'en' ? 'pl' : 'en';
  const dur = duration || lines[lines.length - 1].t + 5;
  const [minW, maxW] = LY_WORDS[stage - 1];
  const [from, to] = LY_BANDS[stage - 1];
  const words = (i) => lyWords(lines[i].text).filter((w) => lyNorm(w));
  const fresh = (i) => {
    const k = lyKey(lines[i].text);
    return k && !lines.slice(0, i).some((l) => { const o = lyKey(l.text); return o === k || o.includes(k); });
  };
  const build = (strict) => {
    const out = [];
    for (let i = 2; i < lines.length; i++) {
      const t = lines[i].t;
      if (t < Math.max(10, minT) || (strict >= 1 && (t / dur < from || t / dur > to))) continue;
      // tylko wersy w języku piosenki (polskie piosenki bywają z angielskim refrenem albo wtrąceniem)
      if (!fresh(i) || window.lyLineLang(lines[i].text) === other || !lyGapLineOk(lines[i].text)) continue;
      let span = [i];
      let n = words(i).length;
      // na wyższych etapach krótki wers + następny (też nowy) – razem
      if (n < minW && stage >= 8 && i + 1 < lines.length && fresh(i + 1) && window.lyLineLang(lines[i + 1].text) !== other && lyGapLineOk(lines[i + 1].text)) { span = [i, i + 1]; n += words(i + 1).length; }
      if (n < 2 || (strict >= 2 && (n < minW || n > maxW))) continue;
      out.push(span);
    }
    return out;
  };
  const cands = build(2).length ? build(2) : (build(1).length ? build(1) : build(0));
  if (!cands.length) return null;
  const span = cands[Math.floor(Math.random() * cands.length)];
  const blanks = span.flatMap((i, k) => words(i).map((w) => ({ want: w, next: k > 0 })));
  return { line: span[0], lines: span, prefix: '', blanks, pauseAt: Math.max(0, lines[span[0]].t - 0.6),
    end: lines[span[span.length - 1] + 1] ? lines[span[span.length - 1] + 1].t : lines[span[span.length - 1]].t + 4 };
}
// Sztafeta karaoke: kilka przerw w jednej piosence (każda w innej części), co najmniej kilka sekund muzyki między nimi
function lyRelayGaps(lines, duration, n, lang = 'pl') {
  const dur = duration || lines[lines.length - 1].t + 5;
  const out = [];
  for (let k = 0; k < n; k++) {
    const from = Math.max(15, out.length ? out[out.length - 1].end + 8 : 0, (dur * k) / n);
    const seg = lines.filter((l) => l.t >= from && l.t < Math.max(from + 10, (dur * (k + 1)) / n));
    if (!seg.length) continue;
    const gap = lyPickGap(lines.filter((l) => l.t < seg[seg.length - 1].t + 0.01), 3, dur, from, lang);
    if (gap && gap.pauseAt >= from) out.push(gap);
  }
  return out;
}
// „trzy wersje wersu”: dwie błędne wersje z podmienionymi słowami (z tej samej piosenki) – wielkość liter jak w oryginale
const lyCaseLike = (w, like) => (/^\p{Lu}/u.test(like) ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase());
function lyVariants(lines, gap, keep = new Set()) {
  const want = gap.blanks.map((b) => b.want);
  const pool = [...new Set(lines.flatMap((l) => lyWords(l.text)).map((w) => w.replace(/[^\p{L}\p{N}'’-]/gu, '')))]
    .filter((w) => w && !want.some((x) => lyFold(x) === lyFold(w)));
  const variants = new Set([want.join(' ')]);
  for (let tries = 0; variants.size < 3 && tries < 60; tries++) {
    const v = want.slice();
    const changes = Math.min(v.length, 1 + Math.floor(Math.random() * 2));
    for (const idx of shuffle(v.map((_, i) => i).filter((i) => !keep.has(i))).slice(0, changes)) {
      // podobna długość słowa – trudniej odróżnić
      const near = pool.filter((w) => Math.abs(w.length - lyNorm(v[idx]).length) <= 2);
      const w = (near.length ? near : pool)[Math.floor(Math.random() * (near.length || pool.length))];
      if (w) v[idx] = lyCaseLike(w, want[idx]) + (want[idx].match(/[^\p{L}\p{N}]+$/u) || [''])[0];
    }
    variants.add(v.join(' '));
  }
  return shuffle([...variants]);
}

/* ---------- odtwarzacz YouTube (IFrame Player API) ---------- */
let lyYT = null; // odtwarzacz
let lyYTReady = null;
let lyTick = null;
function lyLoadYT() {
  if (lyYTReady) return lyYTReady;
  lyYTReady = new Promise((resolve, reject) => {
    if (window.YT && window.YT.Player) { resolve(); return; }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { if (prev) prev(); resolve(); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { lyYTReady = null; reject(new Error('youtube')); };
    document.head.append(s);
  });
  return lyYTReady;
}
// Odtwarzacz YouTube. Urządzenie, na którym film nie rusza bez dotknięcia samego odtwarzacza (przeglądarka blokuje
// odtwarzanie uruchamiane skryptem – zdarzenie onAutoplayBlocked albo film stoi i nie wczytuje się), zapamiętujemy
// (lyTapPlay) – od następnej piosenki odtwarzacz ma widoczne przyciski i gracz uruchamia film ▶ na filmie.
let lyYTP = null; // obietnica gotowego odtwarzacza
const lyWantControls = () => (store.get('lyTapPlay', false) ? 1 : 0);
function lyPlayer() {
  if (!lyYTP) {
    lyYTP = lyLoadYT().then(() => new Promise((resolve) => {
      const controls = lyWantControls();
      const p = new window.YT.Player('ly-player', {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, rel: 0, controls, disablekb: 1, fs: 0, iv_load_policy: 3, cc_load_policy: 0 },
        events: {
          onReady: () => { lyYT = p; lyYT.lyControls = controls; resolve(p); },
          onStateChange: (e) => lyOnState(e.data),
          onError: (e) => lyVideoFailed(T('Film niedostępny na YouTube (kod {0})', e.data), String(e.data)),
          // przeglądarka zablokowała odtwarzanie uruchomione skryptem – gracz uruchamia film ▶ w odtwarzaczu
          onAutoplayBlocked: () => { store.set('lyTapPlay', true); lyStalled('blokada'); },
        },
      });
    }));
    lyYTP.catch(() => { lyYTP = null; });
  }
  return lyYTP;
}
// przed nową piosenką: odtwarzacz z przyciskami albo bez – zgodnie z tym, czego wymaga urządzenie
function lyPlayerRefresh() {
  if (!lyYT || lyYT.lyControls === lyWantControls()) return;
  try { if (lyYT.destroy) lyYT.destroy(); } catch (e) { /* już usunięty */ }
  lyYT = null;
  lyYTP = null;
  const box = $('#ly-stage .ly-video');
  if (box && !$('#ly-player')) box.prepend(el('div', { id: 'ly-player' }));
}
// zasady YouTube: film rusza, gdy odtwarzacz jest widoczny – przewijamy do niego (w wyglądzie bez przewijania nic się nie dzieje)
function lyShowVideo() {
  const box = $('#ly-stage .ly-video');
  if (box && box.scrollIntoView) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
// napisy YouTube nigdy nie są pokazywane (zdradzałyby tekst) – wyłączane przy każdym starcie odtwarzania i przewinięciu
function lyNoCaptions() {
  try { lyYT.unloadModule('captions'); lyYT.unloadModule('cc'); } catch (e) { /* starszy odtwarzacz */ }
  try { lyYT.setOption('captions', 'track', {}); } catch (e) { /* bez tej opcji */ }
}
// Gracz zawsze wybiera film z propozycji (miniatura, długość, czy działał na tym urządzeniu); polecany film czeka już
// w odtwarzaczu (cueVideoById), więc można też od razu dotknąć ▶ na filmie. Film, który nie rusza, nie jest odrzucany:
// gracz dotyka ▶ w odtwarzaczu, wybiera inny film albo zmienia piosenkę. Przebieg startu (działał / kod błędu / blokada /
// brak startu) jest zapisywany na tym urządzeniu i trafia do raportu ze sprawdzarki (Ustawienia).
const lyAutoplayMs = () => window.__lyAutoplayMs || 15000; // wczytuje się, ale nie gra – tyle czekamy
const lyStartMs = () => Math.min(3000, lyAutoplayMs()); // stoi w stanie „nierozpoczęty” – zwykle czeka na dotknięcie
const LY_DUR_WAIT = 10000; // inna długość filmu przy starcie (np. reklama przed filmem) – tyle czekamy na właściwą
const LY_HARD_ERR = ['100', '101', '150']; // film usunięty albo bez zgody na odtwarzanie poza YouTube
const LY_ENV_ROW = 3; // tyle różnych filmów z rzędu z takim błędem – to raczej blokada po stronie urządzenia lub sieci
// dziennik startów filmów na tym urządzeniu: { id: { ok: 1 } | { err, n: dni z błędem, d } }
function lyVidLog(id, res) {
  if (!id) return;
  const all = store.get('lyVidLog', {});
  const today = new Date().toISOString().slice(0, 10);
  const prev = all[id];
  const n = res.err ? (prev && prev.err ? (prev.n || 1) + (prev.d !== today ? 1 : 0) : 1) : undefined;
  all[id] = { ...res, ...(n ? { n } : {}), d: today };
  const keys = Object.keys(all);
  if (keys.length > 800) keys.slice(0, keys.length - 800).forEach((k) => delete all[k]);
  store.set('lyVidLog', all);
}
// film pomijany na tym urządzeniu: błąd YouTube (usunięty, bez zgody na osadzanie) w dwóch różnych dniach
const lyDeadHere = (log) => !!(log && log.err && LY_HARD_ERR.includes(log.err) && (log.n || 1) >= 2);
// błąd YouTube zapisujemy dopiero, gdy na tym urządzeniu ruszy inny film – kilka błędów z rzędu bez żadnego startu
// to raczej blokada urządzenia albo sieci (np. VPN, blokada reklam), a nie wada filmów
function lyHardFail(id, code) {
  const ly = state.lyrics;
  ly.hardRow = [...(ly.hardRow || []).filter((x) => x.id !== id), { id, code }];
  if (ly.hardRow.length >= LY_ENV_ROW) ly.envBlocked = true;
}
function lyHardCommit() {
  const ly = state.lyrics;
  if (!ly.envBlocked) (ly.hardRow || []).forEach((x) => lyVidLog(x.id, { err: x.code }));
  ly.hardRow = [];
  ly.envBlocked = false;
}
// film wczytany, ale nie gra: blokada odtwarzania albo brak startu – pokazujemy wybór (film dalej czeka w odtwarzaczu)
function lyStalled(why) {
  const ly = state.lyrics;
  const cur = ly && ly.cur;
  if (!cur || cur.started || cur.pick || !cur.videoId || !['loading', 'play'].includes(state.phase)) return;
  cur.pick = true;
  cur.stall = why;
  lyFlash(why === 'blokada' ? T('Przeglądarka nie pozwoliła włączyć filmu – dotknij ▶ na filmie albo wybierz inny.')
    : T('Film nie ruszył – dotknij ▶ na filmie albo wybierz inny.'));
  lyRender();
}
// propozycje filmów: najpierw te, które działały na tym urządzeniu, potem niesprawdzone, na końcu te, które nie ruszyły
// (dziennik startów w grze, a gdy filmu jeszcze w nim nie ma – wynik sprawdzarki z ustawień)
function lyFilmChoices(cur) {
  const log = store.get('lyVidLog', {});
  const chk = store.get('lyChecked', {});
  const info = (id) => log[id] || (chk[id] ? { ok: chk[id].ok ? 1 : 0, err: chk[id].err } : null);
  const rank = (x) => (x ? (x.ok ? 0 : 2) : 1);
  // najpierw zwykłe filmy (z wokalem) – polecany jest zwykły; wersje bez wokalu (podkład, karaoke) osobno, na końcu
  return cur.it.vids.map((v, i) => ({ ...v, i, log: info(v.id) }))
    .filter((v) => !cur.failed[v.id])
    .sort((a, b) => !!a.kar - !!b.kar || rank(a.log) - rank(b.log) || a.i - b.i);
}
// polecany film czeka w odtwarzaczu (miniatura i ▶) – dotknięcie ▶ na filmie też go wybiera
function lyCueTop() {
  const cur = state.lyrics && state.lyrics.cur;
  if (!cur || !cur.pick || cur.videoId || !lyYT || !lyYT.cueVideoById) return;
  const top = lyFilmChoices(cur)[0];
  if (!top || cur.cuedVi === top.i) return;
  cur.cuedVi = top.i;
  cur.cuedAt = Date.now();
  try { lyYT.cueVideoById({ videoId: top.id, startSeconds: 0 }); } catch (e) { cur.cuedVi = null; }
}
// wybór filmu (dotknięcie na liście albo ▶ na polecanym filmie w odtwarzaczu – fromPlayer)
function lyPickVideo(i, fromPlayer = false) {
  const ly = state.lyrics;
  const cur = ly && ly.cur;
  if (!cur || !cur.pick || !cur.it.vids[i]) return;
  const retry = cur.failed[cur.it.vids[i].id];
  if (retry) {
    delete cur.failed[cur.it.vids[i].id];
    if (retry === 'lyr') { lyLyricsCache.delete(cur.it.vids[i].lr); lyLyricsDone.delete(cur.it.vids[i].lr); }
    cur.dead = false;
  }
  // poprzedni film nie ruszył, a gracz wybrał inny – zapisujemy przyczynę
  if (cur.stall && cur.videoId && cur.it.vids[i].id !== cur.videoId) lyVidLog(cur.videoId, { err: cur.stall });
  cur.pick = false;
  cur.stall = null;
  cur.vi = i;
  cur.cuedVi = null;
  // komunikat o poprzednim filmie (np. „nie wczytał się tekst”) nie dotyczy już wybranego filmu
  ly.msg = '';
  if (!fromPlayer) lyShowVideo();
  const alt = cur.it.vids[i];
  const go = () => {
    state.phase = 'play';
    lyRender();
    if (fromPlayer) lyAdoptPlaying(); else lyLoadVideo(lyYT);
  };
  // ten sam tekst co dotąd (np. zmiana filmu w trakcie piosenki) – przerwa zostaje na swoim miejscu
  if (cur.lines && cur.gap && alt.lr === cur.lrId && lyYT) { go(); return; }
  // tekst już pobrany – piosenka rusza od razu, w tym samym dotknięciu
  const lines = lyLyricsDone.get(alt.lr);
  if (lines && lyYT) {
    if (lySetupSong(cur, lines)) go();
    else lyLyricsFailed(cur);
    return;
  }
  if (fromPlayer) { try { lyYT.pauseVideo(); } catch (e) { /* odtwarzacz niedostępny */ } }
  state.phase = 'loading';
  lyRender();
  lyStartSong();
}
// gracz uruchomił polecany film ▶ w odtwarzaczu – film już gra; minigra zaczyna od zwrotki z przerwą
function lyAdoptPlaying() {
  const cur = state.lyrics.cur;
  cur.videoId = cur.it.vids[cur.vi].id;
  cur.loadedAt = Date.now();
  cur.started = false;
  if (cur.startAt) { try { lyYT.seekTo(cur.startAt, true); } catch (e) { /* odtwarzacz niedostępny */ } }
  clearInterval(lyTick);
  lyTick = setInterval(lyOnTick, 50);
  lyOnState(1);
}
// przyczyna, dla której film nie zadziałał w tej piosence (krótko, przy miniaturze)
function lyFailLabel(why) {
  if (why === 'lyr') return T('brak tekstu – spróbuj jeszcze raz');
  if (why === 'dl') return T('inna długość niż nagranie');
  if (LY_HARD_ERR.includes(why)) return T('YouTube: niedostępny (kod {0})', why);
  return T('nie ruszył – spróbuj jeszcze raz');
}
function lyFilmsEl(cur) {
  const list = lyFilmChoices(cur);
  // filmy, które w tej piosence nie zadziałały – też do wyboru (nowa próba); film z tekstem na ekranie – nie
  const tried = cur.it.vids.map((v, i) => ({ ...v, i, why: cur.failed[v.id] })).filter((v) => v.why && v.why !== 'tekst');
  // po kłopotach z filmem: ręczna zmiana piosenki – najpierw druga z tej samej kategorii
  const trouble = cur.dead || cur.stall || Object.keys(cur.failed).length;
  const other = trouble && lyOtherFree(cur) ? cur.other : null;
  const tap = !!store.get('lyTapPlay', false);
  const film = (v, n, cls, tag) => el('button', { class: `ly-film${cls}`, style: `--i:${n}`, onclick: () => lyPickVideo(v.i), 'data-key': String(v.i + 1) },
    el('img', { src: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`, alt: '', loading: 'lazy' }),
    el('span', { class: 'ly-film-info' }, el('b', {}, T('Film {0}', v.i + 1)), el('span', { class: 'muted' }, lyClock(v.d || 0)), tag));
  return el('div', { class: 'ly-films' },
    el('p', { class: 'ly-films-title' }, !list.length ? (tried.length ? T('Filmy tej piosenki nie zadziałały – spróbuj jeszcze raz albo zmień piosenkę.') : T('Ta piosenka nie działa na tym urządzeniu.'))
      : tap ? T('Wybierz film i dotknij ▶ na filmie') : T('Wybierz film – dotknij, aby odtworzyć')),
    // lista może się przewijać sama, gdy filmów jest dużo (data-ui6-scroll – zamierzone przewijanie w wyglądzie 6.0)
    list.length || tried.length ? el('div', { class: 'ly-films-list', 'data-ui6-scroll': '' },
      ...list.flatMap((v, n) => [
        // wersje bez wokalu – pod zwykłymi filmami, z nagłówkiem (śpiewasz sam do podkładu)
        v.kar && (n === 0 || !list[n - 1].kar) ? el('p', { class: 'ly-films-sub' }, T('🎹 Bez wokalu – śpiewasz sam do podkładu')) : null,
        film(v, n, `${n === 0 ? ' top' : ''}${v.kar ? ' kar' : ''}`,
          v.id === cur.videoId && cur.stall ? el('span', { class: 'ly-film-tag bad' }, T('nie ruszył – dotknij ▶ na filmie'))
            : v.log && !v.log.ok ? el('span', { class: 'ly-film-tag bad' }, T('⚠️ wcześniej nie ruszył'))
              : v.kar ? el('span', { class: 'ly-film-tag kar' }, v.kar === 'k' ? T('karaoke – tekst na filmie') : T('podkład'))
                : v.log ? el('span', { class: 'ly-film-tag ok' }, T('✓ działał'))
                  : n === 0 ? el('span', { class: 'ly-film-tag' }, T('polecany')) : '')]),
      ...tried.map((v, n) => film(v, list.length + n, ' failed', el('span', { class: 'ly-film-tag bad' }, lyFailLabel(v.why))))) : '',
    trouble ? el('div', { class: 'ly-film-switch' },
      // druga piosenka z kategorii: krótki opis i tytuł w jednej linijce (pełna nazwa w podpowiedzi)
      other ? el('button', { class: list.length ? 'ly-film-other' : 'primary ly-film-other', onclick: () => lySwitchSong(other),
        title: `${other.song.t} — ${artistLine(other.song)}` },
      el('span', { class: 'ly-other-k' }, T('🔁 Druga piosenka z kategorii:')), el('b', { class: 'ly-other-t', 'data-ui6-trunc': '1' }, other.song.t)) : '',
      el('button', { class: 'ghost small ly-film-skip', onclick: () => lySwitchSong(null) }, T('⏭ Inna piosenka'))) : '');
}
document.addEventListener('keydown', (e) => {
  const cur = state.lyrics && state.lyrics.cur;
  if (!cur || !cur.pick || e.repeat || e.target.closest('input, textarea, select') || $('#screen-lyrics').classList.contains('hidden')) return;
  const n = Number(e.key);
  const b = n >= 1 && n <= 9 ? $(`#ly-answer .ly-film[data-key="${n}"]`) : null;
  if (b) { e.preventDefault(); b.click(); }
});
function lyStop() {
  clearInterval(lyTick);
  lyTick = null;
  try { if (lyYT && lyYT.pauseVideo) lyYT.pauseVideo(); } catch (e) { /* odtwarzacz zamknięty */ }
}

/* ---------- przebieg gry ---------- */
// state.lyrics: bieżąca piosenka i wybór na planszy; każdy gracz ma własną planszę (9 kategorii + hit za 100 000 zł)
// mini – minigra w Imprezie: każdy gracz dostaje `rounds` piosenek (od zwrotki lub refrenu z przerwą), dobra odpowiedź = 1 pkt
function startLyrics(rows, mini = null) {
  if (lyCatalog().length < 40) { if (!mini) alert(T('Za mało piosenek w katalogu trybu „Tak to leciało!”.')); return false; }
  const used = new Set();
  if (mini) {
    state.players = rows.map((r) => ({ name: r.name, score: 0, stage: 0, out: false, played: 0, board: [], lifes: { words: 0, swap: false, three: false, help: false } }));
    state.history = [];
    state.startedAt = Date.now();
    state.turn = 0;
    state.phase = 'loading';
    state.lyrics = { used, played: new Set(), cur: null, pickCat: null, hitAsk: false, msg: '', fails: 0, mini: { rounds: mini.rounds || 1, relay: !!mini.relay } };
    showScreen('lyrics');
    lyMiniNext();
    return true;
  }
  const boards = rows.map(() => lyMakeBoard(used));
  if (boards.some((b) => !b)) { alert(T('Za mało piosenek w katalogu trybu „Tak to leciało!”.')); return false; }
  state.players = rows.map((r, i) => ({ name: r.name, score: 0, stage: 0, out: false, board: boards[i], lifes: { words: 3, swap: true, three: true, help: true } }));
  state.history = [];
  state.startedAt = Date.now();
  state.phase = 'board';
  state.turn = 0;
  state.lyrics = { used, played: new Set(), cur: null, pickCat: null, hitAsk: false, msg: '', fails: 0 };
  window.track && window.track('start-gry', { tryb: 'lyrics', gra: playCtx, graczy: rows.length, jezyk: LANG });
  showScreen('lyrics');
  lyPlayer().catch(() => {}); // odtwarzacz gotowy przed wyborem piosenki
  lyRender();
  return true;
}
const lyMe = () => state.players[state.turn];
const lyActive = () => state.players.map((p, i) => i).filter((i) => !state.players[i].out);

// wybór kategorii, potem jednej z dwóch piosenek; po 9 kategoriach – hit za 100 000 zł (gram albo rezygnuję)
function lyChooseCat(ci) { state.lyrics.pickCat = ci; state.lyrics.hitAsk = false; lyRender(); }
function lyAnySong(extraAvoid = []) {
  const avoid = new Set([...state.lyrics.used, ...extraAvoid]);
  const pool = lyCatalog().filter((it) => !avoid.has(songKey(it.song)));
  return pool[Math.floor(Math.random() * pool.length)] || null;
}
function lyPlay(it, other, cat) {
  const ly = state.lyrics;
  ly.cur = { it, other, cat, vi: 0, gap: null, lines: null, given: [], text: '', revealed: new Set(), variants: null, hint: null, started: false, pick: true, failed: {} };
  ly.pickCat = null;
  ly.hitAsk = false;
  ly.used.add(songKey(it.song));
  ly.played.add(songKey(it.song));
  state.phase = 'loading';
  lyRender();
  // w tle: odtwarzacz i teksty wszystkich filmów – po wyborze filmu piosenka rusza od razu
  lyPlayerRefresh();
  lyPlayer().then(lyCueTop, () => {});
  lyPrefetch(it.vids.map((v) => v.lr));
}
function lyMiniNext() {
  const it = lyAnySong();
  if (!it) { lyEnd(); return; }
  lyPlay(it, null, T('🎤 Tak to leciało!'));
}
function lyChooseSong(ci, si) {
  const me = lyMe();
  const c = me.board[ci];
  if (!c || c.done) return;
  c.done = true;
  lyPlay(c.songs[si], c.songs[1 - si], c.name);
}
function lyPlayHit() {
  const it = lyAnySong();
  if (!it) return;
  lyPlay(it, lyAnySong([songKey(it.song)]), T('Hit za {0}', lyMoney(LY_LADDER[9])));
}
// przesunięcie tekstu względem filmu (sekundy; dodatnie – tekst później): ustawione na tym urządzeniu albo z katalogu
const LY_OFF_STEP = 0.5;
function lyOffset(cur = state.lyrics && state.lyrics.cur) {
  if (!cur || !cur.videoId) return 0;
  const own = store.get('lyOffsets', {})[cur.videoId];
  if (own != null) return own;
  const v = cur.it.vids.find((x) => x.id === cur.videoId);
  return (v && v.off) || 0;
}
// czas w nagraniu z tekstem (wersy, przerwa) odpowiadający bieżącemu miejscu w filmie
const lyNow = () => (lyYT && lyYT.getCurrentTime ? lyYT.getCurrentTime() : 0) - lyOffset();
function lyShift(dir) {
  const cur = state.lyrics && state.lyrics.cur;
  if (!cur || !cur.videoId) return;
  const all = store.get('lyOffsets', {});
  const off = Math.round((lyOffset(cur) + dir * LY_OFF_STEP) * 10) / 10;
  all[cur.videoId] = off;
  store.set('lyOffsets', all);
  lyRenderSync();
  lyRenderLyrics(lyNow());
}
function lyRenderSync() {
  const box = $('#ly-sync');
  const cur = state.lyrics && state.lyrics.cur;
  const show = !!(cur && cur.lines && ['play', 'answer', 'result'].includes(state.phase));
  box.classList.toggle('hidden', !show);
  if (!show) return;
  const off = lyOffset(cur);
  $('#ly-sync-off').textContent = off ? T('przesunięcie {0} s', `${off > 0 ? '+' : ''}${String(off).replace('.', LANG === 'en' ? '.' : ',')}`) : '';
}
// film z tekstem na ekranie (lyric video, karaoke) zdradza odpowiedź – w trakcie piosenki gra bierze inny film (od tego
// samego miejsca), a film trafia do zgłoszeń i nie pojawi się w kolejnych grach; zasady YouTube nie pozwalają zasłonić
// ani ukryć grającego odtwarzacza, więc zamiast ukrywania – zmiana filmu
function lyChangeVideo() {
  const ly = state.lyrics;
  const cur = ly && ly.cur;
  if (!cur || !cur.videoId) return;
  store.set('lyReports', [...store.get('lyReports', []), { k: songKey(cur.it.song), v: cur.videoId, l: cur.lrId, r: 'tekst', d: new Date().toISOString().slice(0, 10) }].slice(-200));
  if (state.phase !== 'play') { lyMarkBad(cur.videoId); lyFlash(T('Ten film nie pojawi się w kolejnych grach.')); lyRender(); return; }
  try { cur.startAt = Math.max(0, lyYT.getCurrentTime() - 1); } catch (e) { /* odtwarzacz niedostępny */ }
  lyVideoFailed(T('Film pokazywał tekst piosenki.'), 'tekst');
}
$('#ly-sync-video').addEventListener('click', lyChangeVideo);
$('#ly-sync-early').addEventListener('click', () => lyShift(1));
$('#ly-sync-late').addEventListener('click', () => lyShift(-1));
// tekst i przerwa dla wybranego filmu (zapasowy film może mieć inną długość – i inny tekst); false – nie da się
function lySetupSong(cur, lines) {
  const ly = state.lyrics;
  const alt = cur.it.vids[cur.vi] || cur.it.vids[0];
  cur.lrId = alt.lr;
  cur.dur = alt.d;
  cur.lines = lines;
  if (ly.mini && ly.mini.relay) {
    // sztafeta: przerwa dla każdego gracza po kolei (3–4 w piosence)
    cur.gaps = lyRelayGaps(lines, cur.dur, Math.min(4, Math.max(3, state.players.length)), lyLangOf(cur.it.song));
    if (cur.gaps.length < 2) return false;
    cur.gi = 0;
    cur.gap = cur.gaps[0];
  } else {
    // brak wersu o długości potrzebnej na tym etapie (np. same krótkie wersy) – przerwa z niższego etapu, żeby piosenka
    // i tak zagrała, zamiast odpaść
    const st = ly.mini ? 2 : lyMe().stage + 1;
    cur.gap = null;
    for (let k = st; k >= 1 && !cur.gap; k--) cur.gap = lyPickGap(lines, k, cur.dur, 0, lyLangOf(cur.it.song));
  }
  if (!cur.gap) return false;
  cur.given = cur.gap.blanks.map(() => '');
  // minigra: od początku zwrotki albo refrenu z przerwą (kilka wersów wcześniej), a nie od początku piosenki
  cur.startAt = ly.mini ? Math.max(0, lines[Math.max(0, cur.gap.line - 4)].t - 1.5 + lyOffset({ ...cur, videoId: alt.id })) : 0;
  return true;
}
async function lyStartSong() {
  const ly = state.lyrics;
  const cur = ly.cur;
  try {
    // najpierw tekst (zwykle już pobrany w tle) i miejsce przerwy – gracz widzi liczbę słów do uzupełnienia,
    // zanim piosenka ruszy; potem film od początku
    const alt = cur.it.vids[cur.vi] || cur.it.vids[0];
    const lyricsP = lyFetchLyrics(alt.lr);
    const player = await lyPlayer();
    const lines = await lyricsP;
    if (ly.cur !== cur) return;
    if (!lySetupSong(cur, lines)) throw new Error('brak miejsca na przerwę');
    state.phase = 'play';
    lyRender();
    lyLoadVideo(player);
  } catch (e) {
    if (ly.cur === cur) lyLyricsFailed(cur);
  }
}
// tekst do wybranego filmu nie wczytał się (np. przeciążony serwer z tekstami) – nie cała piosenka jest zła: filmy z tym
// samym tekstem są oznaczone (można je wybrać jeszcze raz – nowa próba), inne filmy tej piosenki zostają do wyboru
function lyLyricsFailed(cur) {
  const lr = (cur.it.vids[cur.vi] || cur.it.vids[0]).lr;
  for (const v of cur.it.vids) if (v.lr === lr) cur.failed[v.id] = 'lyr';
  lyStop();
  cur.lines = null;
  cur.gap = null;
  cur.videoId = null;
  state.phase = 'loading';
  if (!lyFilmChoices(cur).length) { lySongFailed(T('Nie udało się wczytać tekstu tej piosenki.')); return; }
  cur.pick = true;
  lyFlash(T('⚠️ Nie udało się wczytać tekstu do tego filmu – wybierz inny film albo spróbuj jeszcze raz.'));
  lyRender();
  lyCueTop();
}
// kolejny film tej piosenki (katalog może mieć kilka); niedziałający zapamiętujemy na tym urządzeniu
function lyLoadVideo(player) {
  const cur = state.lyrics.cur;
  cur.started = false;
  cur.loadedAt = Date.now();
  cur.lastState = -1;
  cur.lastStateAt = cur.loadedAt;
  cur.videoId = cur.it.vids[cur.vi].id;
  player.loadVideoById({ videoId: cur.videoId, startSeconds: cur.startAt || 0 });
  clearInterval(lyTick);
  lyTick = setInterval(lyOnTick, 50);
}
function lyVideoFailed(msg, why = '') {
  const ly = state.lyrics;
  const cur = ly && ly.cur;
  // film czekający w odtwarzaczu (polecany) jest niedostępny – oznaczamy go i proponujemy następny; błąd tuż po
  // zmianie filmu w odtwarzaczu to raczej spóźniony błąd poprzedniego filmu – pomijamy
  if (cur && !cur.videoId && cur.pick && cur.cuedVi != null && why && why !== 'tekst' && Date.now() - (cur.cuedAt || 0) > 400) {
    const v = cur.it.vids[cur.cuedVi];
    cur.failed[v.id] = why;
    if (LY_HARD_ERR.includes(why)) lyHardFail(v.id, why);
    cur.cuedVi = null;
    lyRender();
    lyCueTop();
    return;
  }
  // błąd spóźniony (poprzedni film) – nic nie gra, więc nic nie zmieniamy
  if (!cur || !cur.videoId || !['loading', 'play'].includes(state.phase)) return;
  lyStop();
  if (cur.videoId) {
    cur.failed[cur.videoId] = why || 'err';
    // film z tekstem na ekranie – pomijany na stałe; błąd YouTube – zapis dopiero, gdy ruszy inny film (lyHardCommit)
    if (why === 'tekst') lyMarkBad(cur.videoId);
    else if (LY_HARD_ERR.includes(why)) lyHardFail(cur.videoId, why);
    else lyVidLog(cur.videoId, { err: why || 'err' });
  }
  cur.started = false;
  cur.stall = null;
  cur.durOffAt = null;
  cur.videoId = null;
  if (ly.envBlocked) msg = T('YouTube nie odtwarza teraz filmów na tym urządzeniu (np. przez VPN, blokadę reklam albo sieć) – spróbuj za chwilę albo w innej sieci.');
  if (!lyFilmChoices(cur).length) { lySongFailed(msg); return; }
  cur.pick = true;
  lyFlash(ly.envBlocked ? `⚠️ ${msg}` : T('⚠️ {0} Wybierz inny film.', msg));
  lyRender();
  lyCueTop();
}
// komunikat (np. że piosenka się nie wczytała) – znika sam po kilku sekundach
let lyMsgTimer = null;
const LY_MSG_MS = 5000;
function lyFlash(msg) {
  const ly = state.lyrics;
  ly.msg = msg;
  clearTimeout(lyMsgTimer);
  lyMsgTimer = setTimeout(() => {
    if (state.lyrics !== ly || ly.msg !== msg) return;
    ly.msg = '';
    $('#ly-msg').classList.add('hidden');
    $$('#ly-answer .ly-flash').forEach((e) => e.remove());
  }, LY_MSG_MS);
}
// piosenka nie działa – druga piosenka z kategorii (bez zużycia koła), a gdy jej nie ma – inna z katalogu
// piosenka nie działa (żaden film nie ruszył albo nie ma tekstu) – gra nie zmienia jej sama: gracz wybiera inny film,
// drugą piosenkę z tej kategorii albo inną piosenkę (bez zużycia koła ratunkowego)
function lySongFailed(msg) {
  const cur = state.lyrics.cur;
  lyStop();
  cur.dead = true;
  cur.pick = true;
  lyFlash(T('⚠️ {0} Wybierz inny film albo zmień piosenkę.', msg));
  lyRender();
}
// zmiana piosenki wybrana przez gracza (null – inna piosenka z katalogu); gdy nie ma żadnej – powrót do planszy
function lySwitchSong(next) {
  const ly = state.lyrics;
  const cur = ly.cur;
  lyStop();
  // film nie ruszył – przyczyna do raportu
  if (cur.stall && cur.videoId) lyVidLog(cur.videoId, { err: cur.stall });
  ly.fails += 1;
  if (!next && ly.fails <= 8) next = lyAnySong();
  if (next) { lyPlay(next, null, cur.cat); return; }
  if (ly.mini) { lyNextTurn(); return; }
  const back = lyMe().board.find((c) => c.name === cur.cat);
  if (back) back.done = false;
  ly.cur = null;
  lyFlash(T('⚠️ Nie udało się odtworzyć piosenek z tej kategorii – wybierz inną.'));
  state.phase = 'board';
  lyRender();
}
const lyOtherFree = (cur) => !!(cur.other && !state.lyrics.played.has(songKey(cur.other.song)));
function lyOnState(s) {
  const ly = state.lyrics;
  const cur = ly && ly.cur;
  if (!cur) return;
  cur.lastState = s;
  cur.lastStateAt = Date.now();
  // gracz dotknął ▶ na polecanym filmie, zanim wybrał go z listy
  if (s === 1 && cur.pick && !cur.videoId && cur.cuedVi != null) { lyPickVideo(cur.cuedVi, true); return; }
  if (s === 1) lyNoCaptions();
  if (s === 1 && !cur.started && cur.videoId) {
    // film ruszył dopiero po dotknięciu ▶ w odtwarzaczu – to urządzenie tego wymaga (od następnej piosenki przyciski);
    // przy samym „stoi” (bez zdarzenia blokady) dopiero za drugim razem – pojedynczy przestój bywa np. reklamą
    if (cur.stall === 'blokada') store.set('lyTapPlay', true);
    else if (cur.stall === 'start') {
      const votes = store.get('lyTapVotes', 0) + 1;
      store.set('lyTapVotes', votes);
      if (votes >= 2) store.set('lyTapPlay', true);
    }
    cur.started = true;
    cur.pick = false;
    cur.stall = null;
    lyHardCommit();
    // długość filmu musi pasować do nagrania z tekstem (inaczej wersy by się rozjechały); inna długość tuż po starcie
    // bywa chwilowa (np. reklama przed filmem) – sprawdzamy jeszcze przez chwilę (lyOnTick)
    const d = lyYT.getDuration();
    if (cur.dur && d && Math.abs(d - cur.dur) > LY_MAX_DIFF + 0.5) cur.durOffAt = Date.now();
    else lyVidLog(cur.videoId, { ok: 1 });
    ly.fails = 0;
  }
  if (state.phase === 'play' || state.phase === 'result') lyRender();
}
function lyOnTick() {
  const cur = state.lyrics && state.lyrics.cur;
  if (!cur || !lyYT || !lyYT.getCurrentTime) return;
  if (state.phase === 'play' && cur.videoId && !cur.started && !cur.pick) {
    const since = Date.now() - cur.loadedAt;
    // stoi jako „nierozpoczęty” albo „gotowy” i nic się nie wczytuje – przeglądarka czeka na dotknięcie odtwarzacza
    const idle = cur.lastState === -1 || cur.lastState === 5;
    if (idle && since > lyStartMs() && Date.now() - cur.lastStateAt > lyStartMs()) { lyStalled('start'); return; }
    if (since > lyAutoplayMs()) { lyStalled('timeout'); return; }
  }
  if (cur.durOffAt && cur.started) {
    const d = lyYT.getDuration();
    if (d && Math.abs(d - cur.dur) <= LY_MAX_DIFF + 0.5) { cur.durOffAt = null; lyVidLog(cur.videoId, { ok: 1 }); }
    else if (Date.now() - cur.durOffAt > LY_DUR_WAIT) { cur.durOffAt = null; lyVideoFailed(T('Film ma inną długość niż nagranie z tekstem.'), 'dl'); return; }
  }
  const t = lyNow();
  if (state.phase === 'play' && !!$('#ly-status .ly-jump') !== lyCanJump()) lyStatusPaint();
  if (state.phase === 'play' && cur.gap && cur.started && t >= cur.gap.pauseAt) {
    lyYT.pauseVideo();
    state.phase = 'answer';
    fx('tick');
    lyRender();
    const inp = $('#ly-input');
    if (inp) inp.focus();
    return;
  }
  // po odpowiedzi: od dwóch wersów wcześniej, prawidłowy wers pojawia się słowo po słowie, a piosenka gra do końca
  // (pod filmem pasek przewijania); w sztafecie muzyka staje chwilę po wersie – za nim czeka przerwa kolejnego gracza
  if (state.phase === 'result') {
    if (!cur.revealing && t >= cur.gap.pauseAt + 0.4) { cur.revealing = true; cur.revealAt = Date.now(); lyRenderAnswer(); }
    if (lyRelayLeft() && t >= cur.resumeUntil) { lyYT.pauseVideo(); clearInterval(lyTick); lyTick = null; }
    lySeekPaint(lyYT.getCurrentTime());
  }
  lyRenderLyrics(t);
}
// wymiana piosenki: druga piosenka z tej samej kategorii (raz na grę)
function lySwap() {
  const ly = state.lyrics;
  const me = lyMe();
  if (!me.lifes.swap || !ly.cur || !ly.cur.other || ly.played.has(songKey(ly.cur.other.song))) return;
  me.lifes.swap = false;
  lyStop();
  lyFlash(T('🔁 Wymiana piosenki'));
  lyPlay(ly.cur.other, null, ly.cur.cat);
}
// trzy słowa: odsłonięcie wybranych słów (łącznie 3 na całą grę)
function lyRevealWord(i) {
  const cur = state.lyrics.cur;
  if (lyMe().lifes.words < 1 || cur.revealed.has(i) || state.phase !== 'answer') return;
  lyMe().lifes.words -= 1;
  // odsłonięte słowo trafia też do pola odpowiedzi, na swoje miejsce w wersie
  const g = lyGiven(cur);
  cur.revealed.add(i);
  g[i] = cur.gap.blanks[i].want;
  lySetText(cur, g);
  cur.picking = false;
  lyRender();
}
function lyThree() {
  const cur = state.lyrics.cur;
  if (!lyMe().lifes.three || state.phase !== 'answer') return;
  lyMe().lifes.three = false;
  cur.variants = lyVariants(cur.lines, cur.gap, cur.revealed);
  lyRender();
}
// pomoc suflera (multiplayer): wybrany gracz wpisuje podpowiedź (na swoim telefonie albo na tym urządzeniu)
function lyAskHelper(i) {
  const cur = state.lyrics.cur;
  if (!lyMe().lifes.help || state.phase !== 'answer' || i === state.turn) return;
  lyMe().lifes.help = false;
  cur.helper = i;
  cur.hint = null;
  lyRender();
  tvSync();
}
function lyHint(text, from) {
  const cur = state.lyrics && state.lyrics.cur;
  if (!cur || cur.helper == null || (from != null && from !== cur.helper)) return;
  cur.hint = String(text || '').slice(0, 200);
  cur.helper = null;
  lyRender();
  tvSync();
}
// odpowiedź: jedno pole tekstowe z całym wersem – odsłonięte słowa są w nim wpisane (koło ratunkowe dopisuje je do pola);
// odsłonięte słowo w tekście jest „kotwicą”: wpisane przed nim słowa trafiają na wcześniejsze miejsca, po nim – na dalsze.
// Działa też, gdy gracz pominie odsłonięte słowo (np. odpowiedź z telefonu albo usunięte z pola).
function lyGiven(cur) {
  const typed = lyWords(cur.text || '');
  const blanks = cur.gap.blanks;
  const out = blanks.map((b, i) => (cur.revealed.has(i) ? b.want : ''));
  let k = 0; // następne wpisane słowo
  let from = 0; // pierwsze miejsce bieżącego odcinka
  const fill = (to, words) => {
    let w = 0;
    for (let i = from; i < to; i++) if (!cur.revealed.has(i)) out[i] = words[w++] || '';
  };
  for (let r = 0; r < blanks.length; r++) {
    if (!cur.revealed.has(r)) continue;
    const j = typed.findIndex((w, idx) => idx >= k && lyWordOk(w, blanks[r].want));
    if (j < 0) continue;
    fill(r, typed.slice(k, j));
    k = j + 1;
    from = r + 1;
  }
  fill(blanks.length, typed.slice(k));
  return out;
}
// tekst pola z całego wersu (puste miejsca na końcu pomijamy)
const lySetText = (cur, words) => { cur.text = words.map((w) => w || '').join(' ').replace(/\s+/g, ' ').trim(); };
// śpiewanie: rozpoznawanie mowy przeglądarki (Chrome, Edge, Safari) – rozpoznane słowa trafiają do pola odpowiedzi.
// Niektóre przeglądarki mają ten interfejs, ale rozpoznawanie w nich nie działa (np. Brave – błąd „network”): wtedy
// komunikat, a przycisk 🎤 znika na tym urządzeniu na 30 dni; brak zgody na mikrofon i cisza – sam komunikat.
const LySpeech = window.SpeechRecognition || window.webkitSpeechRecognition;
const LY_SPEECH_OFF_MS = 30 * 86400000;
const lySpeechOk = () => !!LySpeech && Date.now() - store.get('lySpeechOffAt', 0) > LY_SPEECH_OFF_MS;
let lyRec = null; // trwające słuchanie – drugie stuknięcie 🎤 je kończy
// mikrofon w polu odpowiedzi (jak w wyszukiwarce): kapsuła, łuk i podstawka
const LY_MIC_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2.5" width="6" height="11.5" rx="3" fill="currentColor"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
function lySing() {
  if (!lySpeechOk() || state.phase !== 'answer') return;
  const cur = state.lyrics.cur;
  if (cur.listening) { if (lyRec) lyRec.stop(); return; }
  const rec = new LySpeech();
  lyRec = rec;
  rec.lang = lyLangOf(cur.it.song) === 'en' ? 'en-US' : 'pl-PL';
  rec.interimResults = false;
  rec.maxAlternatives = 3;
  cur.listening = true;
  lyRender();
  rec.onresult = (e) => {
    if (state.phase !== 'answer' || state.lyrics.cur !== cur) return;
    const alts = [...e.results[0]].map((a) => a.transcript);
    const want = cur.gap.blanks.map((b) => b.want);
    let best = null;
    for (const alt of alts) {
      const words = lyWords(alt);
      for (let s = 0; s <= Math.max(0, words.length - want.length); s++) {
        const win = words.slice(s, s + want.length);
        const score = win.filter((w, i) => want[i] && lyWordOk(w, want[i])).length;
        if (!best || score > best.score) best = { score, win };
      }
    }
    if (best) lySetText(cur, best.win);
  };
  rec.onend = () => { if (lyRec === rec) lyRec = null; cur.listening = false; lyRender(); };
  rec.onerror = (e) => {
    if (lyRec === rec) lyRec = null;
    cur.listening = false;
    const why = e && e.error;
    if (['network', 'service-not-allowed', 'language-not-supported'].includes(why)) {
      store.set('lySpeechOffAt', Date.now());
      lyFlash(T('🎤 Rozpoznawanie mowy nie działa w tej przeglądarce – wpisz słowa w pole.'));
    } else if (['not-allowed', 'audio-capture'].includes(why)) lyFlash(T('🎤 Brak dostępu do mikrofonu – zezwól na mikrofon w przeglądarce albo wpisz słowa w pole.'));
    else if (why === 'no-speech') lyFlash(T('🎤 Nic nie słychać – spróbuj jeszcze raz.'));
    lyRender();
  };
  try { rec.start(); } catch (e) { lyRec = null; cur.listening = false; lyRender(); }
}
// „Tak to leciało!” – sprawdzenie odpowiedzi
function lySubmit() {
  if (state.phase !== 'answer') return;
  const ly = state.lyrics;
  const cur = ly.cur;
  const me = lyMe();
  const inp = $('#ly-input');
  if (inp) cur.text = inp.value;
  cur.given = lyGiven(cur);
  cur.marks = cur.gap.blanks.map((b, i) => lyWordOk(cur.given[i] || '', b.want));
  const ok = cur.marks.every(Boolean);
  const stage = me.stage + 1;
  if (ly.mini) {
    if (ok) { me.score += 1; fx('good'); } else fx('bad');
  } else if (ok) {
    me.stage = stage;
    me.score = LY_LADDER[stage - 1];
    fx('good');
  } else {
    me.score = lyGuaranteed(stage);
    me.out = true;
    fx('bad');
  }
  if (stage === 10 && !ly.mini) me.out = true;
  cur.ok = ok;
  state.history.push({ song: cur.it.song, ok, note: ly.mini ? (ok ? '+1' : T('pomyłka')) : (ok ? lyMoney(me.score) : T('pomyłka')), preview: null });
  state.phase = 'result';
  // w kafelkach od razu wpisane słowa (zielone – dobrze, czerwone – źle); prawidłowy wers pojawia się w tekście karaoke,
  // gdy piosenka (cofnięta o dwa wersy) do niego dojdzie
  const back = cur.lines[Math.max(0, cur.gap.line - 2)];
  cur.revealing = true;
  cur.revealAt = Date.now();
  cur.resumeUntil = cur.gap.end + 3;
  try { lyYT.seekTo(Math.max(0, back.t - 0.5 + lyOffset()), true); lyYT.playVideo(); lyNoCaptions(); } catch (e) { /* odtwarzacz niedostępny */ }
  clearInterval(lyTick);
  lyTick = setInterval(lyOnTick, 50);
  lyRender();
}
// zła wersja piosenki albo błędy w tekście – film pomijany w kolejnych grach na tym urządzeniu, zgłoszenie zapisane;
// ponowne kliknięcie cofa zgłoszenie (a w ustawieniach można przywrócić także wcześniejsze)
function lyReport() {
  const cur = state.lyrics && state.lyrics.cur;
  if (!cur) return;
  if (cur.reported) { lyUnreport(cur.videoId); cur.reported = false; lyRender(); return; }
  cur.reported = true;
  if (cur.videoId) lyMarkBad(cur.videoId);
  store.set('lyReports', [...store.get('lyReports', []), { k: songKey(cur.it.song), v: cur.videoId, l: cur.lrId, d: new Date().toISOString().slice(0, 10) }].slice(-200));
  lyRender();
}
function lyUnreport(videoId) {
  store.set('lyBadVideos', store.get('lyBadVideos', []).filter((id) => id !== videoId));
  store.set('lyReports', store.get('lyReports', []).filter((r) => r.v !== videoId));
}
function lyRenderReports() {
  const list = store.get('lyReports', []);
  $('#ly-reports-card').classList.toggle('hidden', !list.length);
  $('#ly-reports').replaceChildren(...list.slice().reverse().map((r) => {
    const [a, t] = r.k.split('|');
    return el('li', {}, el('span', {}, el('b', {}, t), ` — ${a} `, el('span', { class: 'muted small' }, r.d)),
      el('button', { class: 'ghost small', onclick: () => { lyUnreport(r.v); lyRenderReports(); } }, T('↩ Przywróć')));
  }));
}
// rezygnacja z wygraną: przed wyborem kategorii albo przy przerwie w piosence (poza finałem – tam decyzja zapada
// przed piosenką)
const lyCanQuit = () => {
  const ly = state.lyrics; const me = lyMe();
  return !!ly && !ly.mini && me.stage > 0 && (state.phase === 'board' || (state.phase === 'answer' && me.stage < 9));
};
function lyQuit() {
  if (!lyCanQuit()) return;
  const ly = state.lyrics;
  const me = lyMe();
  const take = me.score;
  if (!confirm(T('Rezygnujesz i zabierasz {0}?', lyMoney(take)))) return;
  if (state.phase === 'answer') state.history.push({ song: ly.cur.it.song, ok: false, note: T('rezygnacja'), preview: null });
  me.score = take;
  me.out = true;
  me.quit = true;
  lyNextTurn();
}
// pasek przewijania pod filmem (po odpowiedzi): przesunięcie przewija film, a tekst karaoke idzie za nim
const lyClock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
function lySeekPaint(t) {
  const bar = $('#ly-seek-bar');
  if (!bar || bar.dataset.drag) return;
  const d = (lyYT && lyYT.getDuration && lyYT.getDuration()) || (state.lyrics.cur && state.lyrics.cur.dur) || 0;
  bar.max = String(Math.max(1, Math.round(d)));
  bar.value = String(Math.min(d, t));
  $('#ly-seek-time').textContent = `${lyClock(t)} / ${lyClock(d)}`;
}
$('#ly-seek-bar').addEventListener('input', (e) => {
  e.target.dataset.drag = '1';
  $('#ly-seek-time').textContent = `${lyClock(+e.target.value)} / ${lyClock(+e.target.max)}`;
});
$('#ly-seek-bar').addEventListener('change', (e) => {
  delete e.target.dataset.drag;
  if (state.phase !== 'result' || !lyYT) return;
  try { lyYT.seekTo(+e.target.value, true); lyYT.playVideo(); lyNoCaptions(); } catch (err) { /* odtwarzacz niedostępny */ }
  if (!lyTick) lyTick = setInterval(lyOnTick, 50);
  lyRenderLyrics(+e.target.value - lyOffset());
});
$('#ly-seek-play').addEventListener('click', () => {
  if (state.phase !== 'result' || !lyYT) return;
  try {
    if (lyYT.getPlayerState && lyYT.getPlayerState() === 1) lyYT.pauseVideo(); else { lyYT.playVideo(); lyNoCaptions(); }
  } catch (err) { /* odtwarzacz niedostępny */ }
  if (!lyTick) lyTick = setInterval(lyOnTick, 50);
});
// sztafeta: następna przerwa w tej samej piosence – odpowiada kolejny gracz, muzyka gra dalej
function lyRelayNext() {
  const cur = state.lyrics.cur;
  cur.gi += 1;
  cur.gap = cur.gaps[cur.gi];
  Object.assign(cur, { given: cur.gap.blanks.map(() => ''), text: '', revealed: new Set(), variants: null, hint: null, helper: null, marks: null, verdictAt: 0,
    ok: null, revealing: false, picking: false, reported: false });
  state.turn = (state.turn + 1) % state.players.length;
  state.phase = 'play';
  $('#ly-lines').dataset.key = '';
  try { lyYT.playVideo(); } catch (e) { /* odtwarzacz niedostępny */ }
  clearInterval(lyTick);
  lyTick = setInterval(lyOnTick, 50);
  lyRender();
}
const lyRelayLeft = () => { const ly = state.lyrics; return !!(ly && ly.mini && ly.mini.relay && ly.cur && ly.cur.gaps && ly.cur.gi < ly.cur.gaps.length - 1); };
function lyNextTurn() {
  if (lyRelayLeft()) { lyRelayNext(); return; }
  lyStop();
  const ly = state.lyrics;
  ly.cur = null;
  ly.msg = '';
  ly.pickCat = null;
  ly.hitAsk = false;
  if (ly.mini && ly.mini.relay) {
    // sztafeta: `rounds` piosenek, kolejka graczy idzie dalej
    ly.mini.songs = (ly.mini.songs || 0) + 1;
    if (ly.mini.songs >= ly.mini.rounds) { lyEnd(); return; }
    state.turn = (state.turn + 1) % state.players.length;
    lyMiniNext();
    return;
  }
  if (ly.mini) {
    lyMe().played += 1;
    if (state.players.every((p) => p.played >= ly.mini.rounds)) { lyEnd(); return; }
    state.turn = (state.turn + 1) % state.players.length;
    lyMiniNext();
    return;
  }
  const active = lyActive();
  if (!active.length) { lyEnd(); return; }
  const n = state.players.length;
  for (let k = 1; k <= n; k++) {
    const i = (state.turn + k) % n;
    if (!state.players[i].out) { state.turn = i; break; }
  }
  state.phase = 'board';
  lyRender();
}
// sztafeta: pominięcie bieżącej piosenki (np. gdy nie działa) – następna piosenka, kolejny gracz
function lySkipSong() {
  const ly = state.lyrics;
  if (!ly || !ly.mini || !ly.mini.relay || !ly.cur || state.phase === 'ended') return;
  if (!confirm(T('Pominąć tę piosenkę?'))) return;
  state.history.push({ song: ly.cur.it.song, ok: false, note: T('pominięta'), preview: null });
  ly.cur.gaps = null;
  lyNextTurn();
}
$('#btn-ly-skip-song').addEventListener('click', lySkipSong);
function lyEnd() {
  lyStop();
  if (state.mode !== 'relay') state.mode = 'lyrics';
  endGame();
}

/* ---------- widok ---------- */
function lyLadderEl(p) {
  // „here” – etap gracza (także przegrany albo wygrany na końcu) – na telefonie zwinięty pasek pokazuje tylko jego kwotę
  const here = Math.min(p.stage, LY_LADDER.length - 1);
  return el('ol', { class: 'ly-ladder', reversed: true }, LY_LADDER.slice().reverse().map((v, ri) => {
    const i = LY_LADDER.length - 1 - ri;
    const cls = [i < p.stage ? 'done' : '', i === p.stage && !p.out ? 'now' : '', i === here ? 'here' : '', i === LY_SAFE ? 'safe' : '', i === 9 ? 'top' : ''].join(' ').trim();
    return el('li', { class: cls }, el('span', {}, String(i + 1)), i === p.stage && !p.out ? el('em', { class: 'ly-stake' }, T('gramy o')) : '', el('b', {}, lyMoney(v)));
  }));
}
// koła ratunkowe – w finale (hit za 100 000 zł) znikają
function lyLifesEl(p) {
  if (p.stage >= 9) return null;
  const multi = state.players.length > 1;
  return el('div', { class: 'ly-lifes' },
    el('span', { class: p.lifes.words ? '' : 'used' }, T('🔤 Trzy słowa: {0}', p.lifes.words)),
    el('span', { class: p.lifes.swap ? '' : 'used' }, T('🔁 Wymiana piosenki')),
    el('span', { class: p.lifes.three ? '' : 'used' }, T('🎯 Trzy wersje wersu')),
    multi ? el('span', { class: p.lifes.help ? '' : 'used' }, T('🙋 Pomoc suflera')) : null);
}
function lyRender() {
  const ly = state.lyrics;
  if (!ly) return;
  const me = lyMe();
  const multi = state.players.length > 1;
  $('#ly-title').textContent = ly.mini && ly.mini.relay ? T('🎤 Sztafeta karaoke – śpiewa {0}', me.name)
    : multi ? T('🎤 Tak to leciało! – gra {0}', me.name) : T('🎤 Tak to leciało!');
  // pominięcie minigry (impreza, turniej) i piosenki w sztafecie
  const skipSong = !!(ly.mini && ly.mini.relay && ly.cur && ['loading', 'play', 'answer'].includes(state.phase));
  $('#btn-ly-skip-song').classList.toggle('hidden', !skipSong);
  $('#ly-skip').classList.toggle('hidden', !skipSong);
  miniSkipPaint();
  $('#ly-scores').replaceChildren(...(multi ? state.players.map((p, i) => el('span', { class: `score${i === state.turn ? ' active' : ''}${p.out ? ' out' : ''}` },
    ly.mini ? `${p.name}: ${pointsLabel(p.score)}` : `${p.name}: ${lyMoney(p.score)}${p.out ? (p.quit ? ' ✋' : ' ✖') : ''}`)) : []));
  // przy planszy: drabinka i stan kół ratunkowych; w trakcie piosenki koła są przyciskami pod tekstem
  $('#ly-ladder').classList.toggle('hidden', !!ly.mini);
  $('#ly-ladder').replaceChildren(...(ly.mini ? [] : [lyLadderEl(me), state.phase === 'board' ? lyLifesEl(me) || '' : '']));
  // na planszy komunikat nad kategoriami, w trakcie piosenki – nad źródłami (lyRenderAnswer)
  $('#ly-msg').textContent = ly.msg || '';
  $('#ly-msg').classList.toggle('hidden', !ly.msg || state.phase !== 'board');
  const board = $('#ly-board');
  const stageBox = $('#ly-stage');
  board.classList.toggle('hidden', state.phase !== 'board');
  stageBox.classList.toggle('hidden', state.phase === 'board');
  if (state.phase === 'board') {
    const hitReady = me.stage === 9;
    const items = [];
    if (ly.pickCat != null) {
      // wybrana kategoria: zamiast kafelków dwie piosenki (z rokiem wydania); innej kategorii już nie można wybrać
      const c = me.board[ly.pickCat];
      items.push(el('p', { class: 'ly-step' }, T('Etap {0} – gra o {1}. Wybierz piosenkę.', me.stage + 1, lyMoney(LY_LADDER[me.stage]))),
        el('h3', { class: 'ly-catname' }, c.name),
        el('div', { class: 'ly-songs' }, c.songs.map((it, si) => el('button', { class: 'ly-song', style: `--i:${si}`, onclick: () => lyChooseSong(ly.pickCat, si) },
          el('span', { class: 'ly-year' }, String(it.song.y)), el('b', {}, it.song.t), el('span', { class: 'muted' }, artistLine(it.song))))));
    } else {
      items.push(el('p', { class: 'ly-step' }, hitReady ? T('Został hit za {0} – grasz bez kół ratunkowych czy rezygnujesz i zabierasz {1}?', lyMoney(LY_LADDER[9]), lyMoney(me.score))
        : T('Etap {0} – gra o {1}. Wybierz kategorię.', me.stage + 1, lyMoney(LY_LADDER[me.stage]))));
      // u góry szeroki kafelek „Hit za 100 000 zł” – dostępny dopiero na końcu; pod nim 3×3 kategorie (zagrane – wyszarzone)
      items.push(el('button', { class: `ly-hit${hitReady ? ' ready' : ''}`, disabled: !hitReady, onclick: () => { ly.hitAsk = true; lyRender(); } },
        el('b', {}, T('🏆 Hit za {0}', lyMoney(LY_LADDER[9])))));
      if (ly.hitAsk && hitReady) {
        items.push(el('div', { class: 'ly-choice' },
          el('button', { class: 'primary', onclick: lyPlayHit }, T('🎤 Gram o {0}', lyMoney(LY_LADDER[9]))),
          el('button', { class: 'ghost', onclick: lyQuit }, T('✋ Rezygnuję – zabieram {0}', lyMoney(me.score)))));
      }
      items.push(el('div', { class: 'ly-cats' }, me.board.map((c, ci) => el('button', {
        class: `ly-cat${c.done ? ' done' : ''}`, style: `--i:${ci}`, disabled: c.done || hitReady, onclick: () => lyChooseCat(ci),
      }, el('b', {}, c.name)))));
      if (me.stage > 0 && !hitReady) items.push(el('button', { class: 'ghost ly-quit', onclick: lyQuit }, T('✋ Rezygnuję – zabieram {0}', lyMoney(me.score))));
    }
    // teksty wszystkich filmów z planszy (każdy film może mieć własny wariant tekstu) – pobrane w tle, zanim gracz wybierze
    lyPrefetch([...new Set(me.board.filter((c) => !c.done).flatMap((c) => c.songs.flatMap((it) => it.vids.map((v) => v.lr))))]);
    board.replaceChildren(...items);
    tvSync();
    return;
  }
  const cur = ly.cur;
  $('#ly-song').replaceChildren(...(cur ? [
    el('span', { class: 'ly-songtags' }, el('span', { class: 'ly-tag ly-cat-tag', title: cur.cat, 'data-ui6-trunc': '1' }, cur.cat), el('span', { class: 'ly-tag' }, String(cur.it.song.y)),
      // ile słów do uzupełnienia – wiadomo zaraz po wyborze piosenki (przed jej startem)
      cur.gap ? el('span', { class: 'ly-tag ly-words-tag' }, lyWordsLabel(cur.gap.blanks.length)) : ''),
    // tytuł i wykonawca – na niskim ekranie w przerwie w jednej linijce (skracane wielokropkiem, pełny napis w podpowiedzi)
    el('b', { class: 'ly-songtitle', title: cur.it.song.t, 'data-ui6-trunc': '1' }, cur.it.song.t),
    el('span', { class: 'ly-songartist', title: artistLine(cur.it.song), 'data-ui6-trunc': '1' }, artistLine(cur.it.song))] : []));
  // w trakcie piosenki bez zapowiedzi przerwy – ma być zaskoczeniem
  const seek = state.phase === 'result' && !(ly.mini && ly.mini.relay);
  $('#ly-seek').classList.toggle('hidden', !seek);
  $('#ly-seek-play').textContent = lyYT && lyYT.getPlayerState && lyYT.getPlayerState() === 1 ? '⏸' : '▶';
  lyStatusPaint();
  lyRenderLyrics(lyNow());
  lyRenderSync();
  lyRenderAnswer();
  tvSync();
}
// napis pod filmem (wczytywanie, dotknij odtwarzania) i przycisk „Przewiń do zagadki”
function lyStatusPaint() {
  const cur = state.lyrics && state.lyrics.cur;
  const text = cur && cur.pick && !cur.stall && state.phase === 'loading' ? ''
    : cur && state.phase === 'play' && cur.videoId && !cur.started && !cur.pick && store.get('lyTapPlay', false) ? T('▶ Dotknij odtwarzania na filmie.')
    : state.phase === 'loading' ? T('Wczytywanie piosenki…')
    : state.phase === 'play' && !(cur && cur.lines) ? T('Wczytywanie tekstu…') : '';
  $('#ly-status').replaceChildren(...(text ? [text] : []),
    ...(lyCanJump() ? [el('button', { type: 'button', class: 'ghost small ly-jump', onclick: lyJumpToGap }, T('⏩ Przewiń do zagadki'))] : []));
}
// przewinięcie do zagadki: piosenka przeskakuje na dwa wersy przed przerwą – bez słuchania całego początku
// (przycisk jest tylko wtedy, gdy do tego miejsca zostało jeszcze kilka sekund; raz na przerwę)
const LY_JUMP_MIN = 4;
function lyJumpAt(cur) {
  if (!cur || !cur.gap || !cur.lines) return null;
  const back = cur.lines[Math.max(0, cur.gap.line - 2)];
  return Math.max(0, Math.min(back.t - 1, cur.gap.pauseAt - 3));
}
function lyCanJump() {
  const cur = state.lyrics && state.lyrics.cur;
  if (state.phase !== 'play' || !cur || !cur.started || !cur.videoId || cur.pick || cur.jumped === cur.gap) return false;
  const at = lyJumpAt(cur);
  return at != null && lyNow() < at - LY_JUMP_MIN;
}
function lyJumpToGap() {
  if (!lyCanJump()) return;
  const cur = state.lyrics.cur;
  cur.jumped = cur.gap;
  try { lyYT.seekTo(lyJumpAt(cur) + lyOffset(), true); lyYT.playVideo(); lyNoCaptions(); } catch (e) { /* odtwarzacz niedostępny */ }
  lyStatusPaint();
  lyRenderLyrics(lyNow());
}
// „5 słów”, „2 słowa”, „1 słowo”
function lyWordsLabel(n) {
  const k = n % 10; const kk = n % 100;
  if (LANG === 'en' || n === 1) return T(n === 1 ? '✏️ {0} słowo' : '✏️ {0} słów', n);
  return k >= 2 && k <= 4 && (kk < 12 || kk > 14) ? T('✏️ {0} słowa', n) : T('✏️ {0} słów', n);
}
// karaoke: jeden wers poprzedni, bieżący i kolejne (razem LY_ROWS); na początku – pierwsze wersy, na końcu – ostatnie;
// przed odpowiedzią widać tylko wersy przed przerwą: gdy następny do pokazania byłby zagadką, tekst się już nie przewija,
// a podświetlenie schodzi niżej; dalsze wersy pojawiają się dopiero po odpowiedzi, razem z rozwiązaniem
const LY_ROWS = 5;
function lyRenderLyrics(t) {
  const cur = state.lyrics && state.lyrics.cur;
  const box = $('#ly-lines');
  if (!cur || !cur.lines || !cur.gap) { box.replaceChildren(); box.dataset.key = ''; return; }
  const hidden = state.phase === 'result' ? new Set() : new Set(cur.gap.lines);
  const until = state.phase === 'result' ? cur.lines.length : Math.min(...cur.gap.lines);
  const seq = cur.lines.map((_, i) => i).filter((i) => i < until && !hidden.has(i));
  let now = -1;
  cur.lines.forEach((l, i) => { if (l.t <= t + 0.05 && i < until && !hidden.has(i)) now = i; });
  const p = seq.indexOf(now);
  let rows;
  if (state.phase === 'answer') rows = seq.slice(Math.max(0, p - 1), p + 1); // przerwa: wers wcześniej i bieżący, dalej pola
  else {
    // tyle wierszy, ile widać (wygląd 6.0 na telefonie pokazuje mniej – --ly-rows), żeby podświetlony wers był zawsze
    // widoczny – także ostatni przed przerwą, gdy tekst stoi, a podświetlenie schodzi niżej
    const vis = parseInt(getComputedStyle(box).getPropertyValue('--ly-rows'), 10) || LY_ROWS;
    let start = p < 0 ? 0 : Math.max(0, p - (vis > 1 ? 1 : 0));
    start = Math.max(0, Math.min(start, seq.length - vis));
    rows = seq.slice(start, start + vis);
  }
  const gapSet = new Set(cur.gap.lines);
  const k = rows.map((i) => `${i}${i === now ? '*' : ''}`).join('|');
  if (box.dataset.key === k) return;
  const old = box.dataset.key ? box.dataset.key.split('|').map((x) => parseInt(x, 10)) : [];
  box.dataset.key = k;
  box.replaceChildren(...rows.map((i) => el('p', {
    class: [i === now ? 'now' : (i < now ? 'past' : 'next'), old.includes(i) ? '' : 'in', state.phase === 'result' && gapSet.has(i) ? `gapline ${cur.ok ? 'ok' : 'bad'}` : ''].join(' ').trim(),
  }, cur.lines[i].text)));
  tvSync(); // nowy wers – także na dużym ekranie i telefonach
}
function lyRenderAnswer() {
  const ly = state.lyrics;
  const cur = ly.cur;
  const box = $('#ly-answer');
  if (cur && cur.pick && ['loading', 'play'].includes(state.phase)) {
    // najpierw wyjaśnienie (np. że tekst się nie wczytał), potem wybór filmu albo zmiana piosenki
    box.replaceChildren(ly.msg ? el('p', { class: 'muted ly-flash' }, ly.msg) : '', lyFilmsEl(cur), el('p', { class: 'muted small ly-credit' }, T('Tekst: lrclib.net · Film: YouTube')));
    return;
  }
  if (!cur || !['play', 'answer', 'result'].includes(state.phase)) { box.replaceChildren(); return; }
  const me = lyMe();
  const final = !ly.mini && me.stage >= 9;
  // na samym dole – źródła tekstu i filmu
  const credit = el('p', { class: 'muted small ly-credit' }, T('Tekst: lrclib.net · Film: YouTube'));
  const flash = ly.msg ? el('p', { class: 'muted ly-flash' }, ly.msg) : '';
  if (state.phase === 'play') {
    // w trakcie śpiewania koła ratunkowe jako przyciski; odsłonięcie słowa i trzy wersje działają dopiero przy przerwie
    box.replaceChildren(ly.mini || final ? '' : lyLifeBtns(me, cur, true), flash, credit);
    return;
  }
  if (state.phase === 'result') {
    // prawidłowa odpowiedź pojawia się słowo po słowie, gdy piosenka dochodzi do tego miejsca
    // animacja odsłaniania słów tylko raz: odświeżenie widoku w jej trakcie (np. przewinięcie piosenki) ją kontynuuje,
    // a po jej końcu słowa po prostu stoją
    const since = cur.revealing ? Date.now() - cur.revealAt : 0;
    const done = cur.revealing && since > cur.gap.blanks.length * 280 + 400;
    const words = el('div', { class: `ly-reveal${done ? ' shown' : cur.revealing ? ' go' : ''}`, style: `--t0:-${since}ms` }, cur.gap.blanks.map((b, i) => el('span', {
      class: `ly-word ${cur.marks[i] ? 'ok' : 'bad'}`, style: `--i:${i}`,
    }, cur.given[i] || '—')));
    const p = lyMe();
    if (!cur.verdictAt) cur.verdictAt = Date.now();
    const verdict = el('p', { class: `verdict ${cur.ok ? 'ok' : 'bad'}${Date.now() - cur.verdictAt > 500 ? ' still' : ''}` }, ly.mini ? (cur.ok ? T('✅ Tak to leciało! +1 pkt') : T('❌ Niestety, nie tak to leciało.')) : cur.ok
      ? (p.stage === 10 ? T('🏆 Brawo! Główna nagroda: {0}!', lyMoney(p.score)) : T('✅ Tak to leciało! Masz {0}.', lyMoney(p.score)))
      : T('❌ Niestety. Wygrana: {0}.', lyMoney(p.score)));
    const last = ly.mini && ly.mini.relay ? !lyRelayLeft() && (ly.mini.songs || 0) + 1 >= ly.mini.rounds
      : ly.mini ? state.players.every((pl) => pl.played + (pl === p ? 1 : 0) >= ly.mini.rounds) : !lyActive().length;
    box.replaceChildren(words, verdict, el('div', { class: 'actions' },
      el('button', { class: 'primary', onclick: lyNextTurn }, last ? T('Koniec gry') : lyRelayLeft() ? T('Dalej – śpiewa {0}', state.players[(state.turn + 1) % state.players.length].name) : T('Dalej')),
      el('button', { class: 'ghost small', onclick: lyReport }, cur.reported ? T('↩ Cofnij zgłoszenie') : T('⚠️ Zła wersja piosenki / błędy w tekście'))),
      cur.reported ? el('p', { class: 'muted small' }, T('Zgłoszono – ten film nie wróci w kolejnych grach na tym urządzeniu.')) : '', flash, credit);
    return;
  }
  // liczba słów: kropki, które zapełniają się przy pisaniu; odsłonięte słowa widać w ich miejscu
  const given = lyGiven(cur);
  const dots = el('div', { class: 'ly-dots', 'aria-label': T('słów: {0}', cur.gap.blanks.length) }, cur.gap.blanks.map((b, i) => el('span', {
    class: `ly-dot${cur.revealed.has(i) ? ' shown' : (given[i] ? ' filled' : '')}${cur.picking && !cur.revealed.has(i) ? ' pick' : ''}`,
    style: `--i:${i}`, onclick: () => { if (cur.picking) lyRevealWord(i); },
  }, cur.revealed.has(i) ? b.want : '')));
  // długi wers przewija się w polu (data-ui6-trunc – zamierzone dla kontroli wyglądu 6.0)
  const input = el('input', { id: 'ly-input', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: cur.listening ? T('🎤 Słucham…') : T('Dokończ wers…'), 'aria-label': T('Dokończ wers'), 'data-ui6-trunc': '1' });
  input.value = cur.text || '';
  input.addEventListener('input', () => {
    cur.text = input.value;
    const g = lyGiven(cur);
    $$('#ly-blanks .ly-dot').forEach((d, i) => { if (!cur.revealed.has(i)) d.classList.toggle('filled', !!g[i]); });
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lySubmit(); } });
  // 🎤 w polu odpowiedzi (z prawej, jak w wyszukiwarce): śpiewanie zamiast pisania; stuknięcie w trakcie słuchania je kończy
  const mic = lySpeechOk() ? el('button', { type: 'button', class: `ly-sing${cur.listening ? ' on' : ''}`, 'aria-pressed': String(!!cur.listening),
    'aria-label': cur.listening ? T('🎤 Słucham…') : T('🎤 Zaśpiewaj zamiast pisać'), title: cur.listening ? T('🎤 Słucham…') : T('🎤 Zaśpiewaj zamiast pisać'), onclick: lySing }) : null;
  if (mic) mic.innerHTML = LY_MIC_SVG;
  const parts = [el('div', { id: 'ly-blanks', class: 'ly-blanks' }, el('p', { class: 'ly-count' }, T('Brakuje słów: {0}', cur.gap.blanks.length)), dots,
    el('div', { class: 'ly-field' }, input, mic))];
  if (cur.variants) {
    // odsłonięte słowa są pewne – w każdej wersji stoją na swoim miejscu (wersje różniące się tylko nimi łączą się w jedną);
    // stuknięta wersja trafia do pola odpowiedzi i zostaje podświetlona
    const fixed = (v) => lyWords(v).map((w, j) => (cur.revealed.has(j) ? cur.gap.blanks[j].want : w)).join(' ');
    const chosen = lyKey(cur.text || '');
    parts.push(el('div', { class: 'ly-variants' }, [...new Set(cur.variants.map(fixed))].map((v) => {
      const on = !!chosen && lyKey(v) === chosen;
      return el('button', { class: `ghost${on ? ' on' : ''}`, 'aria-pressed': String(on), onclick: () => { lySetText(cur, lyWords(v)); lyRender(); } }, v);
    })));
  }
  if (cur.picking) parts.push(el('p', { class: 'muted small' }, T('Stuknij kropkę – słowo w tym miejscu zostanie odsłonięte.')));
  if (cur.hint) parts.push(el('p', { class: 'ly-hint' }, T('🙋 Podpowiedź suflera: {0}', cur.hint)));
  if (cur.helper != null) parts.push(el('p', { class: 'muted' }, T('🙋 {0} wpisuje podpowiedź…', state.players[cur.helper].name)), lyHelperForm(cur.helper));
  // „Tak to leciało!” na całą szerokość, pod nim trzy koła ratunkowe, na samym dole źródła
  parts.push(el('button', { class: 'primary ly-submit', onclick: lySubmit }, T('Tak to leciało!')));
  if (!ly.mini && !final) parts.push(lyLifeBtns(me, cur, false));
  const extra = el('div', { class: 'actions ly-extra' });
  if (!ly.mini && !final && state.players.length > 1 && me.lifes.help && cur.helper == null && !cur.hint) {
    extra.append(el('span', { class: 'ly-help' }, T('🙋 Sufler:'), state.players.map((p, i) => (i === state.turn ? null
      : el('button', { class: 'ghost small', onclick: () => lyAskHelper(i) }, p.name)))));
  }
  if (lyCanQuit()) extra.append(el('button', { class: 'ghost ly-quit', onclick: lyQuit }, T('✋ Rezygnuję – zabieram {0}', lyMoney(me.score))));
  if (extra.children.length) parts.push(extra);
  parts.push(flash, credit);
  const focused = document.activeElement && document.activeElement.id === 'ly-input';
  box.replaceChildren(...parts);
  if (focused) { const i = $('#ly-input'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}
// trzy koła ratunkowe jako przyciski (w trakcie śpiewania aktywna tylko wymiana piosenki)
function lyLifeBtns(me, cur, playing) {
  const ly = state.lyrics;
  return el('div', { class: 'ly-lifebtns' },
    el('button', { class: `ghost${cur.picking ? ' on' : ''}`, disabled: playing || !me.lifes.words, onclick: () => { cur.picking = !cur.picking; lyRender(); } }, T('🔤 Odsłoń słowo ({0})', me.lifes.words)),
    el('button', { class: 'ghost', disabled: playing || !me.lifes.three || !!cur.variants, onclick: lyThree }, T('🎯 Trzy wersje wersu')),
    el('button', { class: 'ghost', disabled: !me.lifes.swap || !cur.other || ly.played.has(songKey(cur.other.song)), onclick: lySwap }, T('🔁 Wymiana piosenki')));
}
// sufler bez telefonu: podpowiedź wpisywana na tym urządzeniu (gracz podaje mu urządzenie)
function lyHelperForm(i) {
  const inp = el('input', { type: 'text', placeholder: T('Podpowiedź'), 'aria-label': T('Podpowiedź') });
  return el('form', { class: 'ly-helper', onsubmit: (e) => { e.preventDefault(); lyHint(inp.value, i); } },
    el('span', {}, T('{0}, wpisz podpowiedź:', state.players[i].name)), inp, el('button', { class: 'ghost', type: 'submit' }, T('Wyślij')));
}
// stan dla dużego ekranu i telefonów graczy
function lyrSnapshot() {
  const ly = state.lyrics;
  if (!ly) return null;
  const me = lyMe();
  const cur = ly.cur;
  const result = state.phase === 'result';
  return {
    phase: state.phase, turn: me.name, stage: me.stage, ladder: LY_LADDER, points: !!ly.mini, money: state.players.map((p) => ({ name: p.name, v: p.score, out: p.out })),
    lifes: me.lifes, cat: cur ? cur.cat : null, song: cur ? { t: cur.it.song.t, a: artistLine(cur.it.song), y: cur.it.song.y } : null,
    lines: $$('#ly-lines p').map((p) => ({ cls: p.className, text: p.textContent })),
    // ile słów do uzupełnienia w bieżącej przerwie – jak znacznik „✏️ 5 słów” u gospodarza (widoczny od startu piosenki)
    words: cur && cur.gap ? cur.gap.blanks.length : null, wordsLabel: cur && cur.gap ? lyWordsLabel(cur.gap.blanks.length) : '',
    blanks: cur && cur.gap && ['answer', 'result'].includes(state.phase) ? { prefix: '', n: cur.gap.blanks.length,
      given: result ? cur.given.map((w) => w || '—') : cur.gap.blanks.map((b, i) => (cur.revealed.has(i) ? b.want : '')), marks: result ? cur.marks : null } : null,
    helper: cur && cur.helper != null ? state.players[cur.helper].name : null,
    hint: cur ? cur.hint : null, verdict: $('#ly-answer .verdict') ? $('#ly-answer .verdict').textContent : '',
    board: state.phase === 'board' ? { cats: me.board.map((c) => ({ name: c.name, done: c.done })), hit: me.stage === 9,
      pick: ly.pickCat != null ? me.board[ly.pickCat].songs.map((it) => `${it.song.t} — ${artistLine(it.song)} (${it.song.y})`) : null } : null,
  };
}
// odpowiedź gracza z telefonu (tekst albo lista słów) i podpowiedź suflera
function lyFromPhone(msg, name) {
  const i = state.players.findIndex((p) => p.name === name);
  if (i < 0 || !state.lyrics) return;
  if (msg.lyHint != null) lyHint(msg.lyHint, i);
  if (msg.lyAnswer != null && i === state.turn && state.phase === 'answer') {
    const cur = state.lyrics.cur;
    cur.text = Array.isArray(msg.lyAnswer) ? msg.lyAnswer.join(' ') : String(msg.lyAnswer);
    lyRender();
    if (msg.lySubmit) lySubmit();
  }
}
