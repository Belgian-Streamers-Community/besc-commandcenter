# Streamkit fase 1 — DEV-acceptatie (voorbereid 6 december 2026)

Status: **voorbereid, nog niet uitgevoerd.** Geen Cloud-migratie, deploy of configuratiewijziging gedaan. Zie [Streamkit](../wiki/Streamkit.md).

## Lokaal getest (cloudsandbox)
- `tests/streamkit-foundation-db.test.mts` (PGlite): rechten (alleen admin), RLS (ook andere organisatie), statusvalidatie, ping één keer geleverd, herhaalde bevestiging, vervallen opdrachten, maximum 10 open, gepubliceerde instellingen, archiveren.
- `tests/streamkit-api.test.mts`: register strikt, 404 als uit, authenticatie (verkeerd, ingetrokken, verlopen), scopes, veldcontrole, foutcodes.
- `tests/streamkit-agent.test.mts`: configuratie, besc-data.js (alleen `BESC_*`, geldige JavaScript, back-up), Streamer.bot-status, ronde met ping en instellingen.
- Agent end-to-end tegen nagebootst CC + nagebootste Streamer.bot: `--check`, `--once`, `--run`, verkeerde sleutel.
- C#-actie BESC Kit Status gecompileerd en uitgevoerd tegen een nagebootste CPH (OBS aan/uit, live, scène).
- Native replay op **PostgreSQL 16** (tijdelijke kopie zonder versiecontrole): 172 migraties, 235 RLS-tabellen, 449 functies. **De officiële replay op PostgreSQL 17 nog uit te voeren.**
- Volledige `pnpm test`, `pnpm run lint`, `pnpm run build`: zie PR.

## Uit te voeren op DEV (door Linda)
| # | Stap | Resultaat |
|---|---|---|
| 1 | Migratie op Cloud DEV, historie 172 → 173 | |
| 2 | Webdeploy, gezonde webcontainer | |
| 3 | Zonder vlag: menu-item niet zichtbaar, `/app/beheer/streamkit` en `/api/v1/streamkit/settings` geven 404 | |
| 4 | `BESC_STREAMKIT_ENABLED=true` (alleen configuratie): menu-item zichtbaar voor admin, niet voor Bestuur/Crew | |
| 5 | Kit toevoegen, sleutel maken, register zetten | |
| 6 | Agent `--check` en `--once` op de streampc: kit Online, OBS/Streamer.bot verbonden, juiste scène | |
| 7 | Verbindingstest (ping) → Beantwoord | |
| 8 | Agent stoppen → binnen 15 s *Verbinding verloren*, na 5 min *Offline* | |
| 9 | Ander netwerk (gsm-hotspot): agent blijft melden zonder poorten open te zetten | |
| 10 | Kit archiveren → agent meldt "kit gearchiveerd" | |
