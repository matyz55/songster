// Katalog piosenek do trybu „Tak to leciało!” – polskie piosenki, które mają tekst z czasami wersów (LRCLIB)
// i działający film na YouTube (odtwarzany od początku do przerwy). Teksty NIE trafiają do repozytorium – gra
// pobiera je z LRCLIB w trakcie rozgrywki; katalog zawiera tylko identyfikatory i długości.
//   node tools/lyrics-catalog.mjs lrclib [n] – szuka tekstów z czasami i ich wariantów długości (tools/lyrics-data/lrclib.json)
//   node tools/lyrics-catalog.mjs karaoke    – tylko wersje bez wokalu dla piosenek z katalogu (cały limit wyszukiwań)
//   node tools/lyrics-catalog.mjs youtube    – szuka filmów (wymaga YOUTUBE_API_KEY; najpierw identyfikatory z Wikidata,
//                                              potem wyszukiwarka YouTube – limit 100 wyszukiwań dziennie)
//   node tools/lyrics-catalog.mjs wikidata   – bez klucza: tylko teledyski z Wikidata (niesprawdzone – gra sama
//                                              porównuje długość filmu w trakcie odtwarzania)
//   node tools/lyrics-catalog.mjs lang [n]   – sprawdza język tekstów już znalezionych (pole pl: udział polskich wersów)
//   node tools/lyrics-catalog.mjs build      – zapisuje lyrics-catalog.js (polskie piosenki z polskim tekstem, zagraniczne przeboje z angielskim)
// Film jest przyjmowany, gdy można go osadzić, nie jest zablokowany w Polsce, a jego długość różni się od długości
// nagrania z tekstem o najwyżej 3 s (wtedy czasy wersów pasują do filmu), a kanał jest oficjalny (OFFICIAL_LABELS niżej).
// Kolejność: najpopularniejsze piosenki.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { SONGS, SongMatch, sparql, sleep, dir } from './wd-lib.mjs';

const UA = 'SongsterTools/1.0 (https://github.com/matyz55/hitster)';
const norm = SongMatch.norm;
const clean = (t) => t.replace(/\s*[([].*?[)\]]/g, '').replace(/\s+[-–]\s+.*$/, '').trim();
// wyniki zapisywane w repozytorium (tools/lyrics-data) – kolejne uruchomienia, także w innych sesjach, kontynuują pracę
// (tylko identyfikatory i długości – bez tekstów piosenek)
const dataDir = new URL('tools/lyrics-data/', dir);
const FILES = { 'lrclib-pl.json': 'lrclib.json', 'youtube-pl.json': 'youtube.json' };
const load = (name, def) => { const f = new URL(FILES[name] || name, dataDir); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : def; };
const save = (name, v) => writeFileSync(new URL(FILES[name] || name, dataDir),
  `{\n${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}: ${JSON.stringify(v[k])}`).join(',\n')}\n}\n`);
const key = (s) => `${s.a}|${s.t}`;

// Oficjalne kanały: „… - Topic” (YouTube Music), kanały VEVO, kanał z nazwą głównego wykonawcy albo wytwórnia z tej listy
// (porównanie bez wielkości liter, polskich znaków i odstępów – fragment nazwy kanału).
const OFFICIAL_LABELS = ['Universal Music Polska', 'Sony Music Poland', 'Warner Music Poland', 'Kayax', 'Agora', 'Polskie Nagrania',
  'Mystic Production', 'Pomaton', 'Step Records', 'QueQuality', 'SBM Label', 'Asfalt Records', 'Prosto', 'My Music', 'Magic Records',
  'Fonografika', 'Tonpress', 'S.P. Records', 'MTJ Wytwórnia Muzyczna', 'Agencja Muzyczna Polskiego Radia', 'MaxFloRec'];
// Wersje, które nie nadają się do gry: z tekstem na ekranie (zdradzają odpowiedź), karaoke, covery, koncerty, remiksy
// (nie dotyczy kanałów „- Topic”, gdzie np. „(Live)” to nagranie z płyty).
const BAD_TITLE = /\b(tekst|tekstem|lyrics?|karaoke|cover|live|na zywo|koncert|remix|8d|slowed|sped up|instrumental)\b/;
const words = (t) => t.toLowerCase().replace(/ł/g, 'l').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ');
const isTopic = (ch) => / - Topic$/.test(ch);
// tytuł filmu musi zawierać tytuł piosenki (np. „Trójkąty i kwadraty” ≠ film „Małomiasteczkowy”)
const titleMatches = (v, s) => ` ${words(v.title || '')} `.includes(` ${words(clean(s.t)).trim()} `);
// kanał „X - Topic” musi być kanałem wykonawcy tej piosenki (np. „Kombi Łosowski - Topic” to późniejsze nagranie,
// a nie wersja Kombi); w innych kanałach nazwa wykonawcy musi być w nazwie kanału albo w tytule filmu
function artistMatches(v, s) {
  const artists = SongMatch.artistsOf(s).map(norm).filter((a) => a.length >= 2);
  if (isTopic(v.channel)) return artists.includes(norm(v.channel.replace(/ - Topic$/, '')));
  const where = norm(`${v.channel} ${v.title || ''}`);
  return artists.some((a) => where.includes(a));
}
function usableVideo(v, s) {
  if (!v.channel || !titleMatches(v, s) || !artistMatches(v, s)) return false;
  return isTopic(v.channel) || !BAD_TITLE.test(words(v.title || ''));
}
// wersja bez wokalu (do wyboru przed piosenką): podkład / instrumental / karaoke tej piosenki tego wykonawcy;
// bez coverów, koncertów, remiksów i lekcji gry
const KAR_TITLE = /\b(karaoke|instrumental|instrumentalna|podklad|podklad muzyczny|bez wokalu|playback|backing track)\b/;
// bez podkładów z wyciętym jednym instrumentem (gitara, perkusja, bas – wokal zostaje) i wersji w innej tonacji
const KAR_BAD = /\b(cover|live|na zywo|koncert|remix|tutorial|lekcja|nuty|chords|akordy|8d|slowed|sped up|guitar|gitar\w*|drum\w*|bass|bas|perkusj\w*|lower key|higher key|tonacj\w*|transp\w*)\b/;
// „k” – karaoke albo tekst na filmie (może zdradzić odpowiedź), „i” – sam podkład
const karKind = (v) => (/\b(karaoke|tekst\w*|slowa|lyrics?)\b/.test(words(v.title || '')) ? 'k' : 'i');
function karVideo(v, s) {
  const t = words(v.title || '');
  return !!v.channel && KAR_TITLE.test(t) && !KAR_BAD.test(t) && titleMatches(v, s) && artistMatches(v, s);
}
function officialVideo(v, s) {
  if (!v.channel) return false;
  if (isTopic(v.channel)) return true;
  if (BAD_TITLE.test(words(v.title || ''))) return false;
  const ch = norm(v.channel);
  const artist = norm(SongMatch.mainArtist(s));
  return /vevo/.test(ch) || (artist.length >= 3 && ch.includes(artist)) || OFFICIAL_LABELS.some((l) => ch.includes(norm(l)));
}
const MAX_DIFF = 3;

// kandydaci: kilkaset najpopularniejszych polskich piosenek – popularność w Spotify (p), dodatkowo nowsze piosenki (od 2015)
// i klasyki z plebiscytu Trójki „Polski Top Wszech Czasów” (tp) oraz Opola; TOP=0 – wszystkie polskie piosenki z bazy
const tagged = (s) => (s.tg || []).some((t) => ['trojka', 'opole', 'memy'].includes(t));
const TOP = process.env.TOP === undefined ? 600 : Number(process.env.TOP);
const score0 = (s) => (s.p || 0) + (s.y >= 2015 ? 10 : 0) + ((s.f || []).some((f) => f === 'tp' || f.startsWith('tp:')) ? 15 : 0)
  + ((s.tg || []).includes('opole') ? 5 : 0);
// piosenki wskazane przez właściciela gry (playlisty „Tak to leciało!”) – tools/lyrics-data/wanted.json: [„Wykonawca|Tytuł”, …];
// zawsze w kandydatach i szukane jako pierwsze
const WANTED = new Set(JSON.parse(existsSync(new URL('tools/lyrics-data/wanted.json', dir)) ? readFileSync(new URL('tools/lyrics-data/wanted.json', dir), 'utf8') : '[]'));
const wantedFirst = (s) => (WANTED.has(`${s.a}|${s.t}`) ? 1000 : 0);
// piosenki zagraniczne (wybór „angielskie” albo „mieszane” w grze): tylko bardzo popularne – popularność w Spotify
// co najmniej FOREIGN_P (ok. 640 piosenek z bazy gry); do katalogu trafiają tylko z tekstem po angielsku (EN_MIN)
const FOREIGN_P = 80;
// przeboje z list przebojów dodane bez popularności w Spotify (src „…; lista: …”, wersja 6.1) – zawsze w kandydatach,
// polskie i zagraniczne; numery jeden w Polsce (n:) najpierw
const CHART = SONGS.filter((s) => /(^|; )lista: /.test(s.src || '') && !(s.g || []).includes('klasyczna'));
const chartBonus = (s) => (/(^|; )lista: /.test(s.src || '') ? 100 + ((s.f || []).some((f) => f.startsWith('n:')) ? 50 : 0) : 0);
const FOREIGN = [...new Set([...SONGS.filter((s) => s.c !== 'PL' && (s.p || 0) >= FOREIGN_P && !(s.g || []).includes('klasyczna')),
  ...CHART.filter((s) => s.c !== 'PL')])];
const candidates = [...new Set([...SONGS.filter((s) => s.c === 'PL' && WANTED.has(`${s.a}|${s.t}`)),
  ...SONGS.filter((s) => s.c === 'PL').sort((a, b) => score0(b) - score0(a)).slice(0, TOP || Infinity), ...CHART.filter((s) => s.c === 'PL'), ...FOREIGN])]
  .sort((a, b) => wantedFirst(b) + score0(b) + chartBonus(b) - wantedFirst(a) - score0(a) - chartBonus(a));
// kategorie gry (lyrics-cats.js) – piosenki z kategorii, które w katalogu mają mało piosenek, wyszukujemy najpierw,
// żeby plansze były różnorodne (kategoria potrzebuje co najmniej 2 piosenek, a lepiej kilku na kolejne gry)
const catCtx = { window: {}, T: (x) => x };
vm.runInNewContext(readFileSync(new URL('lyrics-cats.js', dir), 'utf8'), catCtx);
const CATS = [...catCtx.window.LY_THEMES.map((c) => ({ name: c.name(), test: (s) => catCtx.window.lyThemeHas(c, s) })),
  ...catCtx.window.LY_SETS.map((c) => ({ name: c.name(), test: c.test }))];
const THIN = 6;
function thinBonus(s, have) {
  return CATS.filter((c) => c.test(s) && (have.get(c.name) || 0) < THIN).length * 25;
}
function catalogCounts(lr, yt) {
  const have = new Map();
  for (const s of candidates) if (lr[key(s)] && yt[key(s)] && yt[key(s)].id) for (const c of CATS) if (c.test(s)) have.set(c.name, (have.get(c.name) || 0) + 1);
  return have;
}

// wersy tekstu LRC (bez znaczników czasu) i udział polskich wersów (lyrics-cats.js: lyPolishShare)
const lrcTexts = (lrc) => lrc.split('\n').filter((l) => /^\[\d+:\d+/.test(l)).map((l) => l.replace(/^(\[[^\]]*\])+/, '').trim()).filter(Boolean);
const plShare = (texts) => Math.round(catCtx.window.lyPolishShare(texts) * 100) / 100;
const PL_MIN = catCtx.window.LY_PL_MIN;
// tekst angielski: co najmniej EN_MIN wersów rozpoznanych jako angielskie – rozpoznawanie zna tylko popularne słowa, więc próg jest niski; piosenki po hiszpańsku czy niemiecku mają ich mniej
const EN_MIN = 0.25;
const enShare = (texts) => Math.round(texts.filter((t) => catCtx.window.lyLineLang(t) === 'en').length / Math.max(1, texts.length) * 100) / 100;
// tekst w języku piosenki: polska – polskie wersy (PL_MIN), zagraniczna – angielskie (EN_MIN)
const langOk = (s, l) => !!l && (s.c === 'PL' ? (l.pl === undefined || l.pl >= PL_MIN) : (l.en !== undefined && l.en >= EN_MIN));
async function lrclibGet(id) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(`https://lrclib.net/api/get/${id}`, { headers: { 'User-Agent': UA } }).catch(() => null);
    if (res && res.status === 429) { await sleep(1000 * Number(res.headers.get('retry-after') || 30)); continue; }
    if (res && res.status === 404) return null;
    if (!res || !res.ok) { await sleep(3000 * (attempt + 1)); continue; }
    return res.json();
  }
  return undefined;
}
// język tekstów zapisanych wcześniej bez pola pl – najpierw piosenki, które mają już film (trafiają do katalogu)
async function stepLang() {
  const cache = load('lrclib-pl.json', {});
  const yt = load('youtube-pl.json', {});
  // opcjonalny limit: node tools/lyrics-catalog.mjs lang 50
  const todo = Object.keys(cache).filter((k) => cache[k] && cache[k].pl === undefined).sort((a, b) => hasVideo(yt[b]) - hasVideo(yt[a]))
    .slice(0, Number(process.argv[3]) || Infinity);
  let n = 0;
  for (const k of todo) {
    const r = await lrclibGet(cache[k].id);
    if (r && r.syncedLyrics) cache[k].pl = plShare(lrcTexts(r.syncedLyrics));
    await sleep(600);
    if (++n % 25 === 0) { save('lrclib-pl.json', cache); process.stdout.write(`\rjęzyk: ${n}/${todo.length}`); }
  }
  save('lrclib-pl.json', cache);
  const notPl = Object.entries(cache).filter(([, v]) => v && v.pl !== undefined && v.pl < PL_MIN);
  console.log(`\njęzyk sprawdzony: ${n}; teksty nie po polsku (poniżej ${PL_MIN}): ${notPl.length}`);
  for (const [k, v] of notPl) if (hasVideo(yt[k])) console.log(`  ${k} – polskich wersów ${Math.round(v.pl * 100)}%`);
}
async function lrclibSearch(s, loose = false) {
  const artist = SongMatch.mainArtist(s);
  // najpierw dokładnie (tytuł i wykonawca osobno), a gdy nic – luźniej (jedno pole q: wykonawca i tytuł razem)
  const url = loose ? `https://lrclib.net/api/search?q=${encodeURIComponent(`${artist} ${clean(s.t)}`)}`
    : `https://lrclib.net/api/search?track_name=${encodeURIComponent(clean(s.t))}&artist_name=${encodeURIComponent(artist)}`;
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } }).catch(() => null);
    // 429 – limit zapytań, 503 – serwer chwilowo przeciążony: czekamy tyle, ile prosi (retry-after)
    if (res && (res.status === 429 || res.status === 503)) { await sleep(1000 * Math.max(1, Number(res.headers.get('retry-after') || 5))); continue; }
    if (!res || !res.ok) { await sleep(3000 * (attempt + 1)); continue; }
    const rows = await res.json();
    const artists = SongMatch.artistsOf(s).map(norm);
    let ok = (Array.isArray(rows) ? rows : []).filter((r) => r.syncedLyrics && !r.instrumental && norm(clean(r.trackName)) === norm(clean(s.t))
      && artists.some((a) => norm(r.artistName).includes(a)));
    if (!ok.length) return loose ? null : lrclibSearch(s, true);
    // polska piosenka: tylko teksty po polsku, jeśli takie są (bywają wgrane tłumaczenia albo inna wersja językowa)
    const pol = ok.filter((r) => plShare(lrcTexts(r.syncedLyrics)) >= PL_MIN);
    if (s.c === 'PL' && pol.length) ok = pol;
    // zagraniczna piosenka: tekst po angielsku, jeśli taki jest
    const eng = ok.filter((r) => enShare(lrcTexts(r.syncedLyrics)) >= EN_MIN);
    if (s.c !== 'PL' && eng.length) ok = eng;
    // najczęstsza długość nagrania (różne wydania tej samej wersji) – potem najdłuższy tekst
    ok.sort((a, b) => ok.filter((x) => Math.abs(x.duration - b.duration) < 2).length - ok.filter((x) => Math.abs(x.duration - a.duration) < 2).length
      || b.syncedLyrics.length - a.syncedLyrics.length);
    const r = ok[0];
    const texts = lrcTexts(r.syncedLyrics);
    if (texts.length < 8) return null;
    // warianty: teksty dopasowane do nagrań o innej długości (np. wersja z teledysku) – film dostaje tekst o swojej długości
    const v = [];
    for (const x of ok) {
      if (lrcTexts(x.syncedLyrics).length < 8 || v.some(([, d]) => Math.abs(d - x.duration) < 1.5)) continue;
      v.push([x.id, Math.round(x.duration)]);
    }
    return { id: r.id, d: Math.round(r.duration), lines: texts.length, pl: plShare(texts), ...(s.c === 'PL' ? {} : { en: enShare(texts) }), v };
  }
  return undefined; // nie udało się zapytać – spróbujemy następnym razem
}

async function stepLrclib() {
  const cache = load('lrclib-pl.json', {});
  let n = 0;
  // także ponownie piosenki zapisane bez wariantów długości (pole v) – najpierw te, które mają już film
  const yt = load('youtube-pl.json', {});
  // opcjonalny limit zapytań: node tools/lyrics-catalog.mjs lrclib 400
  let left = Number(process.argv[3]) || Infinity;
  // piosenki bez tekstu z czasami (null) sprawdzamy ponownie co 30 dni – teksty w LRCLIB z czasem przybywają;
  // data ostatniego sprawdzenia: lrclib-none.json; teksty z małym udziałem polskich wersów – też ponownie (wybór wariantu)
  const none = load('lrclib-none.json', {});
  const today = new Date().toISOString().slice(0, 10);
  const due = (k) => !none[k] || Date.now() - Date.parse(none[k]) >= 30 * 864e5;
  for (const s of [...candidates].sort((a, b) => wantedFirst(b) - wantedFirst(a) || hasVideo(yt[key(b)]) - hasVideo(yt[key(a)]))) {
    const c = cache[key(s)];
    if (key(s) in cache && ((c === null && !due(key(s))) || (c && c.v && !(!langOk(s, c) && !c.plChecked)))) continue;
    if (left-- <= 0) break;
    const r = await lrclibSearch(s);
    if (r === null) none[key(s)] = today;
    if (r && c && !langOk(s, c)) r.plChecked = true;
    if (r !== undefined) cache[key(s)] = r;
    await sleep(1100);
    if (++n % 25 === 0) { save('lrclib-pl.json', cache); process.stdout.write(`\rLRCLIB: ${n}`); }
  }
  save('lrclib-pl.json', cache);
  save('lrclib-none.json', none);
  const found = Object.values(cache).filter(Boolean).length;
  console.log(`\nLRCLIB: sprawdzone ${Object.keys(cache).length}, z tekstem z czasami: ${found}`);
}

// YouTube Data API v3: videos.list (1 jednostka) i search.list (osobny limit 100 dziennie)
const ytKey = process.env.YOUTUBE_API_KEY;
// Piosenka bez pasującego filmu: { none: data ostatniej próby, tries: liczba prób } – kolejna próba najwcześniej po
// RETRY_DAYS dniach, najwyżej MAX_TRIES prób (dawny zapis null = jedna próba bez daty, więc druga próba od razu).
const RETRY_DAYS = 30;
const MAX_TRIES = 2;
const hasVideo = (v) => !!(v && v.id);
const retryDue = (v) => v === undefined || v === null
  || (!!v.none && v.tries < MAX_TRIES && Date.now() - Date.parse(v.none) >= RETRY_DAYS * 864e5);
const noVideo = (prev) => ({ none: new Date().toISOString().slice(0, 10), tries: (prev === null ? 1 : (prev && prev.tries) || 0) + 1 });
// zapasowe filmy: piosenka z mniej niż dwoma działającymi filmami szuka ich ponownie co RETRY_DAYS dni (altsSearched:
// data ostatniego szukania; dawne „true” – szukanie z mniejszą liczbą wyników, więc od razu ponownie)
const usableIds = (v) => (v.alts || [v.id]).filter((id) => !BAD.has(id));
const altsDue = (v) => typeof v.altsSearched !== 'string' || Date.now() - Date.parse(v.altsSearched) >= RETRY_DAYS * 864e5;
// dzienny limit search.list to 100; MAX_SEARCHES=0 – tylko ponowne sprawdzenie zapisanych filmów (bez wyszukiwań)
const MAX_SEARCHES = process.env.MAX_SEARCHES === undefined ? 95 : Number(process.env.MAX_SEARCHES);
const SEARCH_PAUSE = 2000; // przerwa między wyszukiwaniami (limit zapytań na minutę)
const isoSec = (d) => { const m = d.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) || []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0); };
// Zwraca dane albo null przy błędzie (bez wyniku – nie zapisujemy wtedy „brak filmu”).
// Limit na minutę: przerwa 60 s i ponowna próba; limit dzienny (lub limit na minutę po 2 próbach): wyjątek – koniec wyszukiwań.
let searchCalls = 0; // każde zapytanie search.list (także ponowione) liczy się do dziennego limitu
async function ytApi(path, params) {
  const url = `https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams({ ...params, key: ytKey })}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (path === 'search' && searchCalls >= MAX_SEARCHES) throw new Error('limit wyszukiwań');
    if (path === 'search') searchCalls += 1;
    const res = await fetch(url).catch(() => null);
    if (!res) { await sleep(5000); continue; }
    const data = await res.json().catch(() => null);
    if (data && !data.error) return data;
    const msg = (data && data.error && data.error.message) || `HTTP ${res.status}`;
    console.error(`YouTube API: ${msg}`);
    const perMinute = res.status === 429 || /per minute/i.test(msg);
    if (perMinute && attempt < 2) { await sleep(60000); continue; }
    if (perMinute || res.status === 403) throw new Error('limit YouTube API');
    return null;
  }
  return null;
}
async function videoInfo(ids) {
  const data = await ytApi('videos', { part: 'contentDetails,status,snippet', id: ids.join(','), maxResults: 50 });
  if (!data) return null;
  return (data.items || []).map((v) => ({
    id: v.id, d: isoSec(v.contentDetails.duration), embeddable: v.status.embeddable, title: v.snippet.title, channel: v.snippet.channelTitle,
    age: !!(v.contentDetails.contentRating && v.contentDetails.contentRating.ytRating === 'ytAgeRestricted'),
    blockedPL: !!(v.contentDetails.regionRestriction && ((v.contentDetails.regionRestriction.blocked || []).includes('PL')
      || (v.contentDetails.regionRestriction.allowed && !v.contentDetails.regionRestriction.allowed.includes('PL')))),
  }));
}
// film nadaje się do gry: osadzalny, niezablokowany w Polsce, długość jak nagranie z tekstem, właściwy tytuł;
// oficjalne kanały mają pierwszeństwo, ale zostawiamy też inne – część wytwórni blokuje odtwarzanie na innych
// stronach (czego API nie pokazuje), więc gra próbuje kolejnych filmów z listy (alts)
// tekst do filmu: wariant z LRCLIB o długości najbliższej filmowi (najwyżej MAX_DIFF s różnicy) – [id tekstu, długość]
const lrVariants = (lr) => (lr.v && lr.v.length ? lr.v : [[lr.id, lr.d]]);
function lrFor(d, lr) {
  let best = null;
  for (const [id, ld] of lrVariants(lr)) if (Math.abs(ld - d) <= MAX_DIFF && (!best || Math.abs(ld - d) < Math.abs(best[1] - d))) best = [id, ld];
  return best;
}
const fits = (v, lr, s) => v && v.embeddable && !v.blockedPL && !v.age && !!lrFor(v.d, lr) && usableVideo(v, s);
const fitsKar = (v, lr, s) => v && v.embeddable && !v.blockedPL && !v.age && !!lrFor(v.d, lr) && karVideo(v, s);
const MAX_KAR = 3;
const KAR_SEARCHES = 30; // dziennie najwyżej tyle wyszukiwań wersji bez wokalu (reszta limitu – filmy zwykłe)
const rank = (s, l) => (a, b) => (isTopic(b.channel) - isTopic(a.channel)) || (officialVideo(b, s) - officialVideo(a, s))
  || Math.abs(a.d - lrFor(a.d, l)[1]) - Math.abs(b.d - lrFor(b.d, l)[1]);
const MAX_ALTS = 5;
// zapis: film główny, zapasowe (alts) i długości wszystkich filmów (dur) – build dobiera do nich warianty tekstu
const entry = (v, src, alts, infos) => ({ id: v.id, src, channel: v.channel, title: v.title, ...(alts && alts.length > 1 ? { alts } : {}),
  dur: Object.fromEntries((infos || [v]).filter((x) => (alts || [v.id]).includes(x.id)).map((x) => [x.id, x.d])) });
// wszystkie polskie piosenki (także spoza listy kandydatów – piosenki już w katalogu zostają)
const ALL_PL = SONGS.filter((s) => s.c === 'PL');
// piosenki, które mogą być w katalogu: wszystkie polskie i bardzo popularne zagraniczne
const ALL = [...ALL_PL, ...FOREIGN];
const songByKey = new Map(ALL.map((s) => [key(s), s]));

const WD_YT = `SELECT ?songLabel ?perfLabel ?yt WHERE { ?song wdt:P1651 ?yt ; wdt:P175 ?perf .
    ?perf wdt:P27|wdt:P495 wd:Q36 . SERVICE wikibase:label { bd:serviceParam wikibase:language "pl,en". } }`;
// teledyski zagranicznych przebojów: wykonawcy z listy kandydatów, po 80 w zapytaniu (nazwa po angielsku)
async function wikidataForeignRows() {
  const artists = [...new Set(FOREIGN.map((s) => SongMatch.mainArtist(s).trim()))];
  const rows = [];
  for (let i = 0; i < artists.length; i += 80) {
    const values = artists.slice(i, i + 80).flatMap((n) => ['en', 'mul'].map((l) => `${JSON.stringify(n)}@${l}`)).join(' ');
    rows.push(...await sparql(`SELECT ?songLabel ?perfLabel ?yt WHERE { VALUES ?name { ${values} } ?perf rdfs:label ?name .
      ?song wdt:P175 ?perf ; wdt:P1651 ?yt . SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`, `yt-int-${i}`));
  }
  return rows;
}
async function wikidataVideos(lr, yt) {
  const rows = [...await sparql(WD_YT, 'yt-pl'), ...await wikidataForeignRows()];
  const wd = new Map();
  for (const s of candidates) {
    if (!langOk(s, lr[key(s)]) || hasVideo(yt[key(s)])) continue;
    const r = rows.find((x) => norm(clean(x.songLabel.value)) === norm(clean(s.t)) && SongMatch.artistsOf(s).map(norm).includes(norm(x.perfLabel.value)));
    if (r) wd.set(key(s), r.yt.value);
  }
  return wd;
}
async function stepWikidata() {
  const lr = load('lrclib-pl.json', {});
  const yt = load('youtube-pl.json', {});
  const wd = await wikidataVideos(lr, yt);
  for (const [k, id] of wd) yt[k] = { id, src: 'wikidata', unverified: true };
  save('youtube-pl.json', yt);
  console.log(`Wikidata: teledyski dla ${wd.size} piosenek z tekstem (niesprawdzone)`);
}


async function artistSearches(lr, yt, limit) {
  const done = load('artists.json', {});
  const groups = new Map();
  for (const s of candidates) {
    if (!langOk(s, lr[key(s)])) continue;
    const a = SongMatch.mainArtist(s);
    if (!groups.has(a)) groups.set(a, []);
    groups.get(a).push(s);
  }
  const missing = (list) => list.filter((s) => !hasVideo(yt[key(s)]));
  const order = [...groups].filter(([a, list]) => missing(list).length && (!done[a] || Date.now() - Date.parse(done[a].at) >= RETRY_DAYS * 864e5))
    .sort((x, y) => missing(y[1]).reduce((n, s) => n + 10 + (s.p || 0) + chartBonus(s), 0) - missing(x[1]).reduce((n, s) => n + 10 + (s.p || 0) + chartBonus(s), 0));
  let found = 0;
  let searches = 0;
  for (const [artist, list] of order) {
    if (searches >= limit || searchCalls >= MAX_SEARCHES) break;
    if (searchCalls) await sleep(SEARCH_PAUSE);
    const data = await ytApi('search', { part: 'id', type: 'video', maxResults: 50, q: artist, regionCode: 'PL', videoEmbeddable: 'true', videoSyndicated: 'true' });
    searches += 1;
    if (!data) continue;
    const ids = (data.items || []).map((x) => x.id.videoId).filter(Boolean);
    const vids = ids.length ? await videoInfo(ids) : [];
    if (!vids) continue;
    let n = 0;
    for (const s of list) {
      const l = lr[key(s)];
      const ok = vids.filter((v) => fits(v, l, s)).sort(rank(s, l));
      if (!ok.length) continue;
      const prev = yt[key(s)];
      if (hasVideo(prev)) {
        // zapasowe filmy dla piosenki, która już ma film
        const all = [...new Set([...(prev.alts || [prev.id]), ...ok.map((v) => v.id)])].slice(0, MAX_ALTS);
        yt[key(s)] = { ...prev, ...(all.length > 1 ? { alts: all } : {}), dur: { ...(prev.dur || {}), ...Object.fromEntries(ok.map((v) => [v.id, v.d])) } };
      } else { yt[key(s)] = entry(ok[0], 'artist', ok.slice(0, MAX_ALTS).map((v) => v.id), ok); n += 1; }
    }
    found += n;
    done[artist] = { at: new Date().toISOString().slice(0, 10), found: n };
    save('youtube-pl.json', yt);
    save('artists.json', done);
    console.log(`  ${artist}: nowe piosenki z filmem ${n} (bez filmu było ${missing(list).length + n})`);
  }
  console.log(`Wyszukiwanie po wykonawcach: ${searches} zapytań, nowe piosenki z filmem: ${found}`);
}

// karOnly (krok „karaoke”): bez szukania nowych piosenek i filmów zapasowych – cały dzienny limit wyszukiwań na wersje
// bez wokalu dla piosenek, które są już w katalogu (najpierw polskie); zapisane filmy są sprawdzane jak zwykle
// altsOnly (krok „alts”): tylko zapasowe zwykłe filmy dla piosenek z mniej niż dwoma działającymi filmami – bez nowych
// piosenek, bez wyszukiwania po wykonawcach i bez wersji bez wokalu
async function stepYoutube({ karOnly = false, altsOnly = false } = {}) {
  if (!ytKey) { console.error('Brak zmiennej YOUTUBE_API_KEY – patrz README (Tak to leciało!).'); process.exit(1); }
  const lr = load('lrclib-pl.json', {});
  const yt = load('youtube-pl.json', {});
  // 0) wcześniej przyjęte bez sprawdzenia (krok wikidata) – sprawdzamy jak pozostałe
  for (const k of Object.keys(yt)) if (yt[k] && yt[k].unverified) delete yt[k];
  // 1) teledyski z Wikidata (P1651) – sprawdzenie długości i dostępności kosztuje 1 jednostkę na 50 filmów
  const wd = karOnly || altsOnly ? new Map() : await wikidataVideos(lr, yt);
  const wdIds = [...new Set(wd.values())];
  const info = new Map();
  for (let i = 0; i < wdIds.length; i += 50) for (const v of await videoInfo(wdIds.slice(i, i + 50)) || []) info.set(v.id, v);
  for (const [k, id] of wd) if (fits(info.get(id), lr[k], songByKey.get(k))) yt[k] = entry(info.get(id), 'wikidata', [id], [info.get(id)]);
  save('youtube-pl.json', yt);
  // 2) ponowne sprawdzenie zapisanych filmów (1 jednostka na 50) – nieoficjalne, niedostępne lub niepasujące usuwamy,
  // żeby zostały wyszukane od nowa; pozostałym uzupełniamy kanał i tytuł
  const saved = Object.keys(yt).filter((k) => hasVideo(yt[k]) && !wd.has(k));
  const savedIds = [...new Set(saved.flatMap((k) => [...(yt[k].alts || [yt[k].id]), ...((yt[k].kar && yt[k].kar.ids) || [])]))];
  const now = new Map();
  let checked = true;
  for (let i = 0; i < savedIds.length; i += 50) {
    const vs = await videoInfo(savedIds.slice(i, i + 50));
    if (!vs) { checked = false; break; }
    for (const v of vs) now.set(v.id, v);
  }
  let removed = 0;
  if (checked) {
    for (const k of saved) {
      // zostają filmy, które nadal pasują (do któregoś wariantu tekstu); główny – pierwszy z nich
      const s = songByKey.get(k);
      const ok = s && lr[k] ? (yt[k].alts || [yt[k].id]).map((id) => now.get(id)).filter((v) => fits(v, lr[k], s)) : [];
      const karIds = yt[k].kar ? (yt[k].kar.ids || []).filter((id) => s && lr[k] && fitsKar(now.get(id), lr[k], s)) : [];
      const kar = yt[k].kar && { ...yt[k].kar, ids: karIds, kind: Object.fromEntries(karIds.map((id) => [id, karKind(now.get(id))])) };
      if (ok.length) yt[k] = { ...entry(ok[0], yt[k].src, ok.map((v) => v.id), ok), ...(yt[k].altsSearched ? { altsSearched: yt[k].altsSearched } : {}), ...(kar ? { kar } : {}) };
      else { delete yt[k]; removed += 1; }
    }
    save('youtube-pl.json', yt);
    console.log(`YouTube: sprawdzone zapisane filmy ${saved.length}, usunięte ${removed}`);
  }
  // 3) wyszukiwanie po wykonawcy: jedno zapytanie (50 filmów) obejmuje wiele piosenek tego wykonawcy – najpierw wykonawcy
  // z największą liczbą (i popularnością) piosenek z tekstem, ale bez filmu; wykonawca wraca najwcześniej po RETRY_DAYS dniach
  if (!karOnly && !altsOnly) try { await artistSearches(lr, yt, Math.round(MAX_SEARCHES * 0.7)); } catch (e) { console.error(String(e.message || e)); }
  // 3) wyszukiwarka YouTube – najpopularniejsze piosenki bez filmu, potem te z jednym filmem (zapasowe filmy na wypadek
  // blokady osadzania); najpierw nagranie „… – Topic” (wersja z płyty), potem oficjalne kanały, potem pozostałe
  const have = catalogCounts(lr, yt);
  const score = (s) => wantedFirst(s) + (s.p || 0) + (tagged(s) ? 40 : 0) + thinBonus(s, have) + chartBonus(s);
  const queue = [...(altsOnly ? [] : candidates.filter((s) => langOk(s, lr[key(s)]) && !hasVideo(yt[key(s)]) && retryDue(yt[key(s)])).sort((a, b) => score(b) - score(a))),
    // piosenki, których wszystkie filmy nie działają u graczy (bad-videos.json), potem te z jednym działającym filmem
    ...candidates.filter((s) => lr[key(s)] && hasVideo(yt[key(s)]) && usableIds(yt[key(s)]).length < 2 && altsDue(yt[key(s)]))
      .sort((a, b) => usableIds(yt[key(a)]).length - usableIds(yt[key(b)]).length || score(b) - score(a))];
  for (const s of karOnly ? [] : queue) {
    const l = lr[key(s)];
    if (searchCalls >= MAX_SEARCHES) break;
    const q = `${SongMatch.mainArtist(s)} ${clean(s.t)}`;
    if (searchCalls) await sleep(SEARCH_PAUSE);
    let data, vids = [];
    try {
      // videoSyndicated – tylko filmy, które można odtwarzać poza youtube.com; jedno zapytanie kosztuje tyle samo
      // niezależnie od liczby wyników – bierzemy 25, żeby było z czego wybrać filmy zapasowe
      data = await ytApi('search', { part: 'id', type: 'video', maxResults: 25, q, regionCode: 'PL', videoEmbeddable: 'true', videoSyndicated: 'true' });
      if (!data) continue; // błąd – bez zapisu, piosenka wróci przy następnym uruchomieniu
      const ids = (data.items || []).map((x) => x.id.videoId).filter(Boolean);
      if (ids.length && !(vids = await videoInfo(ids))) continue;
    } catch { break; }
    const prev = yt[key(s)];
    const ok = vids.filter((v) => fits(v, l, s));
    if (hasVideo(prev)) {
      // zapasowe filmy dla piosenki, która już ma film: najpierw działające, potem nowe; niedziałające (bad-videos) na końcu
      ok.sort(rank(s, l));
      const keep = [...new Set([...usableIds(prev), ...ok.map((v) => v.id).filter((id) => !BAD.has(id))])].slice(0, MAX_ALTS);
      const all = [...keep, ...(prev.alts || [prev.id]).filter((id) => BAD.has(id))];
      yt[key(s)] = { ...prev, id: all[0], ...(all.length > 1 ? { alts: all } : {}), dur: { ...(prev.dur || {}), ...Object.fromEntries(ok.map((v) => [v.id, v.d])) },
        altsSearched: new Date().toISOString().slice(0, 10) };
      save('youtube-pl.json', yt);
      continue;
    }
    if (!ok.length) { yt[key(s)] = noVideo(prev); save('youtube-pl.json', yt); continue; }
    ok.sort(rank(s, l));
    yt[key(s)] = entry(ok[0], 'search', ok.slice(0, MAX_ALTS).map((v) => v.id), ok);
    save('youtube-pl.json', yt);
  }
  // 4) wersje bez wokalu (podkład / karaoke) dla piosenek z filmem – gracz może je wybrać przed piosenką;
  // najpierw piosenki z playlisty i najpopularniejsze; piosenka bez wyniku wraca po RETRY_DAYS dniach
  const karDue = (v) => !v.kar || typeof v.kar.searched !== 'string' || (!(v.kar.ids || []).length && Date.now() - Date.parse(v.kar.searched) >= RETRY_DAYS * 864e5);
  const karQueue = ALL.filter((s) => langOk(s, lr[key(s)]) && hasVideo(yt[key(s)]) && karDue(yt[key(s)]))
    .sort((a, b) => (karOnly ? (b.c === 'PL') - (a.c === 'PL') : 0) || score(b) - score(a));
  const karLimit = karOnly ? MAX_SEARCHES : altsOnly ? 0 : KAR_SEARCHES;
  let karSearches = 0; let karFound = 0;
  for (const s of karQueue) {
    if (searchCalls >= MAX_SEARCHES || karSearches >= karLimit) break;
    const l = lr[key(s)];
    await sleep(SEARCH_PAUSE);
    let vids = [];
    try {
      karSearches += 1;
      const data = await ytApi('search', { part: 'id', type: 'video', maxResults: 15, q: `${SongMatch.mainArtist(s)} ${clean(s.t)} podkład karaoke instrumental`,
        regionCode: 'PL', videoEmbeddable: 'true', videoSyndicated: 'true' });
      if (!data) continue;
      const ids = (data.items || []).map((x) => x.id.videoId).filter(Boolean);
      if (ids.length && !(vids = await videoInfo(ids))) continue;
    } catch { break; }
    // najpierw podkłady bez tekstu na ekranie, potem karaoke; długość najbliższa nagraniu z tekstem
    const ok = vids.filter((v) => fitsKar(v, l, s) && !BAD.has(v.id))
      .sort((a, b) => (karKind(a) === 'k') - (karKind(b) === 'k') || Math.abs(a.d - lrFor(a.d, l)[1]) - Math.abs(b.d - lrFor(b.d, l)[1])).slice(0, MAX_KAR);
    if (ok.length) karFound += 1;
    yt[key(s)] = { ...yt[key(s)], kar: { ids: ok.map((v) => v.id), dur: Object.fromEntries(ok.map((v) => [v.id, v.d])),
      kind: Object.fromEntries(ok.map((v) => [v.id, karKind(v)])), searched: new Date().toISOString().slice(0, 10) } };
    save('youtube-pl.json', yt);
  }
  if (karSearches) console.log(`Wersje bez wokalu: wyszukiwania ${karSearches}, znalezione dla ${karFound} piosenek`);
  const found = Object.values(yt).filter(hasVideo).length;
  console.log(`YouTube: wyszukiwania ${searchCalls}, filmy dla ${found} piosenek (z Wikidata: ${[...wd.keys()].filter((k) => hasVideo(yt[k])).length})`);
  // przeboje z list (6.2): ile z tekstem w swoim języku czeka jeszcze na pierwsze wyszukiwanie filmu
  const chartLeft = CHART.filter((s) => langOk(s, lr[key(s)]) && !hasVideo(yt[key(s)]) && retryDue(yt[key(s)]) && !(yt[key(s)] && yt[key(s)].none)).length;
  console.log(`Przeboje z list (6.2): z tekstem ${CHART.filter((s) => langOk(s, lr[key(s)])).length}, z filmem ${CHART.filter((s) => langOk(s, lr[key(s)]) && hasVideo(yt[key(s)])).length}, czeka na wyszukanie ${chartLeft}`);
}

// filmy, które nie odtwarzają się w osadzonym odtwarzaczu na urządzeniach graczy (raport ze sprawdzarki w grze:
// Ustawienia → Tak to leciało! → Sprawdź filmy) – tools/lyrics-data/bad-videos.json: { id: kod błędu }
// „timeout” (film nie ruszył w czasie na urządzeniu gracza – zwykle blokada autoodtwarzania, nie wada filmu) nie wyklucza
// filmu: gracz sam wybiera film przed piosenką, a dotknięcie go uruchamia
const BAD = new Set(Object.entries(load('bad-videos.json', {})).filter(([, why]) => !/^timeout\b/.test(why)).map(([id]) => id));
// przesunięcia tekstu względem filmu (s; dodatnie – tekst później) ustawione przez graczy przyciskami pod piosenką
// i przekazane w raporcie – tools/lyrics-data/offsets.json: { id: sekundy }; w katalogu czwarta liczba przy filmie
const OFFSETS = load('offsets.json', {});
// filmy, które ruszyły w grze u graczy (raport ze sprawdzarki: „ruszyły w grze”) – tools/lyrics-data/good-videos.json:
// { id: data }; w katalogu stoją na początku listy filmów piosenki (gra poleca pierwszy)
const GOOD = load('good-videos.json', {});
function stepBuild() {
  const lr = load('lrclib-pl.json', {});
  const yt = load('youtube-pl.json', {});
  const out = {};
  for (const s of ALL) {
    const l = lr[key(s)]; const v = yt[key(s)];
    // zapisany tytuł filmu nie pasuje do piosenki albo to wersja z tekstem na ekranie – pomijamy (bez zapytań do API)
    if (hasVideo(v) && v.title && !usableVideo(v, s)) continue;
    // tylko piosenki z tekstem w ich języku (polskie – po polsku, zagraniczne – po angielsku); każdy film z tekstem o swojej długości:
    // [[film, tekst, długość], …] – filmy bez znanej długości (stare zapisy) dostają tekst główny
    if (!l || !hasVideo(v) || l.pl === undefined || !langOk(s, l)) continue;
    const alts = [];
    // nagranie koncertowe (np. „Nieznajomy - Live” z kanału „- Topic”) – na koniec listy, gdy jest inna wersja:
    // gra poleca pierwszy film, a wersja z płyty studyjnej jest bliższa temu, co gracze znają
    const ids = [...(v.alts || [v.id])];
    if (ids.length > 1 && v.title && BAD_TITLE.test(words(v.title)) && ids[0] === v.id) ids.push(ids.shift());
    for (const id of ids) {
      if (BAD.has(id)) continue;
      const d = v.dur && v.dur[id];
      const m = d ? lrFor(d, l) : [l.id, l.d];
      if (m) alts.push(OFFSETS[id] ? [id, m[0], m[1], OFFSETS[id]] : [id, m[0], m[1]]);
    }
    alts.sort((a, b) => (b[0] in GOOD) - (a[0] in GOOD));
    if (alts.length) {
      for (const id of (v.kar && v.kar.ids) || []) {
        const m = !BAD.has(id) && v.kar.dur[id] && lrFor(v.kar.dur[id], l);
        if (m) alts.push([id, m[0], m[1], OFFSETS[id] || 0, (v.kar.kind || {})[id] || 'i']);
      }
      out[key(s)] = alts;
    }
  }
  const js = '// Tryb „Tak to leciało!”: piosenka → [[film YouTube, tekst w LRCLIB, długość w s, przesunięcie tekstu w s (opcjonalnie),\n'
    + '// wersja bez wokalu: „i” podkład, „k” karaoke (opcjonalnie)], …] (gracz wybiera film przed piosenką)\n'
    + '// – generuje tools/lyrics-catalog.mjs.\n'
    + '// Teksty nie są tu zapisane – gra pobiera je z lrclib.net w trakcie rozgrywki.\n'
    + `window.LYRICS_SONGS = ${JSON.stringify(out, null, 0).replace(/\],"/g, '],\n"')};\n`;
  writeFileSync(new URL('lyrics-catalog.js', dir), js);
  console.log(`lyrics-catalog.js: ${Object.keys(out).length} piosenek, z wersją bez wokalu: ${Object.values(out).filter((a) => a.some((x) => x[4])).length}`
    + `, przeboje z list (6.2): ${CHART.filter((s) => out[key(s)]).length}`);
  const have = catalogCounts(lr, yt);
  console.log(`kategorie z co najmniej 2 piosenkami: ${CATS.filter((c) => (have.get(c.name) || 0) >= 2).length} z ${CATS.length}`
    + ` (mało piosenek: ${CATS.filter((c) => (have.get(c.name) || 0) < THIN).map((c) => c.name).join(', ')})`);
}

const step = process.argv[2];
if (step === 'lrclib') await stepLrclib();
else if (step === 'youtube') await stepYoutube();
else if (step === 'karaoke') await stepYoutube({ karOnly: true });
else if (step === 'alts') await stepYoutube({ altsOnly: true });
else if (step === 'wikidata') await stepWikidata();
else if (step === 'lang') await stepLang();
else if (step === 'build') stepBuild();
else console.log('Użycie: node tools/lyrics-catalog.mjs lrclib | youtube | karaoke | alts | lang | build');
