# Documentatie Command Center — waar staat wat

Stand 16/12/2026 (blok 4: opgeruimd). Begin bij de [wiki](wiki/README.md).

| Map | Wat | Actueel? |
|---|---|---|
| `wiki/` | Handleidingen per onderdeel (rollen, dossiers, tickets, Bucks, integraties …) | Ja, actuele uitleg |
| `wiki/handleidingen/` | Technische handleidingen (back-up, herstel, richtlijnen) | Ja |
| `wiki/historie/` | Afgeronde werkpakketten, uitrolnotities en proeven | Nee, geschiedenis |
| `f0/` … `f6/`, `acceptatie/`, `crm/`, `meta/` | Ontwerp- en opleveringsdossiers per fase, met de bestanden die de CI controleert | Naslag; niet verplaatsen (de CI leest ze) |
| `contracts/` | API-afspraken (Bucks/XP, verdien-API) | Ja |
| `data-templates/` | CSV-sjablonen voor data-import | Ja |

Losse actuele beheerpagina's:

- [Schakelaars: DEV-stand en productiekeuze](SCHAKELAARS-PRODUCTIE.md)
- [Geplande taken in de database](GEPLANDE_TAKEN_DATABASE.md) — opnieuw aanmaken bij productie
- [Functionele accounts op DEV](FUNCTIONELE_ACCOUNTS_DEV.md)
- [Vaste admin-websitetoegang](VASTE_ADMIN_WEBSITETOEGANG.md)
- [Nieuwsbrief per ontvanger](NIEUWSBRIEF_PER_ONTVANGER.md)
- [Beheer (OP01)](OP01_BEHEER.md)
- [Discord-events](discord-events.md)
- [Meldingen bij social-synchronisatie](social-sync-notifications.md)
- Pakket 24/25: [acceptatiematrix](PAKKET24_ACCEPTATIEMATRIX.md), [acceptatiechecklist](PAKKET25_ACCEPTATIECHECKLIST.md), [vrijgavevoorstel](PAKKET25_VRIJGAVEVOORSTEL.md)

Een nieuw document? Zet uitleg in `wiki/` en voeg het toe aan de wiki-index. Een afgerond werkpakket gaat naar `wiki/historie/`.
