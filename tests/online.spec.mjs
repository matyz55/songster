// Gra przez internet (index.html → 🌍 Przez internet): gracze na własnych urządzeniach łączą się przez serwer pokoi
// (server/relay). Test potrzebuje działającego serwera – lokalnie: (cd server/relay && npx wrangler dev --port 8790), potem
// RELAY_TEST_URL=ws://127.0.0.1:8790 npx playwright test tests/online.spec.mjs. Bez tej zmiennej test jest pomijany.
import { test, expect } from '@playwright/test';
import { newPage, phone } from './fixtures.mjs';

const RELAY = process.env.RELAY_TEST_URL;
test.skip(!RELAY, 'brak RELAY_TEST_URL');
test.setTimeout(150000);

async function relayPage(browser, opts = phone) {
  const p = await newPage(browser, opts);
  await p.context().addInitScript((url) => { window.SONGSTER_RELAY = url; }, RELAY);
  await p.context().route(/peerjs|mqtt/, (r) => r.abort());
  return p;
}
// gospodarz otwiera pokój przez internet; zwraca stronę i kod pokoju
async function openHost(browser, name = 'Gosia') {
  const host = await relayPage(browser, { viewport: { width: 1280, height: 860 } });
  await host.goto('/');
  await host.evaluate((n) => store.set('onlineName', n), name);
  await host.click('#btn-online');
  await host.waitForFunction(() => !!roomCode, null, { timeout: 20000 });
  return { host, code: await host.evaluate(() => roomCode) };
}
async function join(browser, code, name) {
  const p = await relayPage(browser);
  await p.goto(`/tv.html?join=${code}`);
  await p.waitForSelector('.join-name', { timeout: 20000 });
  await p.fill('.join-name', name);
  await p.click('.join-form button[type=submit], .join-form button:not(.join-watch)');
  await p.waitForSelector('.phone-info', { timeout: 15000 });
  return p;
}
async function startMode(host, mode, setup) {
  await host.click('#btn-lobby-next');
  await host.click(`.mode[data-mode=${mode}]`);
  if (setup) await host.evaluate(setup);
  await host.click('#btn-start');
}
const noErrors = (...pages) => { for (const p of pages) expect(p.errors, p.url()).toEqual([]); };

test('przez internet: lobby z linkiem, muzyka naraz u wszystkich, reakcje, widz z podpowiedzią', async ({ browser }) => {
  const { host, code } = await openHost(browser);
  await expect(host.locator('#online-box')).toBeVisible();
  await expect(host.locator('#online-box')).toContainText(code);
  const ania = await join(browser, code, 'Ania');
  const bartek = await join(browser, code, 'Bartek');
  await expect(host.locator('#lobby-list .p-phone')).toHaveCount(2);
  // widz: dołącza bez grania
  const widz = await relayPage(browser);
  await widz.goto(`/tv.html?join=${code}`);
  await widz.waitForSelector('.join-watch', { timeout: 20000 });
  await widz.fill('.join-name', 'Wiola');
  await widz.click('.join-watch');
  await widz.waitForSelector('.watch-box', { timeout: 15000 });
  await expect(host.locator('#online-box')).toContainText('Wiola');
  await startMode(host, 'melody', () => { $('#rounds').value = '1'; });
  await host.waitForFunction(() => state.phase === 'listen' && state.current && !$('#btn-play').disabled, null, { timeout: 30000 });
  // muzyka: gospodarz czeka, aż fragment wczyta się u wszystkich, i każe zagrać o tej samej chwili
  await host.click('#btn-play');
  await expect.poll(() => host.evaluate(() => !audio.paused), { timeout: 15000 }).toBe(true);
  for (const p of [ania, bartek, widz]) await expect.poll(() => p.evaluate(() => !music.paused && music.currentTime > 0), { timeout: 15000 }).toBe(true);
  // ta sama chwila we fragmencie u gospodarza i graczy (zapas: pół sekundy)
  const [ht, at] = await Promise.all([host.evaluate(() => audio.currentTime), ania.evaluate(() => music.currentTime)]);
  expect(Math.abs(ht - at)).toBeLessThan(0.6);
  // widz zna odpowiedź i wysyła podpowiedź – widzą ją gracze
  await widz.waitForSelector('.watch-answer');
  await widz.fill('.watch-box input', 'lata osiemdziesiąte!');
  await widz.click('.watch-box button.primary');
  await expect(host.locator('#online-hints')).toContainText('lata osiemdziesiąte');
  await expect(ania.locator('.online-hints')).toContainText('lata osiemdziesiąte');
  // reakcja z telefonu – u gospodarza i u pozostałych
  await ania.click('#react-bar .react-toggle');
  await ania.click('#react-bar .react-list button >> nth=1');
  await expect(host.locator('.react-pop').first()).toBeVisible();
  noErrors(host, ania, bartek, widz);
});

test('przez internet: Szybki quiz na czas – odpowiedzi z telefonów, punkty za szybkość', async ({ browser }) => {
  const { host, code } = await openHost(browser);
  const ania = await join(browser, code, 'Ania');
  const bartek = await join(browser, code, 'Bartek');
  await startMode(host, 'rush', () => { $('#rounds').value = '2'; });
  await host.waitForFunction(() => state.mode === 'rush' && state.rush && state.current && state.phase === 'listen', null, { timeout: 30000 });
  // muzyka rusza sama (u wszystkich naraz)
  await expect.poll(() => host.evaluate(() => !audio.paused), { timeout: 15000 }).toBe(true);
  await host.waitForFunction(() => state.rush.started > 0);
  const song = await host.evaluate(() => ({ t: state.current.t, a: state.current.a, kind: state.rush.kind }));
  expect(song.kind).toBe('title');
  await ania.waitForSelector('.rush-form input');
  await ania.fill('.rush-form input', song.t);
  await ania.click('.rush-form button.primary');
  await bartek.waitForSelector('.rush-form input');
  await bartek.fill('.rush-form input', 'zupełnie nie ta piosenka xyz');
  await bartek.click('.rush-form button.primary');
  await expect(ania.locator('.rush-wait')).toBeVisible();
  // gospodarz (gracz na tym urządzeniu) też odpowiada
  await host.fill('#om-box .rush-input', song.t);
  await host.click('#om-box button.primary');
  await host.waitForFunction(() => state.phase === 'revealed');
  const scores = await host.evaluate(() => Object.fromEntries(state.players.map((p) => [p.name, p.score])));
  expect(scores.Ania).toBeGreaterThanOrEqual(5);
  expect(scores.Bartek).toBe(0);
  expect(scores.Gosia).toBeGreaterThanOrEqual(5);
  await expect(ania.locator('.ht-reveal')).toContainText('Ania');
  // druga runda: wykonawca; potem koniec gry
  await host.click('#actions button.primary');
  await host.waitForFunction(() => state.rush && state.rush.kind === 'artist' && state.current && state.phase === 'listen', null, { timeout: 30000 });
  await host.click('#om-box button.ghost');
  await host.waitForFunction(() => state.phase === 'revealed');
  await host.click('#actions button.primary');
  await host.waitForFunction(() => !$('#screen-end').classList.contains('hidden'));
  noErrors(host, ania, bartek);
});

test('przez internet: Wspólna oś – wszyscy naraz wskazują miejsce', async ({ browser }) => {
  const { host, code } = await openHost(browser);
  const ania = await join(browser, code, 'Ania');
  await startMode(host, 'together', () => { $('#rounds').value = '1'; });
  await host.waitForFunction(() => state.mode === 'together' && state.tg && state.current && state.phase === 'listen', null, { timeout: 30000 });
  const { y, start } = await host.evaluate(() => ({ y: state.current.y, start: state.tg.cards[0].y }));
  // Ania wskazuje dobre miejsce, gospodarz – złe (albo dobre, gdy rok równy)
  await ania.waitForSelector('.tg-box .vslot');
  await ania.locator('.tg-box .vslot').nth(y < start ? 0 : 1).click();
  await expect(ania.locator('.tg-box .rush-wait')).toBeVisible();
  await host.locator('#timeline button.slot').nth(y < start ? 1 : 0).click();
  await host.waitForFunction(() => state.phase === 'revealed');
  const res = await host.evaluate(() => ({ scores: Object.fromEntries(state.players.map((p) => [p.name, p.score])), cards: state.tg.cards.length }));
  expect(res.cards).toBe(2);
  expect(res.scores.Ania).toBeGreaterThanOrEqual(2);
  if (y !== start) expect(res.scores.Gosia).toBe(0);
  noErrors(host, ania);
});

test('przez internet: gospodarz znika – grę przejmuje gracz, gospodarz wraca jako gracz', async ({ browser }) => {
  const { host, code } = await openHost(browser);
  const ania = await join(browser, code, 'Ania');
  const bartek = await join(browser, code, 'Bartek');
  await startMode(host, 'melody', () => { $('#rounds').value = '3'; });
  await host.waitForFunction(() => state.phase === 'listen' && state.current, null, { timeout: 30000 });
  await host.waitForTimeout(2500); // zapis gry na serwerze (co 1,5 s)
  const scores = await host.evaluate(() => { state.players.forEach((p, i) => { p.score = i + 1; }); render(); return state.players.map((p) => p.score); });
  await host.waitForTimeout(2500);
  // gospodarz traci połączenie (zamknięta karta)
  await host.close();
  // po chwili (12 s) jeden z graczy przejmuje grę: jego strona przechodzi na index.html?takeover=KOD
  const who = await Promise.race([
    ania.waitForURL(/takeover=/, { timeout: 40000 }).then(() => ania),
    bartek.waitForURL(/takeover=/, { timeout: 40000 }).then(() => bartek),
  ]);
  await who.waitForFunction(() => typeof state !== 'undefined' && !$('#screen-game').classList.contains('hidden') && state.players.length === 3, null, { timeout: 30000 });
  expect(await who.evaluate(() => state.players.map((p) => p.score))).toEqual(scores);
  // drugi gracz zostaje w grze (połączony z nowym gospodarzem)
  const other = who === ania ? bartek : ania;
  await other.waitForFunction(() => last && last.screen === 'game', null, { timeout: 30000 });
  // dawny gospodarz wraca („▶ Wznów grę”): gra ma już nowego gospodarza, więc dołącza jako zwykły gracz
  const back = await host.context().newPage();
  back.errors = [];
  back.on('pageerror', (e) => back.errors.push(e.message));
  await back.goto('/');
  await back.click('#btn-resume');
  await back.waitForURL(/tv\.html\?join=/, { timeout: 20000 });
  await back.waitForFunction(() => last && last.screen === 'game' && me === 'Gosia', null, { timeout: 20000 });
  await expect.poll(() => who.evaluate(() => phoneState('Gosia')), { timeout: 15000 }).not.toBe('off');
  noErrors(who, other, back);
});

test('przez internet: stały pokój znajomych – ten sam kod i tabela wszech czasów', async ({ browser }) => {
  const host = await relayPage(browser, { viewport: { width: 1280, height: 860 } });
  await host.goto('/');
  await host.evaluate(() => store.set('onlineName', 'Gosia'));
  await host.click('#btn-online');
  await host.waitForFunction(() => !!roomCode, null, { timeout: 20000 });
  await host.waitForSelector('#online-perm .online-perm-form input');
  await host.fill('#online-perm .online-perm-form input', 'Paczka testowa');
  await host.click('#online-perm .online-perm-form button[type=submit]');
  await host.waitForFunction(() => !!(roomCtl && roomCtl.ok && roomCtl.ok.perm), null, { timeout: 20000 });
  const code = await host.evaluate(() => roomCode);
  const ania = await join(browser, code, 'Ania');
  await startMode(host, 'melody', () => { $('#rounds').value = '1'; });
  await host.waitForFunction(() => state.phase === 'listen' && state.current, null, { timeout: 30000 });
  await host.evaluate(() => { state.players.find((p) => p.name === 'Ania').score = 3; endGame(); });
  await host.waitForFunction(() => online.table && Object.keys(online.table).length === 2, null, { timeout: 15000 });
  const table = await host.evaluate(() => online.table);
  expect(table.Ania).toMatchObject({ w: 1, g: 1 });
  await expect(ania.locator('.p-table')).toContainText('Ania');
  // ponowne otwarcie: ten sam kod
  await host.click('#btn-end-menu');
  await host.click('#btn-online');
  await host.waitForFunction((c) => roomCode === c, code, { timeout: 20000 });
  noErrors(host, ania);
});

test('przez internet: drużyny zdalne – członkowie głosują, większość kładzie kartę', async ({ browser }) => {
  const { host, code } = await openHost(browser);
  const ania = await join(browser, code, 'Ania');
  const bartek = await join(browser, code, 'Bartek');
  const celina = await join(browser, code, 'Celina');
  await startMode(host, 'teams', () => {
    renderSetupPlayers([{ name: 'Orły', members: 'Ania, Bartek, Celina' }, { name: 'Sokoły', members: 'Gosia' }]);
  });
  await host.waitForFunction(() => state.current && state.phase === 'listen', null, { timeout: 30000 });
  await host.evaluate(() => { state.turn = 0; state.players[0].member = 0; startTurn(); });
  await host.waitForFunction(() => state.current && state.phase === 'listen' && state.turn === 0, null, { timeout: 30000 });
  // odpowiada Ania (kapitan tej tury), głosują Bartek i Celina
  await bartek.waitForSelector('.ht-tl .vslot');
  await bartek.locator('.ht-tl .vslot').first().click();
  await expect(ania.locator('.online-wait')).toContainText('Bartek');
  await expect(host.locator('#om-box')).toContainText('Bartek');
  expect(await host.evaluate(() => state.slot)).toBe(null);
  await celina.waitForSelector('.ht-tl .vslot');
  await celina.locator('.ht-tl .vslot').first().click();
  // zagłosowali wszyscy: karta leży tam, gdzie chce większość; zatwierdza kapitan
  await host.waitForFunction(() => state.slot === 0 && state.phase === 'placed');
  noErrors(host, ania, bartek, celina);
});

test('przez internet: Pojedynek 1 na 1 – czas odpowiedzi z urządzenia gracza', async ({ browser }) => {
  const { host, code } = await openHost(browser);
  const ania = await join(browser, code, 'Ania');
  await startMode(host, 'live');
  await host.waitForFunction(() => state.mode === 'live' && state.live && state.current && state.phase === 'listen' && !$('#btn-play').disabled, null, { timeout: 30000 });
  await host.click('#btn-play');
  await expect.poll(() => ania.evaluate(() => !music.paused && music.currentTime > 0.5), { timeout: 15000 }).toBe(true);
  await ania.waitForSelector('.live-opts button');
  const t = await ania.evaluate(() => music.currentTime - (last.clipStart || 0));
  await ania.locator('.live-opts button').first().click();
  const i = await host.evaluate(() => state.players.findIndex((p) => p.name === 'Ania'));
  await host.waitForFunction((k) => state.live.answers[k] != null, i);
  const ms = await host.evaluate((k) => state.live.answers[k].ms, i);
  // czas z urządzenia: tyle, ile zagrało u Ani (z małym zapasem na kliknięcie)
  expect(ms).toBeGreaterThanOrEqual(t * 1000 - 50);
  expect(ms).toBeLessThan(t * 1000 + 1500);
  noErrors(host, ania);
});

test('przez internet: dołączenie w trakcie gry i tura rozłączonego gracza przepada', async ({ browser }) => {
  const { host, code } = await openHost(browser);
  const ania = await join(browser, code, 'Ania');
  await startMode(host, 'multi');
  await host.waitForFunction(() => state.current && state.phase === 'listen', null, { timeout: 30000 });
  // nowa osoba dołącza w trakcie gry – dostaje kartę startową i gra od razu
  const darek = await relayPage(browser);
  await darek.goto(`/tv.html?join=${code}`);
  await darek.waitForSelector('.join-name', { timeout: 20000 });
  await darek.fill('.join-name', 'Darek');
  await darek.click('.join-form button:not(.join-watch)');
  await host.waitForFunction(() => state.players.some((p) => p.name === 'Darek' && p.timeline.length === 1), null, { timeout: 15000 });
  // tura Ani, Ania traci połączenie – po chwili tura przechodzi dalej
  await host.evaluate(() => { state.turn = state.players.findIndex((p) => p.name === 'Ania'); startTurn(); });
  await host.waitForFunction(() => state.current && activePlayer().name === 'Ania', null, { timeout: 30000 });
  await ania.close();
  await host.waitForSelector('#online-away', { timeout: 30000 });
  await host.waitForFunction(() => activePlayer().name !== 'Ania', null, { timeout: 45000 });
  noErrors(host, darek);
});

test('przez internet: Mikser – druga piosenka gra też na telefonie gracza', async ({ browser }) => {
  const { host, code } = await openHost(browser);
  const ania = await join(browser, code, 'Ania');
  await startMode(host, 'mashup', () => { $('#rounds').value = '1'; });
  await host.waitForFunction(() => state.mode === 'mashup' && state.mashup && state.current && !$('#btn-play').disabled, null, { timeout: 30000 });
  await host.click('#btn-play');
  await expect.poll(() => ania.evaluate(() => !music.paused), { timeout: 15000 }).toBe(true);
  await expect.poll(() => ania.evaluate(() => !!mixSrc), { timeout: 15000 }).toBe(true);
  noErrors(host, ania);
});
