// Recebe os webhooks da Z-API. Configure no painel da Z-API (mesma URL nos três):
//   "Ao receber", "Status da mensagem" e "Ao enviar":
//   https://<project-ref>.supabase.co/functions/v1/zapi-webhook?secret=<ZAPI_WEBHOOK_SECRET>
//
// Este número NÃO conversa: mensagens recebidas só servem para
//   - registrar resposta / clique em botão (para as condições da régua)
//   - opt-out (SAIR) e "já paguei"
//   - responder automaticamente com o número de atendimento humano
import { adminClient, json, safeEqual } from '../_shared/supabase.ts';
import { dispatch, liveSecretEnabled, type Claimed } from '../_shared/dispatch.ts';

function pickButtonId(p: any): string | null {
  return p?.buttonsResponseMessage?.buttonId
    ?? p?.buttonReply?.buttonId
    ?? p?.listResponseMessage?.selectedRowId
    ?? null;
}

function pickText(p: any): string | null {
  return p?.text?.message
    ?? p?.buttonsResponseMessage?.message
    ?? p?.buttonReply?.message
    ?? p?.listResponseMessage?.title
    ?? p?.image?.caption
    ?? (p?.audio ? '[áudio]' : null)
    ?? (p?.document ? '[documento]' : null)
    ?? null;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = new URL(req.url);
  if (!safeEqual(url.searchParams.get('secret'), Deno.env.get('ZAPI_WEBHOOK_SECRET'))) {
    return json({ error: 'unauthorized' }, 401);
  }

  let p: any;
  try { p = await req.json(); } catch { return json({ error: 'invalid_json' }, 400); }

  const db = adminClient();
  const type = String(p?.type ?? '');

  try {
    // ---- Status: SENT / RECEIVED (entregue) / READ / PLAYED -------------------------
    if (type === 'MessageStatusCallback' || (Array.isArray(p?.ids) && p?.status)) {
      const at = p?.momment ? new Date(Number(p.momment)).toISOString() : new Date().toISOString();
      const { data, error } = await db.rpc('register_message_status', {
        p_provider_ids: p.ids ?? [], p_status: String(p.status), p_at: at,
        p_payload: { status: p.status, phone: p.phone },
      });
      if (error) throw error;
      return json({ ok: true, updated: data });
    }

    // ---- Confirmação de envio (erro de entrega, por exemplo) ------------------------
    if (type === 'DeliveryCallback') {
      const ids = [p?.messageId, p?.zaapId].map((v) => String(v ?? '')).filter((v) => /^[A-Za-z0-9_-]{4,100}$/.test(v));
      if (p?.error && ids.length) {
        const { data: msg } = await db.from('messages').select('id')
          .or(ids.flatMap((v) => [`provider_message_id.eq.${v}`, `provider_zaap_id.eq.${v}`]).join(','))
          .limit(1).maybeSingle();
        if (msg) {
          await db.from('messages').update({ status: 'failed', status_reason: String(p.error).slice(0, 500) }).eq('id', msg.id);
          await db.from('message_events').insert({ message_id: msg.id, event_type: 'failed', detail: { error: p.error } });
        }
      }
      return json({ ok: true });
    }

    // ---- Mensagem recebida ---------------------------------------------------------
    if (type === 'ReceivedCallback') {
      if (p.fromMe || p.isGroup || p.isNewsletter || p.broadcast || String(p.phone ?? '').includes('@')) {
        return json({ ok: true, ignored: true });
      }
      const { data: replies, error } = await db.rpc('register_inbound', {
        p_phone: String(p.phone ?? ''),
        p_text: pickText(p),
        p_button_id: pickButtonId(p),
        p_provider_message_id: p.messageId ?? null,
        p_reference_message_id: p.referenceMessageId ?? p?.buttonReply?.referenceMessageId ?? null,
        p_payload: { senderName: p.senderName ?? null, momment: p.momment ?? null },
      });
      if (error) throw error;

      // envia já a resposta automática (respeitando simulação/teste/produção)
      const replyId = replies?.[0]?.reply_message_id;
      if (replyId) {
        const { data: s } = await db.from('settings').select('min_seconds_between_sends').eq('id', 1).single();
        const { data: rows } = await db.rpc('claim_messages_for_sending', {
          p_limit: 1, p_live_secret_enabled: liveSecretEnabled(), p_only_id: replyId,
        });
        if (rows?.length) {
          await dispatch(db, rows as Claimed[], {
            useButtons: false, minSecondsBetween: s?.min_seconds_between_sends ?? 4, deadline: Date.now() + 30_000,
          });
        }
      }
      return json({ ok: true });
    }

    return json({ ok: true, ignored: type || 'unknown' });
  } catch (e) {
    console.error('zapi-webhook', e);
    // 500 faz a Z-API tentar de novo; o processamento é idempotente
    return json({ error: 'internal' }, 500);
  }
});
