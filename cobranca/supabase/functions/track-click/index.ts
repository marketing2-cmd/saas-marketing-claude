// Link de pagamento rastreado: registra o clique (condição "clicou?" da régua)
// e redireciona para o link real da cobrança.
import { adminClient } from '../_shared/supabase.ts';

// Robôs de pré-visualização de link não contam como clique
const BOT_UA = /(whatsapp|facebookexternalhit|facebot|telegrambot|slackbot|twitterbot|discordbot|bot\b|crawler|spider|preview)/i;

const notFound = () => new Response(
  '<!doctype html><meta charset="utf-8"><title>Link indisponível</title><p>Este link de pagamento não está mais disponível. Entre em contato com a empresa.</p>',
  { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
);

Deno.serve(async (req) => {
  const token = new URL(req.url).searchParams.get('t') ?? '';
  if (!/^[a-f0-9]{24}$/.test(token)) return notFound();

  const db = adminClient();
  const ua = req.headers.get('user-agent') ?? '';
  const isBot = req.method === 'HEAD' || BOT_UA.test(ua);

  let target: string | null = null;
  if (isBot) {
    const { data } = await db.from('messages').select('invoice_id').eq('click_token', token).maybeSingle();
    if (data?.invoice_id) {
      const { data: inv } = await db.from('invoices').select('payment_link').eq('id', data.invoice_id).maybeSingle();
      target = inv?.payment_link ?? null;
    }
  } else {
    const { data } = await db.rpc('register_click', { p_token: token });
    target = data ?? null;
  }

  // só redireciona para http(s) — evita javascript:/data: e afins
  if (!target || !/^https?:\/\//i.test(target)) return notFound();
  return new Response(null, { status: 302, headers: { Location: target, 'Cache-Control': 'no-store' } });
});
