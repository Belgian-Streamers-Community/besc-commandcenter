import { handleStreamkit, parseStreamkitClients, type StreamkitClient, type StreamkitOperation } from '@/lib/streamkit-api';
import { createAdminClient } from '@/lib/supabase/admin';
import { withBotUpstream } from '@/lib/bot-api-upstream';

// Streamkit fase 1 — kit-agent: POST status, GET settings, POST commands/ack. Standaard uit (BESC_STREAMKIT_ENABLED).
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const disabled = () => Response.json({ error: { code: 'not_found' } }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
  if (process.env.BESC_STREAMKIT_ENABLED !== 'true') return disabled();
  const { path } = await context.params;
  try {
    return await withBotUpstream(fetcher => handleStreamkit(request, path, {
      enabled: true,
      clients: () => parseStreamkitClients(process.env.BESC_STREAMKIT_CLIENTS_JSON),
      call: async (client: StreamkitClient, op: StreamkitOperation, data: Record<string, unknown>) => {
        const r = await createAdminClient(fetcher).rpc('streamkit_agent_operation', { p_org: client.organizationId, p_kit: client.kitId, p_client: client.id, p_op: op, p_data: data });
        if (r.error || !r.data || typeof r.data !== 'object') throw Error('upstream_unavailable');
        return r.data as Record<string, unknown>;
      },
    }), { signal: request.signal });
  } catch { return Response.json({ error: { code: 'upstream_unavailable' } }, { status: 503, headers: { 'Cache-Control': 'no-store' } }); }
}
export const GET = handle;
export const POST = handle;
