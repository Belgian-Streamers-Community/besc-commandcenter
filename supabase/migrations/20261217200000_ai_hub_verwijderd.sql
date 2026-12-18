-- Notitieboek #7 (besluit Linda 17/12/2026): de AI-hub verdwijnt uit het Command Center.
-- Iedereen gebruikt zijn eigen AI-account; de MCP-koppeling en agentopdrachten blijven bestaan.
-- Beide tabellen waren leeg op Cloud DEV (17/12) en hebben geen afhankelijke views of functies.
drop table if exists public.ai_generations;
drop table if exists public.ai_prompt_templates;
