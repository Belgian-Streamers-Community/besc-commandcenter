import { parseBotClients } from "@/lib/bot-api";
import { withBotUpstream } from "@/lib/bot-api-upstream";
import { createAdminClient } from "@/lib/supabase/admin";
import { handleTicketNotificationRequest } from "@/lib/ticket-notification-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    return await withBotUpstream(fetcher => {
      const db = createAdminClient(fetcher);
      return handleTicketNotificationRequest(request, { clients: parseBotClients(process.env.BESC_BOT_CLIENTS_JSON), store: {
        async operation(org, guild, operation, data) {
          const result = await db.rpc("ticket_notification_operation", { p_org: org, p_guild: guild, p_op: operation, p_data: data });
          if (result.error || !result.data) throw Error("ticket_notification_store_unavailable");
          return result.data;
        },
      } });
    }, { signal: request.signal });
  } catch {
    return Response.json({ error: { code: "upstream_unavailable" } }, { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  }
}
