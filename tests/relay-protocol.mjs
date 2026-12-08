// Sprawdzenie protokołu serwera pośredniczącego (server/relay) bez przeglądarki: przejęcie gry, stały pokój, tabela.
// Uruchomienie: (cd server/relay && npx wrangler dev --port 8790), potem
//   RELAY_TEST_URL=ws://127.0.0.1:8790 node tests/relay-protocol.mjs
import assert from 'node:assert/strict';

const BASE = (process.env.RELAY_TEST_URL || 'ws://127.0.0.1:8790').replace(/\/+$/, '');
const code = () => Math.random().toString(36).slice(2, 6).toUpperCase();
const ORIGIN = { headers: { Origin: 'http://localhost:8080' } };

function open(room, params) {
  const ws = new WebSocket(`${BASE}/room/${room}?${new URLSearchParams(params)}`, ORIGIN);
  const inbox = [];
  const waiters = [];
  ws.onmessage = (e) => {
    if (e.data === 'pong') return;
    const m = JSON.parse(e.data);
    const w = waiters.findIndex((x) => x.test(m));
    if (w >= 0) waiters.splice(w, 1)[0].resolve(m); else inbox.push(m);
  };
  ws.next = (test = () => true, ms = 8000) => {
    const i = inbox.findIndex(test);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout: ' + test)), ms);
      waiters.push({ test, resolve: (m) => { clearTimeout(t); resolve(m); } });
    });
  };
  ws.json = (m) => ws.send(JSON.stringify(m));
  ws.closed = new Promise((r) => ws.addEventListener('close', (e) => r(e.code)));
  return ws;
}
const t = (name) => (m) => m.t === name;

// 1) zwykła gra: gospodarz, dwa urządzenia, rozsyłanie do wszystkich, przejęcie gry
{
  const room = 'room-' + code();
  const host = open(room, { role: 'host', fresh: '1' });
  const ok = await host.next(t('ok'));
  assert.equal(ok.v, 2);
  assert.equal(ok.perm, false);
  const a = open(room, { role: 'peer', id: 'aaa', p: '1' });
  const b = open(room, { role: 'peer', id: 'bbb', p: '1' });
  const w = open(room, { role: 'peer', id: 'www' });
  await a.next(t('ok')); await b.next(t('ok')); await w.next(t('ok'));
  await host.next((m) => m.t === 'join' && m.id === 'bbb');
  host.json({ all: { hi: 1 } });
  assert.deepEqual((await b.next((m) => 'd' in m)).d, { hi: 1 });
  assert.deepEqual((await w.next((m) => 'd' in m)).d, { hi: 1 });
  a.json({ d: { x: 1 } });
  assert.deepEqual((await host.next((m) => m.from === 'aaa')), { from: 'aaa', d: { x: 1 } });
  // stan gry i kolejność kandydatów (najpierw Bartek)
  const big = 'x'.repeat(250 * 1024);
  host.json({ save: big });
  host.json({ cand: ['bbb', 'aaa'] });
  await new Promise((r) => setTimeout(r, 300));
  host.close(4000, 'away');
  await a.next(t('hostwait'));
  await w.next(t('hostwait'));
  const promoted = await b.next(t('promote'), 20000);
  assert.ok(promoted);
  // nowy zwykły pokój z tym kodem jest zajęty, dopóki gra trwa
  const intruder = open(room, { role: 'host', fresh: '1' });
  assert.equal((await intruder.next()).t, 'taken');
  // Bartek przejmuje grę: dostaje stan, a urządzenia – sygnał „host”
  const nh = open(room, { role: 'host', takeover: '1' });
  const ok2 = await nh.next(t('ok'));
  assert.equal(ok2.save.length, big.length);
  await a.next(t('host'));
  await nh.next((m) => m.t === 'join' && m.id === 'aaa');
  a.json({ d: { again: true } });
  assert.deepEqual((await nh.next((m) => m.from === 'aaa')).d, { again: true });
  // koniec gry: stan usunięty, zamknięcie – urządzenia dostają „bye”
  nh.json({ save: null });
  await new Promise((r) => setTimeout(r, 200));
  nh.close(1000, 'end');
  await a.next(t('bye'));
  for (const s of [a, b, w]) s.close();
  console.log('✔ przejęcie gry');
}

// 2) stały pokój: utworzenie, tabela wyników, ochrona kodu, usunięcie przez właściciela
{
  const room = 'room-' + code();
  const owner = 'klucz-' + Math.random().toString(36).slice(2);
  const host = open(room, { role: 'host', perm: '1', owner, name: 'Ekipa' });
  const ok = await host.next(t('ok'));
  assert.equal(ok.perm, true);
  host.json({ result: [{ name: 'Ania', pts: 12, win: true }, { name: 'Bartek', pts: 7 }] });
  const tab = await host.next(t('table'));
  assert.deepEqual([tab.table.Ania.g, tab.table.Ania.w, tab.table.Ania.p], [1, 1, 12]);
  host.json({ result: [{ name: 'Bartek', pts: 20, win: true }] });
  const tab2 = await host.next(t('table'));
  assert.deepEqual([tab2.table.Bartek.g, tab2.table.Bartek.w, tab2.table.Bartek.p], [2, 1, 27]);
  host.close(1000, 'bye');
  await host.closed;
  // bez klucza – zajęty; z kluczem – tabela nadal jest
  const other = open(room, { role: 'host', fresh: '1' });
  assert.equal((await other.next()).t, 'taken');
  const again = open(room, { role: 'host', owner });
  assert.equal((await again.next(t('ok'))).perm, true);
  again.json({ table: true });
  assert.equal((await again.next(t('table'))).table.Ania.p, 12);
  again.json({ unperm: 'zly-klucz' });
  assert.equal((await again.next()).t, 'denied');
  again.json({ unperm: owner });
  assert.equal((await again.next()).t, 'deleted');
  again.close(1000, 'bye');
  await again.closed;
  const fresh = open(room, { role: 'host', fresh: '1' });
  assert.equal((await fresh.next()).perm, false);
  fresh.close();
  console.log('✔ stały pokój');
}
process.exit(0);
