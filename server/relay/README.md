# Serwer pośredniczący Songstera (Cloudflare Workers – plan darmowy)

Gospodarz gry, duży ekran i telefony graczy łączą się przez ten serwer (WebSocket, port 443). Działa w każdej sieci,
także komórkowej, gdzie bezpośrednie połączenie WebRTC często się nie udaje. Serwer przekazuje wiadomości gry w ramach
pokoju (4-znakowy kod). Dopóki adres serwera nie jest wpisany w `net.js` (`RELAY_URL`), gra łączy się jak dawniej
(WebRTC i publiczny serwer MQTT).

## Wersja 2 – gra przez internet

Od wersji 2 (strona główna serwera pokazuje `Songster relay v2`) serwer obsługuje też grę przez internet:

- **wysyłanie do wszystkich naraz** – gospodarz wysyła jedną wiadomość, serwer przekazuje ją wszystkim urządzeniom w pokoju;
- **przejęcie gry** – gospodarz zapisuje na serwerze stan trwającej gry (najwyżej 1 MB). Gdy jego połączenie zerwie się
  w trakcie gry, serwer czeka 12 s (gospodarz może wrócić), a potem prosi jednego z graczy o przejęcie gry;
- **stały pokój znajomych** – ten sam kod pokoju za każdym razem i tabela wyników wszech czasów (najwyżej 200 osób).
  Pokój otwiera tylko właściciel: serwer zna wyłącznie skrót SHA-256 jego klucza, nie sam klucz.

**Co serwer zapisuje**: stan trwającej gry (imiona graczy, wyniki, piosenki tej gry) – usuwany po zakończeniu gry
albo 6 godzin po wyjściu wszystkich; w stałym pokoju – nazwę paczki, skrót klucza właściciela i tabelę wyników
(imię, wygrane, gry, punkty) – aż właściciel usunie pokój w grze („🗑 Usuń stały pokój”).

Starsza wersja serwera (napis `Songster relay`) też działa z grą przez internet, ale bez przejęcia gry
i bez stałego pokoju – gra pokazuje wtedy, że stały pokój będzie dostępny po aktualizacji serwera.

## Wdrożenie (jednorazowo, ok. 10 minut)

1. **Konto Cloudflare**: wejdź na <https://dash.cloudflare.com/sign-up>, wpisz e-mail i hasło, wybierz
   **Create Account** i potwierdź adres e-mail (link w wiadomości od Cloudflare).
2. W panelu Cloudflare otwórz **Workers & Pages** → **Create application** → wybierz **GitHub**
   (przy pierwszym razie Cloudflare poprosi o połączenie z kontem GitHub – zezwól na dostęp do repozytorium gry).
3. Wybierz repozytorium gry i ustaw:
   - nazwa projektu (Worker): **`songster-relay`** – musi być dokładnie taka jak w `wrangler.jsonc`,
   - gałąź: ta, na której jest katalog `server/relay`,
   - **Root directory** (katalog główny, w ustawieniach budowania): **`server/relay`**,
   - polecenie wdrożenia zostaw domyślne (`npx wrangler deploy`).
   Wybierz **Save and Deploy**.
4. Po wdrożeniu panel pokaże adres w postaci `https://songster-relay.<twoja-subdomena>.workers.dev`.
   Otwórz go w przeglądarce – ma się pokazać napis `Songster relay v2`.
5. Przekaż ten adres (nie jest tajny) – trafi do `net.js` jako `RELAY_URL` (z `wss://` zamiast `https://`).
   Każda kolejna zmiana w `server/relay` wdroży się sama po wysłaniu na tę gałąź.

Z serwera mogą korzystać tylko strony z `ALLOWED_ORIGINS` w `wrangler.jsonc` (adres gry: `https://matyz55.github.io`)
oraz uruchomienie lokalne (localhost) – inne strony dostają odmowę (403).

## Limity planu darmowego (dokumentacja Cloudflare)

- 100 000 zapytań dziennie (połączenie urządzenia = zapytanie); wiadomości przychodzące przez WebSocket liczone
  w proporcji 20:1 (100 wiadomości = 5 zapytań); limity odnawiają się o północy UTC.
- Pokój bez ruchu „zasypia” i nie zużywa czasu pracy; podtrzymanie połączenia („ping”) serwer obsługuje bez budzenia pokoju.

## Sprawdzenie lokalne

```
cd server/relay && npx wrangler dev --port 8790
RELAY_TEST_URL=ws://127.0.0.1:8790 npx playwright test tests/relay.spec.mjs tests/devices.spec.mjs tests/online.spec.mjs
RELAY_TEST_URL=ws://127.0.0.1:8790 node tests/relay-protocol.mjs
```
