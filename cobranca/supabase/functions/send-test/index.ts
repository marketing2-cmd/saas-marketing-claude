// Ferramentas do admin na tela de Configurações:
//   { action: "status" }                     -> status da instância Z-API (sem expor credenciais)
//   { action: "send", phone, message }        -> envio REAL de teste, só para número da whitelist
import { adminClient, corsHeaders, json, userRole } from '../_shared/supabase.ts';
import { instanceStatus, sendText, zapiConfigured } from '../_shared/zapi.ts';
import { liveSecretEnabled } from '../_shared/dispatch.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const db = adminClient();
  const u = await userRole(db, req);
  if (!u || u.role !== 'admin') return json({ error: 'Apenas administradores' }, 403);

  const body = await req.json().catch(() => ({}));

  if (body.action === 'status') {
    const st = await instanceStatus();
    return json({
      zapi_configured: st.configured,
      zapi_connected: st.connected ?? false,
      live_secret_enabled: liveSecretEnabled(),
      cron_secret_configured: Boolean(Deno.env.get('CRON_SECRET')),
      webhook_secret_configured: Boolean(Deno.env.get('ZAPI_WEBHOOK_SECRET')),
    });
  }

  if (body.action === 'send') {
    if (!zapiConfigured()) return json({ error: 'Z-API não configurada (secrets ZAPI_INSTANCE_ID/ZAPI_TOKEN)' }, 400);
    const message = String(body.message ?? '').trim().slice(0, 1000);
    if (!message) return json({ error: 'Mensagem vazia' }, 400);

    const { data: phone } = await db.rpc('normalize_phone', { p: String(body.phone ?? '') });
    const { data: s } = await db.from('settings').select('test_phone_whitelist').eq('id', 1).single();
    if (!phone || !(s?.test_phone_whitelist ?? []).includes(phone)) {
      return json({ error: 'O número precisa estar na lista de números de teste' }, 400);
    }

    const { data: msg, error } = await db.from('messages').insert({
      kind: 'test', phone, body: message, mode: 'test', status: 'sending', attempts: 3,
    }).select('id').single();
    if (error) return json({ error: error.message }, 500);

    const r = await sendText(phone, message);
    await db.rpc('record_send_result', r.ok
      ? { p_message_id: msg.id, p_ok: true, p_provider_message_id: r.messageId, p_zaap_id: r.zaapId }
      : { p_message_id: msg.id, p_ok: false, p_error: r.error });
    return json(r.ok ? { ok: true, message_id: msg.id } : { ok: false, error: r.error }, r.ok ? 200 : 502);
  }

  return json({ error: 'Ação inválida' }, 400);
});
