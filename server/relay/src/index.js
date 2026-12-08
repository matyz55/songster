// Songster – serwer pośredniczący dla gry na kilku urządzeniach (gospodarz, duży ekran, telefony graczy, gra przez internet).
// Każdy pokój (np. „room-ABCD”) to jeden Durable Object; urządzenia łączą się z nim przez WebSocket (port 443),
// więc połączenie działa w każdej sieci – także w sieci komórkowej, gdzie bezpośrednie WebRTC często zawodzi.
//   wss://<adres>/room/<pokój>?role=host           – gospodarz (jeden na pokój)
//   wss://<adres>/room/<pokój>?role=peer&id=<id>   – dołączające urządzenie (&p=1 – gracz, nie widz)
// Gospodarz wysyła {to: id, d: wiadomość}, {to: id, close: true} albo {all: wiadomość} (do wszystkich urządzeń);
// urządzenie wysyła {d: wiadomość}.
// Serwer odsyła: gospodarzowi {t: 'ok', v, perm}, {t: 'taken'}, {t: 'join'|'leave', id}, {from: id, d};
// urządzeniu {t: 'ok'|'nohost'|'bye'|'full'}, {d}.
// Tekst „ping” dostaje odpowiedź „pong” bez budzenia pokoju (podtrzymanie połączenia za darmo).
//
// Wersja 2 – gra przez internet:
// • stan gry do przejęcia: gospodarz wysyła {save: tekst} (null – usuń); gdy zniknie, urządzenia czekają ({t: 'hostwait'}),
//   a po chwili jeden z graczy dostaje {t: 'promote'} i otwiera pokój jako gospodarz (?role=host&takeover=1 – dostaje
//   {t: 'save', data}); pozostali dostają {t: 'host'}, gdy nowy gospodarz jest gotowy;
//   kolejność kandydatów podaje gospodarz: {cand: [id, …]};
// • stały pokój znajomych: ?role=host&perm=1&owner=<klucz>&name=<nazwa> – serwer zapamiętuje pokój i tabelę wyników
//   na zawsze (do usunięcia przez właściciela: {unperm: klucz}); wynik gry: {result: [{name, pts, win}]},
//   tabela: {table: true} → {t: 'table', table, name};
// • ?fresh=1 – nowy zwykły pokój: kod stałego pokoju albo pokoju z trwającą grą jest zajęty;
// • dotychczasowy gospodarz może wrócić, dopóki wskazany gracz nie przejmie gry (potem kod jest zajęty).
// Zwykły pokój zapomina stan gry kilka godzin po wyjściu wszystkich; klucza właściciela serwer nie zapisuje (tylko skrót SHA-256).
import { DurableObject } from 'cloudflare:workers';

const ROOM = /^\/room\/([A-Za-z0-9-]{1,40})$/;
const ID = /^[A-Za-z0-9]{1,24}$/;
const VERSION = 2;
const OPEN = 1; // WebSocket.readyState: połączenie otwarte
const MAX_MSG = 64 * 1024;
const MAX_SAVE = 1024 * 1024;
const CHUNK = 96 * 1024;
const MAX_PEERS = 40;
const GRACE = 12000; // gospodarz może wrócić (np. chwilowy brak sieci), zanim grę przejmie ktoś inny
const PROMOTE_WAIT = 25000; // tyle czeka wskazany gracz na otwarcie gry – potem następny
const KEEP = 6 * 3600e3; // stan gry w zwykłym pokoju – usuwany po tylu godzinach bez urządzeń
const TABLE_MAX = 200;
const NAME = (s) => String(s || '').replace(/\p{Cc}/gu, '').trim().slice(0, 24);

async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // gospodarz z otwartym połączeniem (zamykane – np. tuż po wyjściu z gry – się nie liczą)
  host() { return this.ctx.getWebSockets('host').find((w) => w.readyState === OPEN) || null; }
  peers() { return this.ctx.getWebSockets('peer'); }
  sendTo(ws, m) { try { ws.send(JSON.stringify(m)); } catch (e) { /* zamknięte */ } }

  async loadSave() {
    const n = (await this.ctx.storage.get('save:n')) || 0;
    if (!n) return null;
    const keys = [...Array(n).keys()].map((i) => 'save:' + i);
    const parts = await this.ctx.storage.get(keys);
    return keys.map((k) => parts.get(k) || '').join('');
  }
  async storeSave(text) {
    const old = (await this.ctx.storage.get('save:n')) || 0;
    const parts = {};
    let n = 0;
    if (text) for (let i = 0; i < text.length; i += CHUNK) parts['save:' + n++] = text.slice(i, i + CHUNK);
    parts['save:n'] = n;
    await this.ctx.storage.put(parts);
    if (old > n) await this.ctx.storage.delete([...Array(old - n).keys()].map((i) => 'save:' + (n + i)));
  }
  async clearGame() {
    await this.storeSave(null);
    await this.ctx.storage.delete(['mig', 'cand']);
  }

  // nowy gospodarz w pokoju: dostaje listę urządzeń, a urządzenia – sygnał, by przywitać się od nowa
  welcome(host) {
    for (const peer of this.peers()) {
      const me = peer.deserializeAttachment() || {};
      this.sendTo(host, { t: 'join', id: me.id });
      this.sendTo(peer, { t: 'host' });
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const q = (k) => url.searchParams.get(k) || '';
    const role = q('role');
    const id = q('id');
    if (role !== 'host' && !(role === 'peer' && ID.test(id))) return new Response('bad request', { status: 400 });
    const [client, server] = Object.values(new WebSocketPair());
    const send = (m) => server.send(JSON.stringify(m));
    const done = () => new Response(null, { status: 101, webSocket: client });
    if (role === 'host') {
      this.ctx.acceptWebSocket(server, ['host']);
      server.serializeAttachment({ role, t: Date.now() });
      const refuse = () => { send({ t: 'taken' }); server.close(4009, 'taken'); return done(); };
      // kod pokoju zajęty przez innego gospodarza – ten musi wylosować inny
      if (this.ctx.getWebSockets('host').some((w) => w !== server && w.readyState === OPEN)) return refuse();
      const perm = await this.ctx.storage.get('perm');
      const mig = await this.ctx.storage.get('mig');
      const saved = (await this.ctx.storage.get('save:n')) || 0;
      const takeover = q('takeover') === '1';
      if (takeover && !mig) return refuse();
      if (perm) {
        // stały pokój: otwiera go właściciel (klucz) albo gracz, który przejmuje trwającą w nim grę
        const owner = q('owner') && (await sha(q('owner'))) === perm.owner;
        if (!owner && !takeover) return refuse();
      } else if (q('perm') === '1') {
        if (q('owner').length < 8 || saved || mig || this.peers().length) return refuse();
        await this.ctx.storage.put('perm', { owner: await sha(q('owner')), name: NAME(q('name')), created: Date.now() });
      } else if (q('fresh') === '1' && (mig || (saved && this.peers().length))) {
        return refuse();
      }
      // powrót dotychczasowego gospodarza – tylko zanim gracz wskazany do przejęcia otworzy grę
      if (!takeover && mig && mig.promoted && Date.now() < mig.until) return refuse();
      const isPerm = !!(perm || q('perm') === '1');
      const p = await this.ctx.storage.get('perm');
      const ok = { t: 'ok', v: VERSION, perm: isPerm, name: p ? p.name : '' };
      if (takeover) ok.save = await this.loadSave();
      send(ok);
      // zwykły nowy pokój po dawnej grze – bez starego stanu
      if (!isPerm && !takeover && !mig && !this.peers().length && saved && q('fresh') === '1') await this.clearGame();
      if (mig) await this.ctx.storage.delete('mig');
      this.welcome(server);
      await this.ctx.storage.deleteAlarm();
      return done();
    }
    const tag = 'peer:' + id;
    // to samo urządzenie łączy się ponownie – stare połączenie zamykamy
    for (const old of this.ctx.getWebSockets(tag)) old.close(4001, 'replaced');
    this.ctx.acceptWebSocket(server, ['peer', tag]);
    server.serializeAttachment({ role, id, t: Date.now(), p: q('p') === '1' });
    const host = this.host();
    const mig = host ? null : await this.ctx.storage.get('mig');
    if (!host && !mig) { send({ t: 'nohost' }); server.close(4004, 'no host'); } else if (this.peers().length > MAX_PEERS) { send({ t: 'full' }); server.close(4013, 'full'); } else if (host) { send({ t: 'ok', v: VERSION }); this.sendTo(host, { t: 'join', id }); } else { send({ t: 'ok', v: VERSION }); send({ t: 'hostwait' }); }
    return done();
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > MAX_SAVE + 1024) return;
    let m;
    try { m = JSON.parse(message); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    const me = ws.deserializeAttachment() || {};
    if (me.role !== 'host') {
      if (message.length > MAX_MSG) return;
      const host = this.host();
      if (host && 'd' in m) this.sendTo(host, { from: me.id, d: m.d });
      return;
    }
    if ('save' in m) {
      if (m.save === null) await this.clearGame();
      else if (typeof m.save === 'string' && m.save.length <= MAX_SAVE) await this.storeSave(m.save);
      return;
    }
    if (message.length > MAX_MSG) return;
    if ('all' in m) {
      const text = JSON.stringify({ d: m.all });
      for (const peer of this.peers()) { try { peer.send(text); } catch (e) { /* zamknięte */ } }
      return;
    }
    if (Array.isArray(m.cand)) { await this.ctx.storage.put('cand', m.cand.filter((x) => ID.test(String(x))).slice(0, MAX_PEERS)); return; }
    if (m.table) { await this.sendTable(ws); return; }
    if (Array.isArray(m.result)) { await this.addResult(m.result); await this.sendTable(ws); return; }
    if (m.unperm) {
      const perm = await this.ctx.storage.get('perm');
      if (perm && (await sha(m.unperm)) === perm.owner) {
        await this.ctx.storage.deleteAll();
        this.sendTo(ws, { t: 'deleted' });
      } else this.sendTo(ws, { t: 'denied' });
      return;
    }
    if (!ID.test(String(m.to))) return;
    for (const peer of this.ctx.getWebSockets('peer:' + m.to)) {
      if (m.close) { this.sendTo(peer, { t: 'bye' }); peer.close(1000, 'closed by host'); } else this.sendTo(peer, { d: m.d });
    }
  }

  async sendTable(ws) {
    const perm = await this.ctx.storage.get('perm');
    this.sendTo(ws, { t: 'table', perm: !!perm, name: perm ? perm.name : '', table: perm ? ((await this.ctx.storage.get('table')) || {}) : {} });
  }
  // wynik gry w stałym pokoju: gry, wygrane i punkty każdego gracza (tabela wszech czasów)
  async addResult(rows) {
    if (!(await this.ctx.storage.get('perm'))) return;
    const table = (await this.ctx.storage.get('table')) || {};
    for (const r of rows.slice(0, 40)) {
      const name = NAME(r && r.name);
      if (!name) continue;
      const row = table[name] || { g: 0, w: 0, p: 0 };
      row.g += 1;
      if (r.win) row.w += 1;
      row.p += Math.max(0, Math.min(100000, Math.round(Number(r.pts) || 0)));
      row.last = Date.now();
      table[name] = row;
    }
    // najstarsi nieaktywni gracze wypadają, gdy tabela jest pełna
    const names = Object.keys(table);
    if (names.length > TABLE_MAX) names.sort((a, b) => table[a].last - table[b].last).slice(0, names.length - TABLE_MAX).forEach((n) => delete table[n]);
    await this.ctx.storage.put('table', table);
  }

  async webSocketClose(ws, code) {
    const me = ws.deserializeAttachment() || {};
    if (me.role === 'host') {
      // odmowa (kod zajęty) albo pokój ma już nowego gospodarza (ponowne otwarcie zaraz po zamknięciu) – nic do zrobienia
      if (code === 4009 || this.host()) return;
      // trwająca gra (jest zapisany stan) – urządzenia czekają: gospodarz może wrócić, a potem grę przejmie gracz
      const saved = (await this.ctx.storage.get('save:n')) || 0;
      const players = this.peers().filter((p) => (p.deserializeAttachment() || {}).p);
      if (saved && players.length && code !== 1000) {
        await this.ctx.storage.put('mig', { until: Date.now() + GRACE, promoted: null, tried: [] });
        for (const peer of this.peers()) this.sendTo(peer, { t: 'hostwait' });
        await this.ctx.storage.setAlarm(Date.now() + GRACE);
        return;
      }
      // gospodarz zamknął pokój albo nie ma trwającej gry – urządzenia dostają „bye”
      for (const peer of this.peers()) { try { this.sendTo(peer, { t: 'bye' }); peer.close(1000, 'host gone'); } catch (e) { /* zamknięte */ } }
      await this.scheduleCleanup();
      return;
    }
    if (code === 4001) return; // zastąpione nowym połączeniem tego samego urządzenia
    const host = this.host();
    if (host) this.sendTo(host, { t: 'leave', id: me.id });
    else await this.scheduleCleanup();
  }

  async webSocketError(ws) { await this.webSocketClose(ws, 1011); }

  async scheduleCleanup() {
    if (this.ctx.getWebSockets().length) return;
    if (await this.ctx.storage.get('mig')) return;
    if (await this.ctx.storage.get('perm')) { await this.clearGame(); return; }
    await this.ctx.storage.setAlarm(Date.now() + KEEP);
  }

  // przejęcie gry: kolejny gracz z listy kandydatów (albo najdłużej połączony) dostaje „promote”
  async alarm() {
    if (this.host()) return;
    const mig = await this.ctx.storage.get('mig');
    if (!mig) {
      if (!this.ctx.getWebSockets().length && !(await this.ctx.storage.get('perm'))) await this.ctx.storage.deleteAll();
      return;
    }
    const cand = (await this.ctx.storage.get('cand')) || [];
    // tylko gracze z listy gospodarza (widzowie nie przejmują gry); bez listy – urządzenia graczy
    const players = this.peers().map((ws) => ({ ws, a: ws.deserializeAttachment() || {} }))
      .filter((x) => x.a.p && !mig.tried.includes(x.a.id) && (!cand.length || cand.includes(x.a.id)));
    players.sort((x, y) => {
      const cx = cand.indexOf(x.a.id); const cy = cand.indexOf(y.a.id);
      return (cx < 0 ? 1e9 : cx) - (cy < 0 ? 1e9 : cy) || x.a.t - y.a.t;
    });
    const next = players[0];
    if (!next) {
      // nikt nie może przejąć gry – koniec pokoju
      await this.ctx.storage.delete('mig');
      for (const peer of this.peers()) { this.sendTo(peer, { t: 'bye' }); try { peer.close(1000, 'host gone'); } catch (e) { /* zamknięte */ } }
      await this.scheduleCleanup();
      return;
    }
    mig.tried.push(next.a.id);
    mig.promoted = next.a.id;
    mig.until = Date.now() + PROMOTE_WAIT;
    await this.ctx.storage.put('mig', mig);
    this.sendTo(next.ws, { t: 'promote' });
    await this.ctx.storage.setAlarm(mig.until);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(ROOM);
    if (!m) return new Response(`Songster relay v${VERSION}`, { status: url.pathname === '/' ? 200 : 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    // tylko strony gry (ALLOWED_ORIGINS w wrangler.jsonc, adresy po przecinku) i uruchomienie lokalne
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const origin = request.headers.get('Origin') || '';
    const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    if (allowed.length && !local && !allowed.includes(origin)) return new Response('forbidden', { status: 403 });
    const room = env.ROOMS.get(env.ROOMS.idFromName(m[1].toUpperCase()));
    return room.fetch(request);
  },
};
