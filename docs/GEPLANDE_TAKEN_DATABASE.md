# Geplande taken in de database (pg_cron)

Deze taken staan **niet** in de migraties: ze zijn per omgeving met de hand ingesteld. Bij de opbouw van productie (self-hosted Supabase) moeten ze opnieuw worden aangemaakt.

| Naam | Schema | Opdracht | Waarom |
|---|---|---|---|
| `besc-ticket-retention` | `17 * * * *` (elk uur, op :17) | `select public.purge_support_tickets();` | Verwijdert gesloten tickets waarvan de bewaartermijn (`purge_at`) voorbij is, max. 100 per keer. |
| `besc-cron-logboek-opruimen` | `43 3 * * *` (dagelijks 03:43 UTC) | `delete from cron.job_run_details where end_time < now() - interval '7 days'` | Houdt het cron-logboek klein. |

Aanmaken op een nieuwe omgeving:

```sql
select cron.schedule('besc-ticket-retention', '17 * * * *', $$select public.purge_support_tickets();$$);
select cron.schedule('besc-cron-logboek-opruimen', '43 3 * * *', $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);
```

Geschiedenis: tot 13/12/2026 liep de ticketopruiming elke minuut (10.080 runs per week, 15 MB logboek). Blok 2 bracht dat naar elk uur. Een tickettermijn telt in dagen, dus een uur later opruimen maakt geen verschil voor de privacy.
