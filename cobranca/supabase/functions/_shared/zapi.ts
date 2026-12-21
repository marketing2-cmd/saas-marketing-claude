// Cliente mínimo da Z-API (API NÃO oficial do WhatsApp).
// As credenciais vêm só de secrets das Edge Functions — nunca do banco nem do navegador:
//   ZAPI_INSTANCE_ID, ZAPI_TOKEN, ZAPI_CLIENT_TOKEN (token de segurança da conta)
//   ZAPI_BASE_URL (opcional, padrão https://api.z-api.io)
//
// Endpoints usados (confira na documentação da Z-API antes de ir para produção):
//   POST /instances/{id}/token/{token}/send-text            { phone, message }
//   POST /instances/{id}/token/{token}/send-button-actions  { phone, message, buttonActions[] }
//   GET  /instances/{id}/token/{token}/status

export type Button = { id: string; label: string; type: 'URL' | 'REPLY' | 'CALL'; url?: string; phone?: string };

export type SendResult =
  | { ok: true; messageId: string | null; zaapId: string | null; raw: unknown }
  | { ok: false; error: string; raw?: unknown };

function cfg() {
  const instance = Deno.env.get('ZAPI_INSTANCE_ID') ?? '';
  const token = Deno.env.get('ZAPI_TOKEN') ?? '';
  const clientToken = Deno.env.get('ZAPI_CLIENT_TOKEN') ?? '';
  const base = (Deno.env.get('ZAPI_BASE_URL') ?? 'https://api.z-api.io').replace(/\/+$/, '');
  return { instance, token, clientToken, base, configured: Boolean(instance && token) };
}

export function zapiConfigured(): boolean {
  return cfg().configured;
}

async function call(path: string, init: RequestInit): Promise<{ status: number; body: any }> {
  const c = cfg();
  if (!c.configured) throw new Error('zapi_not_configured');
  const url = `${c.base}/instances/${encodeURIComponent(c.instance)}/token/${encodeURIComponent(c.token)}/${path}`;
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json');
  if (c.clientToken) headers.set('Client-Token', c.clientToken);
  const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(20_000) });
  const text = await res.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* texto puro */ }
  return { status: res.status, body };
}

function toResult(r: { status: number; body: any }): SendResult {
  const b = r.body ?? {};
  if (r.status >= 200 && r.status < 300 && (b.messageId || b.zaapId || b.id)) {
    return { ok: true, messageId: b.messageId ?? b.id ?? null, zaapId: b.zaapId ?? null, raw: b };
  }
  const err = typeof b === 'string' ? b : (b.error ?? b.message ?? JSON.stringify(b));
  return { ok: false, error: `HTTP ${r.status}: ${String(err).slice(0, 300)}`, raw: b };
}

export async function sendText(phone: string, message: string): Promise<SendResult> {
  try {
    return toResult(await call('send-text', { method: 'POST', body: JSON.stringify({ phone, message }) }));
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// Botões em API não oficial podem não renderizar em todos os aparelhos.
// Se a Z-API recusar, cai para texto simples (o link já vai no corpo da mensagem).
export async function sendWithButtons(phone: string, message: string, buttons: Button[]): Promise<SendResult> {
  if (!buttons.length) return sendText(phone, message);
  try {
    const buttonActions = buttons.slice(0, 3).map((b) => {
      const a: Record<string, string> = { id: b.id, type: b.type, label: b.label.slice(0, 20) };
      if (b.type === 'URL' && b.url) a.url = b.url;
      if (b.type === 'CALL' && b.phone) a.phone = b.phone;
      return a;
    });
    const r = toResult(await call('send-button-actions', {
      method: 'POST', body: JSON.stringify({ phone, message, buttonActions }),
    }));
    if (r.ok) return r;
    console.warn('send-button-actions falhou, enviando como texto:', r.error);
  } catch (e) {
    console.warn('send-button-actions erro, enviando como texto:', e);
  }
  return sendText(phone, message);
}

export async function instanceStatus(): Promise<{ configured: boolean; connected?: boolean; detail?: unknown }> {
  if (!zapiConfigured()) return { configured: false };
  try {
    const r = await call('status', { method: 'GET' });
    return { configured: true, connected: Boolean(r.body?.connected), detail: r.body };
  } catch (e) {
    return { configured: true, connected: false, detail: String(e) };
  }
}
