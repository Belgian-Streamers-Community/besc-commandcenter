export const ticketStatuses = { open: "Open", in_progress: "In behandeling", waiting_requester: "Wacht op aanvrager", closed: "Gesloten" } as const;
export const ticketLinkLabels: Record<string, string> = { pending: "Discord wordt gekoppeld", linked: "Discord gekoppeld", failed: "Koppeling mislukt", uncertain: "Koppeling controleren", none: "Webticket" };
export const ticketDeliveryLabels: Record<string, string> = { pending: "Wacht op verzending", leased: "Wordt verwerkt", delivered: "Afgeleverd", failed: "Aandacht nodig", uncertain: "Uitkomst controleren" };
export const ticketErrors: Record<string, string> = {
  version_conflict: "Dit ticket is intussen gewijzigd. Vernieuw de pagina en probeer opnieuw.",
  assignee_forbidden: "Deze medewerker heeft geen actuele ticketrechten.",
  ticket_closed: "Dit ticket is gesloten. Alleen herstel van een Discordopdracht is nog mogelijk.",
  thread_unavailable: "De Discordkoppeling is nog niet beschikbaar. Controleer eerst de koppeling.",
  invalid_content: "Vul een bericht van 1 tot 4000 tekens in.",
  invalid_status: "Kies een geldige ticketstatus.",
  ticket_unavailable: "Het ticket is niet beschikbaar binnen deze organisatie.",
  upstream_unavailable: "De wijziging kon niet worden opgeslagen. Probeer opnieuw.",
};
export const ticketChannelLabels: Record<string, string> = { web: "Web", discord: "Discord" };
export const ticketNotificationLabels: Record<string, string> = {
  "requester_dm:awaiting_requester": "DM aan melder · antwoord nodig",
  "requester_dm:closed": "DM aan melder · afgesloten",
  "staff_notice:new_ticket": "Teammelding · nieuw ticket",
  "staff_notice:requester_reply": "Teammelding · antwoord melder",
};
export const ticketNotificationStates: Record<string, string> = { pending: "Wacht op bot", leased: "Wordt verstuurd", delivered: "Verstuurd", failed: "Niet afgeleverd" };
