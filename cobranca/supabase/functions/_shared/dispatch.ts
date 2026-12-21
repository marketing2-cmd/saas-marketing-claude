import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.1';
import { sendText, sendWithButtons, type Button } from './zapi.ts';

export type Claimed = { id: string; phone: string; body: string; buttons: Button[]; mode: string; kind: string };

export const liveSecretEnabled = () => Deno.env.get('ZAPI_LIVE_ENABLED') === 'true';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Envia mensagens já reservadas por claim_messages_for_sending.
// - simulation: nada sai da plataforma; gera um id fictício "sim-..."
// - test/live:  chama a Z-API (o banco já garantiu whitelist / validação / secret)
export async function dispatch(
  db: SupabaseClient, rows: Claimed[], opts: { useButtons: boolean; minSecondsBetween: number; deadline: number },
) {
  const out = { sent: 0, failed: 0 };
  for (let i = 0; i < rows.length; i++) {
    const m = rows[i];
    if (Date.now() > opts.deadline) {
      // sem tempo: devolve para a fila em vez de deixar preso em 'sending'
      await db.rpc('record_send_result', { p_message_id: m.id, p_ok: false, p_error: 'deadline_requeue' });
      continue;
    }

    let result;
    if (m.mode === 'simulation') {
      result = { ok: true as const, messageId: `sim-${crypto.randomUUID()}`, zaapId: null };
    } else if (m.mode === 'test' || m.mode === 'live') {
      result = opts.useButtons && m.buttons?.length
        ? await sendWithButtons(m.phone, m.body, m.buttons)
        : await sendText(m.phone, m.body);
    } else {
      result = { ok: false as const, error: `modo inválido: ${m.mode}` };
    }

    const { error } = await db.rpc('record_send_result', result.ok
      ? { p_message_id: m.id, p_ok: true, p_provider_message_id: result.messageId, p_zaap_id: result.zaapId }
      : { p_message_id: m.id, p_ok: false, p_error: result.error });
    if (error) console.error('record_send_result', m.id, error.message);
    result.ok ? out.sent++ : out.failed++;

    // intervalo com variação entre envios reais (reduz risco de bloqueio do número)
    if (m.mode !== 'simulation' && i < rows.length - 1) {
      const base = opts.minSecondsBetween * 1000;
      await sleep(base + Math.floor(Math.random() * base));
    }
  }
  return out;
}
