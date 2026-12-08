// Regras puras da cobranca FARO (mesmo arquivo publicado no remoto).
const KNOWN_STATUS = new Set(['trialing', 'active', 'past_due', 'unpaid', 'paused', 'canceled']);
const BLOCKING_STATUS = new Set(['active', 'trialing', 'past_due']);

export const normalizedStatus = value => (KNOWN_STATUS.has(value) ? value : 'inactive');

const idOf = value => (typeof value === 'string' ? value : value?.id || null);

export const subscriptionPeriodEnd = subscription => {
  const seconds = subscription?.items?.data?.[0]?.current_period_end ?? subscription?.current_period_end ?? null;
  return typeof seconds === 'number' && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;
};

export const subscriptionIdFrom = object => {
  if (!object) return null;
  if (object.object === 'subscription') return object.id || null;
  return idOf(object.subscription) || idOf(object.parent?.subscription_details?.subscription) || null;
};

export const hasBlockingSubscription = row => Boolean(row?.stripe_subscription_id && BLOCKING_STATUS.has(row.status));

// Trial so na primeira vez: dias vindos do banco (faro_trial_days_for); 0 = sem trial.
export const checkoutTrialParams = days => {
  const n = Number(days);
  return Number.isInteger(n) && n > 0 ? { trial_period_days: n, trial_settings: { end_behavior: { missing_payment_method: 'cancel' } } } : {};
};

// Só dispensa cartão quando os parâmetros realmente concedem teste.
export const paymentCollectionFor = days =>
  checkoutTrialParams(days).trial_period_days ? 'if_required' : 'always';

export const stripeFailure = error => {
  const type = String(error?.type || '');
  if (type === 'StripeCardError') {
    return { status: 402, body: { error: 'O pagamento não foi aceito. Confira o cartão e tente de novo.' } };
  }
  if (type.startsWith('Stripe')) {
    return { status: 502, body: { error: 'O provedor de pagamento não respondeu como esperado. Tente de novo em instantes.' } };
  }
  return { status: 500, body: { error: 'Algo deu errado do nosso lado. Tente de novo em instantes.' } };
};
// ---------- Mercado Pago (ADR 0011) ---------------------------------------------------------------
// Tudo aqui é regra pura (sem rede, sem segredo), igual ao bloco do Stripe acima.
// Fatos da documentação do Mercado Pago, lidos em 26/10/2026, NÃO testados contra
// a API real: sem prova, o comportamento é "não provado" (regra 8 do repositório).

export const MP_API_BASE = 'https://api.mercadopago.com';
// Preço da assinatura mensal (ADR 0010): R$ 22,99/mês, sem plano, cobrança recorrente.
export const MP_MONTHLY_AMOUNT = 22.99;
export const MP_CURRENCY = 'BRL';

// Estado cru do Mercado Pago -> status do Faro (coluna `status` de faro_subscriptions).
// `mp_status` guarda o estado cru; estados desconhecidos devolvem null e NÃO mudam
// o status do Faro. "cancelled" (com dois l) e "canceled" são o mesmo estado.
const MP_STATUS_MAP = { pending: 'pending', authorized: 'active', paused: 'paused', canceled: 'canceled', cancelled: 'canceled' };
export const mapMpPreapprovalStatus = value => MP_STATUS_MAP[String(value || '').toLowerCase()] || null;

// Preapproval vivo para o checkout: autorizado (já assinou) ou pendente (autorização em aberto).
const MP_LIVE_STATUS = new Set(['authorized', 'pending']);
export const hasMpLivePreapproval = row => Boolean(row?.mp_preapproval_id && MP_LIVE_STATUS.has(String(row?.mp_status || '').toLowerCase()));

// Fim do período pago de um preapproval (para `current_period_end`).
// NÃO PROVADO (dedução): a resposta do GET /preapproval pode trazer `next_payment_date`
// (próxima cobrança); quando ela existe e é uma data futura válida, ela é o fim do
// período pago. Sem ela, cai no ciclo mensal a partir de agora (assinatura mensal).
// O teste real de R$ 1,00 precisa confirmar o que o GET /preapproval devolve.
export const mpPeriodEndFrom = (preapproval, nowMs = Date.now()) => {
  const next = preapproval?.next_payment_date ? Date.parse(String(preapproval.next_payment_date)) : NaN;
  if (Number.isFinite(next) && next > nowMs) return new Date(next).toISOString();
  return new Date(nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();
};

// Método de pagamento devolvido pelo GET /preapproval (campo
// `payment_method_id` da RESPOSTA; não existe campo equivalente no corpo
// do POST /preapproval — o pagador escolhe o meio na página do
// init_point). "pix" → Pix Automático (débito recorrente); bandeiras de
// cartão → "card"; "account_money" → saldo em conta; qualquer outro valor
// conhecido → "other"; ausente → null (não apaga o método já gravado).
// NÃO PROVADO que o GET /preapproval devolve `payment_method_id: "pix"`
// para assinaturas Pix (o exemplo da referência mostra "master").
export const MP_PAYMENT_METHODS = Object.freeze(['pix', 'card', 'account_money', 'other']);
const MP_CARD_METHODS = new Set(['visa', 'master', 'mastercard', 'amex', 'americanexpress', 'elo', 'hipercard', 'hiper', 'diners', 'discover', 'jcb', 'cabal', 'maestro', 'debvisa', 'debmaster']);
export const mapMpPaymentMethod = value => {
  const v = String(value || '').trim().toLowerCase();
  if (!v) return null;
  if (v === 'pix') return 'pix';
  if (v === 'account_money') return 'account_money';
  if (MP_CARD_METHODS.has(v)) return 'card';
  return 'other';
};

// Assinatura do webhook do Mercado Pago (x-signature: `ts=...;v1=...`, mais x-request-id).
// Formato do manifesto, segundo a documentação do Mercado Pago:
//   `id:{data.id};request-id:{x-request-id};ts:{ts};`
// HMAC-SHA256 com MP_WEBHOOK_SECRET, em hexadecimal. NÃO PROVADO contra um webhook
// real. Sem x-request-id, a documentação manda omitir o segmento ausente do
// manifesto (`id:{data.id};ts:{ts};`) — também não provado.
// O formato "legado" (`{data.id}{ts}`) NÃO é documentado e foi removido em
// 08/12/2026 (revisão, N7): sem fonte, não há o que verificar contra ele;
// o teste real dirá qual formato chega de verdade.
export const parseMpSignature = header => {
  if (typeof header !== 'string') return null;
  const parts = Object.fromEntries(header.split(',').map(p => {
    const i = p.indexOf('=');
    return i < 0 ? [p.trim(), ''] : [p.slice(0, i).trim(), p.slice(i + 1).trim()];
  }));
  if (!parts.ts || !parts.v1) return null;
  return { ts: parts.ts, v1: parts.v1.toLowerCase() };
};

const hexOf = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');

const timingSafeEqualHex = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

export const verifyMpSignature = async ({ secret, requestId, notificationId, ts, v1 }) => {
  if (!secret || !notificationId || !ts || !v1) return false;
  const key = await globalThis.crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sign = async manifest => hexOf(await globalThis.crypto.subtle.sign(
    'HMAC', key, new TextEncoder().encode(manifest)));
  // Manifesto documentado; sem x-request-id, o manifesto sem o segmento
  // request-id (regra da documentação de omitir segmentos ausentes).
  if (requestId && timingSafeEqualHex(await sign(`id:${notificationId};request-id:${requestId};ts:${ts};`), v1)) return true;
  if (!requestId && timingSafeEqualHex(await sign(`id:${notificationId};ts:${ts};`), v1)) return true;
  return false;
};
