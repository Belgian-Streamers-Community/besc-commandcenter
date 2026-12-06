# Streamkit — BESC mobiele streamkit koppelen aan het Command Center

[← Wiki-startpagina](README.md)

De BESC mobiele streamkit (portable OBS, Streamer.bot, Speaker.bot en het overlaypakket) draait lokaal op een streampc of event-pc. Deze module verbindt die kit met het Command Center, zodat instellingen en bediening later centraal kunnen. De kit blijft altijd zelfstandig werken; het CC is een extra laag, geen voorwaarde om te streamen.

## Fase 1 — fundament (deze versie)

| Onderdeel | Wat |
|---|---|
| Beheer → **Streamkit** | Kits toevoegen, hernoemen, archiveren; live status (online, OBS, Streamer.bot, live, scène, agentversie); verbindingstest (ping) en recente opdrachten. Alleen admins. |
| Kit-API | `POST /api/v1/streamkit/status`, `GET /api/v1/streamkit/settings`, `POST /api/v1/streamkit/commands/ack`. Eén sleutel per kit (`bsk_…`), alleen als hash in `BESC_STREAMKIT_CLIENTS_JSON`. Scopes: `streamkit:status:write`, `streamkit:settings:read`, `streamkit:commands:receive`. 120 aanvragen/min per kit. |
| Kit-agent | `integrations/streamkit-agent/` — Node.js 22+, geen afhankelijkheden, alleen uitgaande verbindingen. Zie de [README van de agent](../../integrations/streamkit-agent/README.md). |
| Database | `streamkit_kits`, `streamkit_status`, `streamkit_settings`, `streamkit_commands` (RLS: alleen admins lezen; schrijven via functies). Migratie `20261206150000_streamkit_foundation.sql`. |
| Vlag | `BESC_STREAMKIT_ENABLED` — standaard uit. Uit = menu-item verborgen, pagina en API geven 404. |

**Geen effect op de stream in fase 1.** De enige opdracht is `ping`; de agent verandert niets aan OBS of Streamer.bot. Instellingen publiceren bestaat nog niet, dus de agent schrijft `besc-data.js` niet.

## Inrichten op DEV (na merge en image-bouw)
1. Migratie `20261206150000_streamkit_foundation.sql` op Cloud DEV (historie 172 → 173).
2. Webdeploy (`bash deploy-dev.sh` op BESCSRVDEV).
3. Alleen-configuratiewijziging: `BESC_STREAMKIT_ENABLED=true` in `.env.production`, web hermaken met dezelfde image.
4. In **Beheer → Streamkit** een kit toevoegen en de kit-ID kopiëren.
5. Lokaal een sleutel maken met `ops/create-streamkit-client.mjs` (zie de agent-README). Het registervoorstel als JSON-array in `BESC_STREAMKIT_CLIENTS_JSON` zetten (alleen-configuratiewijziging, web hermaken).
6. Op de streampc: agent inrichten (README), `04-Agent.cmd --check`, dan `--once`.
7. Controle: kit **Online**, OBS/Streamer.bot **Verbonden**, scène klopt; **Verbindingstest (ping)** → status *Beantwoord* binnen enkele seconden.

## Veiligheid
- De streampc krijgt nooit een Supabase-sleutel; alleen een kit-sleutel met smalle scopes. Intrekken: `revoked: true` in het register of de kit archiveren (open opdrachten vervallen meteen).
- Opdrachten vervallen na 2 minuten; maximaal 10 open per kit; een opdracht wordt één keer geleverd en een herhaalde bevestiging verandert niets.
- Statusdetails zijn begrensd (4 kB); geen chatinhoud, geen tokens.

## Volgende fasen
2. Instellingen van de overlays in het CC (concept → publiceren → agent schrijft `besc-data.js`), assetbibliotheek.
3. Controleborden voor streamregie en moderatoren (scènes, quiz, tier list, goals, subathon) via dezelfde opdrachtenwachtrij.
4. Kijkersfuncties (quiz-kijkerspagina, bingo).
