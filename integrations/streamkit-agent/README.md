# BESC Kit-agent — Streamkit fase 1

Klein programma voor de streampc van de BESC mobiele streamkit. Het verbindt de kit met het Command Center (CC) zonder dat er op de streampc of op het eventnetwerk een poort open moet: de agent maakt alleen **uitgaande** verbindingen.

| Wat | Hoe |
|---|---|
| Status melden | elke 3 s naar `POST /api/v1/streamkit/status`: agentversie, Streamer.bot verbonden, OBS verbonden, live, scène |
| OBS-status lezen | via de Streamer.bot WebSocket-server (127.0.0.1:8080) en de actie **BESC Kit Status** (`BESC-Kit-Status-import.txt`) |
| Opdrachten | fase 1: alleen `ping` (verbindingstest). Elke opdracht wordt bevestigd (`POST commands/ack`) |
| Instellingen | als het CC een nieuwere versie meldt: `GET settings` → `besc-data.js` atomair herschrijven (back-up in `backups/`, laatste 10). Fase 1 publiceert nog niets, dus de agent schrijft niets. |

Geen afhankelijkheden, geen luisterpoort, geen geheimen in de logs (de sleutel wordt nooit getoond). Valt het internet of het CC weg, dan blijft de kit gewoon werken met de laatste `besc-data.js`.

## Vereisten
- **Node.js 22 of nieuwer** (ingebouwde WebSocket). Portable: pak de officiële Windows-zip van nodejs.org (LTS, x64) uit in `kit\node\` zodat `kit\node\node.exe` bestaat. Niets installeren nodig.
- Streamer.bot WebSocket-server aan (127.0.0.1:8080, Auto Start).
- In het CC: functie aan (`BESC_STREAMKIT_ENABLED=true`), een kit aangemaakt in **Beheer → Streamkit**, en een sleutel in het register `BESC_STREAMKIT_CLIENTS_JSON`.

## Inrichten
1. Kopieer deze map naar `kit\agent\` van de streamkit.
2. Importeer `BESC-Kit-Status-import.txt` in Streamer.bot (Import → plakken → Import). Eén actie, geen triggers; ze verandert niets aan OBS.
3. Kopieer `agent.example.env` naar `agent.private.env` en vul `BESC_STREAMKIT_KEY` in. Deel dat bestand nooit (niet in chat, niet in Git).
4. Controle zonder netwerk: `04-Agent.cmd --check`
5. Eén proefronde: `04-Agent.cmd --once` → in het CC staat de kit op **Online**.
6. Laten draaien tijdens een stream: `04-Agent.cmd` (sluit het venster of Ctrl+C om te stoppen).

## Sleutel maken (admin, in de CC-repo)
```
node ops/create-streamkit-client.mjs --create --id besc-kit-1 --org <organisatie-uuid> --kit <kit-ID uit Beheer → Streamkit> --expires 2027-12-31T23:59:59Z --output-prefix <afgeschermd pad>\besc-kit-1
```
Dat maakt alleen twee lokale bestanden: `.private.env` (de sleutel, voor de streampc) en `.registry.json` (het registervoorstel met alleen de hash, voor `BESC_STREAMKIT_CLIENTS_JSON` op de server). Er wordt niets geregistreerd. Intrekken: `"revoked": true` in het register, of de kit archiveren in het CC.

## Meldingen
| Melding | Betekenis |
|---|---|
| Sleutel geweigerd | sleutel onbekend, ingetrokken of verlopen → register op de server nakijken |
| Streamkit-API staat uit | `BESC_STREAMKIT_ENABLED` staat niet aan, of het adres klopt niet |
| Kit gearchiveerd | de kit is in het CC gearchiveerd |
| Geen verbinding | internet of adres; de agent probeert opnieuw (tot elke 60 s) |
| OBS: onbekend | Streamer.bot verbonden maar de actie **BESC Kit Status** antwoordt niet (niet geïmporteerd?) |

## Testen
`tests/streamkit-agent.test.mts` (configuratie, besc-data.js, Streamer.bot-status, ronde met opdrachten en instellingen). C#-actie gecompileerd tegen een nagebootste CPH (Mono, C# 7).
