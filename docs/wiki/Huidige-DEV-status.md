# Huidige DEV-status — 16 december 2026

[← Wiki](README.md)

Dit is een gedateerde momentopname, geen automatische uitlezing. Controleer servers en instellingen live voor je erop bouwt. De vorige momentopname (oktober) staat in [historie](historie/DEV-status-oktober-2026.md).

## Omgeving

| Onderdeel | Waar | Stand |
|---|---|---|
| Command Center | BESCSRVDEV (VPS), cc-dev.belgianstreamerscommunity.be | main `7019570` (menu per rol), uitgerold 13/12 |
| Website | BESCSRVDEV, website-dev.belgianstreamerscommunity.be, afgeschermd | main `e07a946` (blok 3), uitgerold 13/12 |
| Discordbot | BESCSRVDEV-02 | main `d2a204d` (blok 1: discord.js 14.28.1, Node 24.24) |
| Database | Cloud Supabase DEV (`sjvzrsmrtcxxtmaxigtn`) | 181 migraties (laatste: `20261213160000` behandelaar tot 1 jaar) |

## Afgerond in december

- **Website A1b–A4**: nieuwe stijl en homepage, 16 CMS-pagina's, 27 oude blogartikels en 10 events gemigreerd, Shop-tussenstap, Mijn BESC automatisch na Discord-koppeling (migratie 179).
- **Blok 1 (veiligheid)**: pakketten bijgewerkt in CC, website en bot; geen kritieke of hoge meldingen meer.
- **Blok 2 (snelheid)**: meldingen hoogstens 1× per 5 minuten herberekend, RLS-regels geoptimaliseerd, socialrapport ingekort, ticketopruiming elk uur (migratie 180). Zie [geplande taken](../GEPLANDE_TAKEN_DATABASE.md).
- **Blok 3 (website voor bezoekers)**: Partners, Esports en Vrijwilligers als CMS-pagina's met logotegels, contactformulier na login met Linda als behandelaar, rustig herladen (migratie 181).
- **Menu per rol**: het CC-menu volgt rol én toegangsprofiel; profielen Moderator, Content & social, Evenementmedewerker en IT-support. Zie [Rollen en profielen](Rollen-en-profielen.md).

## Bewuste grenzen op DEV

- De website draait in **afgeschermde modus** (alleen testers). De publieke modus toont enkel nieuws, events en pagina's; inloggen en Mijn BESC naast de publieke site horen bij het productietraject.
- Doorverwijzingen van de oude site (58) staan klaar maar uit.
- Bescherming tegen gelekte wachtwoorden kan pas in productie (Pro-functie bij Supabase Cloud).
- Productie (eigen server, self-hosted Supabase) is een apart traject; zie het productieplan in het project.
