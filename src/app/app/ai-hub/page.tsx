import { redirect } from "next/navigation";

// De AI-hub (tekst genereren op kosten van BESC) is verwijderd (notitieboek #7, 17/12/2026).
// Wat blijft: agentopdrachten die je met je eigen ChatGPT of Claude afhandelt via de MCP-koppeling.
export default function Page() {
  redirect("/app/ai-hub/agents");
}
