import { withSupabase } from 'npm:@supabase/server@1.4.1';
import {
  hasMpLivePreapproval,
  MP_API_BASE,
  MP_MONTHLY_AMOUNT,
  MP_CURRENCY
} from '../_shared/faro-billing.js';
import { readTextLimited } from '../_shared/faro-http.js';

const mpAccessToken = Deno.env.get('MP_ACCESS_TOKEN') || '';
const appUrl = Deno.env.get('FARO_APP_URL') || '';
const MP_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 1_024;

const json = (body: unknown, status = 200) => Response.json(body, { status });

// Checkout do Faro no Mercado Pago (ADR 0011): cria uma assinatura recorrente
// SEM plano via POST /preapproval e devolve o init_point para o app abrir.
// O teste de 2 dias é concedido pelo próprio Faro (ADR 0010), sem cartão:
// com trial disponível, a primeira cobrança é adiada para o fim do trial
// (auto_recurring.start_date — DEDUÇÃO, NÃO PROVADO que o Mercado Pago
// respeita o start_date; o teste real de R$ 1,00 precisa confirmar).
// payer_email é sempre o e-mail da conta no JWT — nunca vem do cliente.
export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);
    const userId = String(ctx.userClaims?.id || ctx.jwtClaims?.sub || '');
    if (!userId) return json({ error: 'Sessão inválida.' }, 401);
    if (ctx.jwtClaims?.is_anonymous === true) return json({ error: 'Crie sua conta com e-mail para assinar.' }, 403);
    if (!(Deno.env.get('FARO_BILLING_ENABLED') === 'true')) return json({ error: 'Cobrança ainda não aberta.' }, 503);
    if (!mpAccessToken || !appUrl) return json({ error: 'Cobrança ainda não configurada.' }, 503);
    if (!/^https:\/\/[^\s]+$/.test(appUrl)) return json({ error: 'Cobrança ainda não configurada.' }, 503);

    // Escolha do método no app ("pix" | "card") — só UX: NÃO existe campo
    // de método no POST /preapproval do Mercado Pago (o pagador escolhe o
    // meio na página do init_point), por isso o campo é validado e NÃO é
    // enviado ao Mercado Pago. O método de verdade é o que o webhook grava
    // a partir do GET /preapproval (mp_payment_method). Sem o campo, o
    // fluxo continua idêntico ao de cartão.
    const rawBody = await readTextLimited(req, MAX_BODY_BYTES);
    if (!rawBody.ok) return json({ error: 'Pedido grande demais.' }, 413);
    let reqBody: any = null;
    try { reqBody = JSON.parse(rawBody.text); } catch { reqBody = null; }
    const paymentMethod = reqBody?.payment_method === 'pix' || reqBody?.payment_method === 'card' ? reqBody.payment_method : null;
    if (reqBody && reqBody.payment_method !== undefined && !paymentMethod) return json({ error: 'Método de pagamento inválido.' }, 400);

    const email = String(ctx.jwtClaims?.email || ctx.userClaims?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Crie sua conta com e-mail para assinar.' }, 403);

    const { data: existing, error: readError } = await ctx.supabaseAdmin
      .from('faro_subscriptions')
      .select('mp_preapproval_id,mp_status,status')
      .eq('user_id', userId)
      .maybeSingle();
    if (readError) return json({ error: 'Não foi possível preparar a assinatura.' }, 500);

    // Já tem preapproval vivo: autorizado = já assinou; pendente = devolve o
    // init_point relido (não cria outra — armadilha da assinatura duplicada).
    // Exceção: pagamento em atraso (past_due/unpaid) — o preapproval está
    // autorizado, mas a cobrança falha; o botão "Atualizar pagamento" do app
    // manda para cá. Cancela o preapproval antigo ANTES de criar outro, para
    // não duplicar a assinatura; se o cancelamento falhar, aborta (falha
    // fechada). Sem isso, o checkout devolveria 409 e o botão não faria nada.
    if (hasMpLivePreapproval(existing)) {
      if (String(existing?.mp_status || '').toLowerCase() === 'authorized') {
        if (existing?.status === 'past_due' || existing?.status === 'unpaid') {
          try {
            const cancel = await fetch(`${MP_API_BASE}/preapproval/${encodeURIComponent(String(existing?.mp_preapproval_id))}`, {
              method: 'PUT',
              headers: { Authorization: `Bearer ${mpAccessToken}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'cancelled' }),
              signal: AbortSignal.timeout(MP_TIMEOUT_MS)
            });
            if (cancel.status === 404) {
              // Já não existe no Mercado Pago: segue para o novo checkout.
            } else {
              if (!cancel.ok) return json({ error: 'O provedor de pagamento não respondeu como esperado. Tente de novo em instantes.' }, 502);
              const cancelled = await cancel.json().catch(() => null);
              if (!['canceled', 'cancelled'].includes(String(cancelled?.status || ''))) {
                return json({ error: 'O cancelamento não foi confirmado. Tente de novo.' }, 502);
              }
            }
          } catch {
            return json({ error: 'O provedor de pagamento não respondeu como esperado. Tente de novo em instantes.' }, 502);
          }
        } else {
          return json({ error: 'Você já tem uma assinatura ativa.' }, 409);
        }
      }
      try {
        const reread = await fetch(`${MP_API_BASE}/preapproval/${encodeURIComponent(String(existing?.mp_preapproval_id))}`, {
          headers: { Authorization: `Bearer ${mpAccessToken}` },
          signal: AbortSignal.timeout(MP_TIMEOUT_MS)
        });
        if (!reread.ok) return json({ error: 'Não foi possível preparar a assinatura.' }, 502);
        const current = await reread.json();
        if (String(current?.status || '').toLowerCase() === 'authorized') {
          return json({ error: 'Você já tem uma assinatura ativa.' }, 409);
        }
        if (String(current?.status || '').toLowerCase() === 'pending' && typeof current?.init_point === 'string' && current.init_point) {
          return json({ url: current.init_point, reused: true });
        }
      } catch {
        return json({ error: 'Não foi possível preparar a assinatura.' }, 502);
      }
    }

    try {
      const { data: reservation, error: reserveError } = await ctx.supabaseAdmin
        .rpc('faro_reserve_checkout', { p_user_id: userId })
        .single();
      if (reserveError || !reservation) return json({ error: 'Não foi possível preparar a assinatura.' }, 500);
      const decision = (reservation as { decision: string }).decision;
      if (decision === 'deleting') return json({ error: 'Sua conta está sendo excluída.' }, 409);
      if (decision === 'reuse') return json({ url: (reservation as { checkout_url: string }).checkout_url, reused: true });
      if (decision === 'busy') return json({ error: 'Seu pagamento já está sendo preparado. Tente de novo em instantes.' }, 409);

      // Trial UMA vez por pessoa: o banco decide (e-mail normalizado + histórico de assinatura). 0 = sem trial.
      const { data: trialDaysData, error: trialError } = await ctx.supabaseAdmin.rpc('faro_trial_days_for', { p_user_id: userId });
      if (trialError) {
        await ctx.supabaseAdmin.rpc('faro_release_checkout', { p_user_id: userId });
        return json({ error: 'Não foi possível preparar a assinatura.' }, 500);
      }
      const trialDays = Number(trialDaysData) > 0 ? Number(trialDaysData) : 0;

      // Chave estável por (usuário, janela de 30 min): duplo toque não cria dois preapprovals.
      const windowMs = 30 * 60 * 1000;
      const windowIndex = Math.floor(Date.now() / windowMs);
      const expiresAt = new Date((windowIndex + 1) * windowMs + 30 * 60 * 1000).toISOString();
      let preapproval: any;
      try {
        const res = await fetch(`${MP_API_BASE}/preapproval`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${mpAccessToken}`,
            'Content-Type': 'application/json',
            'X-Idempotency-Key': `faro-mp-preapproval-${userId}-${windowIndex}`
          },
          body: JSON.stringify({
            reason: 'Faro 2.0 — assinatura mensal',
            status: 'pending',
            external_reference: userId,
            payer_email: email,
            back_url: `${appUrl}?faro_cobranca=retorno`,
            auto_recurring: {
              frequency: 1,
              frequency_type: 'months',
              transaction_amount: MP_MONTHLY_AMOUNT,
              currency_id: MP_CURRENCY,
              // Com trial, a primeira cobrança cai no fim do trial (dedução, não provado).
              ...(trialDays > 0 ? { start_date: new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000).toISOString() } : {})
            }
          }),
          signal: AbortSignal.timeout(MP_TIMEOUT_MS)
        });
        if (!res.ok) {
          await ctx.supabaseAdmin.rpc('faro_release_checkout', { p_user_id: userId });
          return json({ error: 'O provedor de pagamento não respondeu como esperado. Tente de novo em instantes.' }, 502);
        }
        preapproval = await res.json();
      } catch {
        await ctx.supabaseAdmin.rpc('faro_release_checkout', { p_user_id: userId });
        return json({ error: 'O provedor de pagamento não respondeu como esperado. Tente de novo em instantes.' }, 502);
      }

      if (!preapproval?.init_point || !preapproval?.id) {
        await ctx.supabaseAdmin.rpc('faro_release_checkout', { p_user_id: userId });
        return json({ error: 'Checkout indisponível agora.' }, 503);
      }
      await ctx.supabaseAdmin.rpc('faro_save_checkout', {
        p_user_id: userId,
        p_session_id: String(preapproval.id),
        p_url: String(preapproval.init_point),
        p_expires_at: expiresAt
      });
      return json({ url: preapproval.init_point, trialDays });
    } catch {
      console.error('FARO checkout MP falhou');
      return json({ error: 'Algo deu errado do nosso lado. Tente de novo em instantes.' }, 500);
    }
  })
};
