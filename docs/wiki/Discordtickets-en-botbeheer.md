# Discordtickets en botbeheer

[← Wiki](README.md) · [Huidige DEV-status](Huidige-DEV-status.md)

## Tickets behandelen

Tickets lopen volledig via het Command Center (sinds december 2026). Melders dienen in via **/tickets** (login met Discord verplicht) en volgen daar het gesprek. Het team werkt in **Relaties & community → Tickets** (`/app/tickets`). De telling toont open tickets in de eigen organisatie, alleen voor medewerkers met `manageTickets`.

Open een ticket voor antwoorden, interne notities, toewijzing en status. Een extern antwoord ziet de melder op de ticketpagina; met "Wacht op antwoord van de melder" krijgt hij een Discord-DM. Bij sluiten krijgt hij ook een DM. Een interne notitie blijft uitsluitend in het CC. Gesprekken en notities worden 180 dagen na sluiten verwijderd (bewaartaak `besc-ticket-retention`).

Bij een nieuw ticket of een antwoord van de melder plaatst de bot een korte melding in één vast staffkanaal; dat kies je onderaan `/app/tickets` uit de kanalen die de bot meldt.

Oude Discordtickets (van vóór december 2026, met privéthreads) blijven als historiek leesbaar, maar kunnen niet meer gewijzigd worden. De vroegere Discord-ticketwerking (intakekanaal, privéthreads, panelen, Ticketing V2) is verwijderd.

## Beheer → Discordbot

Botbeheer gebruikt `manageDiscordBot` en geeft op zichzelf geen ticketinzage.

- **Serverinrichting:** naam en applicatie-ID van de server, installatielink, en wat de bot meldt: tekstkanalen en rollen.
- **Tickettypes & formulieren:** typenaam, omschrijving, volgorde en vragen (korte/lange tekst, één of meerdere keuzes, max. 5 vragen). Een concept verandert niets; met **Publiceren op webformulier** zet je een type (of een nieuwe versie) op /tickets. Uitschakelen of archiveren haalt het meteen weg.
- **Activiteit:** wie wat wijzigde aan servers en types.

## Binding

De server moet de juiste organisatie, guild en application-ID hebben; de runtimemelding van de bot controleert de applicationbinding. De bot gebruikt de scopes `bot-config:report` (kanalen, rollen, leden) en `tickets:deliver` (DM's en teammeldingen).

## Technische bronnen

- [Ticketacceptatie 16 oktober](../acceptatie/TICKETING-V2-DEV-20261016.txt).
- [Botdocumentatie](https://github.com/missrinam80-besc/besc-discordbot/tree/main/docs) in de aparte repository.

## Historie van de DEV-correcties

De bestaande migraties `20261015115523_discord_configuration_revision.sql`, `20261016062843_discord_channel_check_contract.sql`, `20261016083106_discord_ticket_intake_schema_access.sql` en `20261016102010_discord_ticket_intake_transcript.sql` ondersteunen respectievelijk stabiele configuratierevisies, correcte kanaalbinding, servicetoegang en het antwoordentranscript. De gebruiker heeft de toepassing/hertests in de ontwikkelchat bevestigd; deze documentatie-update voert ze niet opnieuw uit.
