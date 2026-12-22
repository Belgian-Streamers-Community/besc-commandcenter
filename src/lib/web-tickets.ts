/** Gedeelde logica voor de melderskant van webtickets (/tickets). */

/** Alleen terugkeren naar de ticketpagina's; elke andere waarde wordt genegeerd. */
export function ticketReturnPath(value: unknown): string | null {
  if (typeof value !== "string" || !/^\/tickets(?:\/[0-9a-z-]{1,40})?(?:\?[a-z_=0-9-]{0,40})?$/i.test(value)) return null;
  return value;
}

export const webTicketStatus: Record<string, string> = {
  open: "Ontvangen",
  in_progress: "In behandeling",
  waiting_requester: "Wacht op jouw antwoord",
  closed: "Afgesloten",
};

export const webTicketErrors: Record<string, string> = {
  discord_required: "Koppel eerst je Discord-account. Zo kunnen we je een bericht sturen als we je antwoord nodig hebben of als je ticket afgesloten is.",
  type_unavailable: "Dit tickettype is niet meer beschikbaar. Kies een ander type.",
  invalid_answers: "Niet alle verplichte vragen zijn (correct) ingevuld.",
  invalid_content: "Je bericht is leeg of te lang (maximaal 4000 tekens).",
  too_many_open: "Je hebt al 5 open tickets. Wacht tot er één afgesloten is, of reageer in een bestaand ticket.",
  rate_limited: "Even geduld: je hebt de voorbije tijd veel tickets of berichten verstuurd. Probeer het later opnieuw.",
  ticket_unavailable: "Dit ticket bestaat niet of is niet van jou.",
  ticket_closed: "Dit ticket is afgesloten. Dien een nieuw ticket in als je nog een vraag hebt.",
  discord: "Doorgaan met Discord is niet gelukt. Probeer het opnieuw.",
  upstream_unavailable: "Er ging iets mis. Probeer het opnieuw.",
};

export type WebTicketQuestion = {
  id: string; label: string; description: string; placeholder: string;
  kind: "short" | "paragraph" | "single" | "multi"; required: boolean;
  minLength?: number; maxLength?: number; maxValues?: number; options?: { value: string; label: string }[];
};
export type WebTicketType = {
  revisionId: string; typeId: string; name: string; description: string; formTitle: string;
  subjectQuestionId: string | null; questions: WebTicketQuestion[];
};

/** Prijs die het team aan dit ticket koppelde. Bevat nooit de code zelf. */
export type WebTicketPrize = {
  awardId: string; name: string; itemType: string; platform: string | null; quantity: number;
  status: string; validUntil: string | null; codeReady: boolean; openedAt: string | null;
};

/** Zet formuliervelden (q_<vraag-id>) om naar het antwoordformaat van de tickettypes. */
export function answersFromForm(type: WebTicketType, form: Pick<FormData, "get" | "getAll">): Record<string, string | string[]> {
  const answers: Record<string, string | string[]> = {};
  for (const question of type.questions) {
    const name = `q_${question.id}`;
    if (question.kind === "short" || question.kind === "paragraph") {
      answers[question.id] = String(form.get(name) ?? "").trim();
    } else {
      answers[question.id] = form.getAll(name).map(String).filter(Boolean);
    }
  }
  return answers;
}
