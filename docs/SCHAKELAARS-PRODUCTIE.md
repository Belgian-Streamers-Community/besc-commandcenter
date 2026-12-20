# Schakelaars: stand op DEV en keuze voor productie

Stand gelezen op 17/12/2026 met `schakelaars-lezen.py` (alleen naam en aan/uit). Niet vermeld in de uitlezing = **uit** (elke schakelaar staat pas aan bij exact `true`).
Kolom *Voorstel* is het voorstel van Claude; kolom *Besluit* is het besluit van Linda (17/12/2026: akkoord met de voorstellen; de AI-hub gaat weg (notitieboek #7); de MCP-koppeling blijft, zodat ieder zijn eigen ChatGPT/Claude kan gebruiken). Een schakelaar zet nooit rechten open: de database controleert altijd zelf.

Legende voorstel: **aan** · **uit** · **lancering** (aan op de dag van de publieke opening) · **later** (aan zodra de functie echt gebruikt wordt; tot dan uit).

## Website (container `besc-website`)

| Schakelaar | Wat | DEV | Voorstel | Besluit |
|---|---|---|---|---|
| BESC_WEBSITE_EXPERIENCE_ENABLED | Nieuwe stijl, menu en homepage | aan | aan | aan |
| BESC_SITE_PAGES_ENABLED | CMS-pagina's uit de CC | aan | aan | aan |
| BESC_WEBSITE_STAGING_ENABLED | Afgeschermde testsite (alleen testers) | aan | uit | uit |
| BESC_PUBLIC_WEBSITE_ENABLED | Publieke modus (nieuws, events, pagina's voor iedereen) | uit | lancering | lancering |
| BESC_PUBLIC_WEBSITE_INDEXING_ENABLED | Zoekmachines mogen indexeren | uit | lancering, na controle | lancering, na controle |
| BESC_SITE_REDIRECTS_ENABLED | 58 doorverwijzingen van de oude site en blog | uit | lancering (met de domeinoverstap) | lancering (met de domeinoverstap) |
| BESC_RELEASE_PREVIEW_ENABLED | Vrijgavevoorbeeld | uit | uit | uit |
| BESC_CREATOR_PLATFORM_ENABLED | Creators: register, aanmelden, eigen profiel | aan | later (vraagt inloggen naast de publieke modus) | later (vraagt inloggen naast de publieke modus) |
| BESC_PARTNER_PLATFORM_ENABLED | Partnermodule (vervangen door CMS-pagina's in blok 3) | aan | uit | uit |
| BESC_VACANCY_PLATFORM_ENABLED | Vacaturemodule (vervangen door CMS-pagina in blok 3) | aan | uit | uit |
| BESC_PLATFORM_INTAKE_ENABLED | Formulieren na login (Mijn BESC) | aan | later | later |
| BESC_GENERAL_CONTACT_ENABLED | Contactformulier na login | aan | later | later |
| BESC_WEBSITE_EXISTING_PORTAL_ENABLED | Ingang naar Mijn BESC / portaal | aan | later | later |
| BESC_PARTNER_DELEGATION_ENABLED | Partnerportaal (delegatie) | uit | uit | uit |

**Let op:** de publieke modus is nu alleen-lezen. De vier "later"-schakelaars werken pas in productie als inloggen naast de publieke site gebouwd is (productietraject).

## Command Center (container `command-center-web`)

| Schakelaar | Wat | DEV | Voorstel | Besluit |
|---|---|---|---|---|
| BESC_SITE_PAGES_ENABLED | Website › Pagina's beheren | aan | aan | aan |
| BESC_SITE_REDIRECTS_ENABLED | Doorverwijzingen beheren | aan | aan | aan |
| BESC_PUBLICATION_STAGING_ENABLED | Publicatie-API voor de website (artikels, events) | aan | aan | aan |
| BESC_PUBLIC_WEBSITE_READ_ENABLED | Publieke lees-API voor de website | uit | lancering | lancering |
| BESC_WEBSITE_ACCOUNT_ENABLED | Mijn BESC op de website: eigen tickets en eigen Bucks (nieuw 20/12, spoor 3) | uit | lancering | lancering |
| BESC_PUBLIC_WEBSITE_ADMIN_ENABLED | Beheer van de publieke website | aan | aan | aan |
| BESC_CREATOR_PLATFORM_ENABLED | Creatorbeheer | aan | aan (beheer kan al, de website volgt later) | aan (beheer kan al, de website volgt later) |
| BESC_PARTNER_PLATFORM_ENABLED | Partnermodule | aan | uit | uit |
| BESC_VACANCY_PLATFORM_ENABLED | Vacaturemodule | aan | uit | uit |
| BESC_PLATFORM_INTAKE_ENABLED | Aanvraagformulieren | aan | aan | aan |
| BESC_GENERAL_CONTACT_ENABLED | Contactformulier (behandelaar Linda) | aan | aan | aan |
| BESC_PARTNER_DELEGATION_ENABLED | Partnerportaal (delegatie) | uit sinds 17/12 (was aan) | uit | uit |
| BESC_TWITCH_IDENTITY_LINKING_ENABLED | Persoonlijke Twitchkoppeling | aan | aan | aan |
| BESC_EVENT_RSVP_ENABLED | "Ik kom" bij events | aan | aan | aan |
| BESC_STREAMKIT_ENABLED | StreamKit-module | aan | aan als StreamKit in gebruik is | aan als StreamKit in gebruik is |
| BESC_STREAMERBOT_REFERENCES_ENABLED | Streamer.bot-verwijzingen bij campagnes | uit | later | later |
| BESC_AGENT_WORKFLOWS_ENABLED | Uitgebreide agentwerkstromen (meerdere agents, budget) | aan | uit (verzenden naar ChatGPT-agents is weg) | uit |
| COMMANDCENTER_MCP_ENABLED | MCP-koppeling (eigen ChatGPT/Claude) | aan | aan (blijft na het weghalen van de AI-hub) | aan |
| COMMANDCENTER_AGENT_RESULTS_ENABLED | AI-opdrachten: resultaten via MCP opslaan | aan | aan | aan |
| SOCIAL_MCP_ENABLED | MCP voor socials (eigen ChatGPT/Claude) | aan | aan | aan |
| BESC_DISCORD_EVENTS_ENABLED | Discord Scheduled Events vanuit de CC | uit sinds 17/12 (was aan) | uit (bot staat ook uit; samen aanzetten) | uit (bot staat ook uit; samen aanzetten) |
| BESC_CAMPAIGNS_ENABLED | Campagnemodule | uit | later | later |
| BESC_CAMPAIGNS_BOT_ENABLED | Campagne-API voor de bot | uit sinds 17/12 (was aan) | uit (botcommando's staan uit; samen aanzetten) | uit (botcommando's staan uit; samen aanzetten) |
| BESC_CAMPAIGNS_BOT_SUBMIT_ENABLED | Inzendingen via de bot | uit sinds 17/12 (was aan) | uit (idem) | uit (idem) |
| BESC_CAMPAIGNS_PILOT_ENABLED | Campagnepilot | uit | uit | uit |
| BESC_CAMPAIGN_DISCOVERY_ENABLED | Campagnes ontdekken | uit | later | later |
| BESC_CAMPAIGN_TWITCH_COLLECTION_ENABLED | Twitchmetingen voor campagnes | uit | later | later |
| BESC_CREATOR_YOUTUBE_ENABLED | YouTube-koppeling voor creators | uit | later | later |
| BESC_CRM_BOUNDED_RECEIVE_ENABLED | CRM: berichten ontvangen | uit | later | later |
| BESC_CRM_COMMUNICATION_ENABLED | CRM: communicatie | uit | later | later |
| BESC_CRM_REVIEW_ENABLED | CRM: beoordeling | uit | later | later |
| BESC_DOSSIER_LINKS_ENABLED | Dossierkoppelingen naar documenten | uit | later | later |
| BESC_DRIVE_BROWSER_ENABLED | Google Drive bladeren in Documenten | uit | later | later |
| BESC_NEWSLETTER_PER_RECIPIENT_ENABLED | Nieuwsbrief per ontvanger versturen | uit | later (na de live proef) | later (na de live proef) |
| BESC_META_INBOX_CONSENT_ENABLED | Toestemming Facebook/Instagram-inbox | uit | later (Meta-app nog niet gepubliceerd) | later (Meta-app nog niet gepubliceerd) |
| BESC_META_PUBLISH_CONSENT_ENABLED | Toestemming Instagram-publicatie | uit | later | later |
| BESC_INSTAGRAM_PUBLICATION_ENABLED | Instagram-publicatie | uit | later | later |
| BESC_SOCIAL_INBOX_ENABLED | Socialinbox | uit | later | later |
| BESC_SOCIAL_INBOX_RECEIVE_ENABLED | Socialinbox ontvangen | uit | later | later |
| BESC_SLOT_DISCORD_NOTIFICATIONS_ENABLED | Slotberichten via Discord (anders e-mail) | uit | later, samen met de bot-slotworker | later, samen met de bot-slotworker |
| BESC_REWARDS_PREVIEW_ENABLED | BESC Bucks: voorbeeld | uit | later (Bucks-lancering) | later (Bucks-lancering) |
| BESC_REWARDS_INTAKE_ENABLED | Bucks: verdien-API | uit | later | later |
| BESC_REWARDS_ACTIVITY_ENABLED | Bucks: activiteit | uit | later | later |
| BESC_REWARDS_EARNING_ADMIN_ENABLED | Bucks: verdienregels beheren | uit | later | later |
| BESC_REWARDS_TRANSFER_ENABLED | Bucks: overschrijven | uit | later | later |
| BESC_REWARDS_TWITCH_VERIFIED_ENABLED | Bucks: Twitch-verificatie | uit | later | later |
| BESC_REWARDS_RECONCILIATION_ENABLED | Bucks: reconciliatie | uit sinds 17/12 (was aan) | uit tot de Bucks-lancering | uit tot de Bucks-lancering |

## Discordbot (container `besc-discordbot`)

| Schakelaar | Wat | DEV | Voorstel | Besluit |
|---|---|---|---|---|
| BESC_MEMBER_SYNC_ENABLED | Leden en rollen synchroniseren met de CC | aan | aan | aan |
| BESC_DISCORD_EVENTS_ENABLED | Discord Scheduled Events aanmaken | uit | later, samen met de CC | later, samen met de CC |
| BESC_DISCORD_EVENT_INTEREST_ENABLED | Interesse bij Discord-events doorgeven | uit | later | later |
| BESC_CAMPAIGN_COMMANDS_ENABLED | Campagnecommando's | uit | later, samen met de CC | later, samen met de CC |
| BESC_CAMPAIGN_SUBMISSIONS_ENABLED | Campagne-inzendingen | uit | later | later |
| BESC_REWARDS_ENABLED | BESC Bucks-commando's | uit | later (Bucks-lancering) | later (Bucks-lancering) |
| BESC_REWARDS_ACTIVITY_ENABLED | Bucks verdienen met activiteit | uit | later | later |
| BESC_SLOT_WORKER_ENABLED | Slotberichten afleveren | uit | later, samen met de CC | later, samen met de CC |

## Wat dit niet doet

Op 17/12/2026 zijn op DEV vijf CC-schakelaars uitgezet die aan stonden zonder gebruik (Discord-events, campagne-API voor de bot en inzendingen, partnerportaal, Bucks-reconciliatie). Verder verandert deze lijst niets op DEV. Een schakelaar omzetten op DEV gebeurt per stuk met het bestaande uitrolscript (CC: `besc-cc-flag`, website en bot: hun deployscript), na een aparte beslissing.
