// Executado pelo Supabase Cron a cada 5 minutos (ver migração *_cron.sql),
// ou manualmente por um admin pelo botão "Executar agora".
// 1) planeja as mensagens da régua  2) envia o lote da fila
import { adminClient, corsHeaders, json, safeEqual, userRole } from '../_shared/supabase.ts';
import { dispatch, liveSecretEnabled, type Claimed } from '../_shared/dispatch.ts';

const TIME_BUDGET_MS = 110_000;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const db = adminClient();
  const started = Date.now();

  // Autorização: secret do cron OU usuário admin logado
  const viaCron = safeEqual(req.headers.get('x-cron-secret'), Deno.env.get('CRON_SECRET'));
  if (!viaCron) {
    const u = await userRole(db, req);
    if (!u || u.role !== 'admin') return json({ error: 'unauthorized' }, 401);
  }

  const { data: settings, error: sErr } = await db.from('settings').select('*').eq('id', 1).single();
  if (sErr || !settings) return json({ error: 'settings_not_found' }, 500);

  const { data: run } = await db.from('automation_runs')
    .insert({ mode: settings.send_mode, note: viaCron ? 'cron' : 'manual' }).select('id').single();

  let planned = 0, sent = 0, failed = 0;
  let note = viaCron ? 'cron' : 'manual';
  try {
    const { data: p, error: pErr } = await db.rpc('plan_due_messages');
    if (pErr) throw new Error(`plan_due_messages: ${pErr.message}`);
    planned = p ?? 0;

    const live = liveSecretEnabled();
    if (settings.send_mode === 'live' && !live) note += ' | live bloqueado: secret ZAPI_LIVE_ENABLED != true';

    // envia em lotes até acabar a fila ou o tempo
    while (Date.now() - started < TIME_BUDGET_MS - 20_000) {
      const { data: rows, error: cErr } = await db.rpc('claim_messages_for_sending', {
        p_limit: settings.batch_size, p_live_secret_enabled: live,
      });
      if (cErr) throw new Error(`claim: ${cErr.message}`);
      if (!rows?.length) break;
      const r = await dispatch(db, rows as Claimed[], {
        useButtons: settings.use_buttons,
        minSecondsBetween: settings.min_seconds_between_sends,
        deadline: started + TIME_BUDGET_MS,
      });
      sent += r.sent; failed += r.failed;
      if (rows.length < settings.batch_size) break;
    }
  } catch (e) {
    note += ` | erro: ${e instanceof Error ? e.message : String(e)}`;
    console.error(e);
  }

  if (run?.id) {
    await db.from('automation_runs').update({
      finished_at: new Date().toISOString(), planned, sent, failed, note,
    }).eq('id', run.id);
  }
  return json({ planned, sent, failed, mode: settings.send_mode, note });
});
