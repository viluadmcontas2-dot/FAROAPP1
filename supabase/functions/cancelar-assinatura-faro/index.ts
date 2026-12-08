import { withSupabase } from 'npm:@supabase/server@1.4.1';
import { MP_API_BASE } from '../_shared/faro-billing.js';

const mpAccessToken = Deno.env.get('MP_ACCESS_TOKEN') || '';
const MP_TIMEOUT_MS = 10_000;
const json = (body: unknown, status = 200) => Response.json(body, { status });

// Cancelar a assinatura do Mercado Pago (ADR 0011, N1 da revisão do passo 8).
// Não há portal do Mercado Pago para o assinante (não existe URL documentada
// de "gerenciar assinatura" do lado do pagador), então o gerenciamento do
// assinante só-MP é o cancelamento via API — PUT /preapproval/{id} com
// status `cancelled`, o mesmo cancelamento que `excluir-conta-faro` faz antes
// de apagar a conta. Trocar o cartão e outras mudanças ficam para depois
// (precisam de card_token_id do cliente); o cancelamento é o caminho
// essencial: sem ele o usuário não consegue parar a cobrança pelo app.
//
// Regra de acesso igual à do webhook: cancelar mantém o acesso até o fim do
// período pago (status Faro `active` + cancel_at_period_end); só vira
// `canceled` quando o período termina. Cancelar de novo é idempotente.
export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);
    const userId = String(ctx.userClaims?.id || ctx.jwtClaims?.sub || '');
    if (!userId) return json({ error: 'Sessão inválida.' }, 401);
    if (!(Deno.env.get('FARO_BILLING_ENABLED') === 'true')) return json({ error: 'Cobrança ainda não aberta.' }, 503);
    if (!mpAccessToken) return json({ error: 'Cobrança ainda não configurada.' }, 503);

    const { data, error } = await ctx.supabaseAdmin
      .from('faro_subscriptions')
      .select('mp_preapproval_id,mp_status,status,current_period_end,cancel_at_period_end')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) return json({ error: 'Não foi possível cancelar agora.' }, 500);
    const liveMp = Boolean(data?.mp_preapproval_id && !['canceled', 'cancelled'].includes(String(data?.mp_status || '').toLowerCase()));
    if (!liveMp) {
      // Sem preapproval vivo no Mercado Pago: nada para cancelar aqui.
      // Quem gerencia pelo portal (assinatura legada) usa abrir-portal-faro.
      return json({ error: 'Nenhuma assinatura do Mercado Pago encontrada para esta conta.' }, 404);
    }
    if (data?.cancel_at_period_end && String(data?.status || '') === 'active') {
      return json({ canceled: true, already: true, cancel_at_period_end: true, current_period_end: data?.current_period_end || null });
    }

    // Cancela no Mercado Pago antes de tocar o banco (o provedor é a verdade).
    // O cancelamento via API usa `cancelled`; a confirmação é o estado
    // devolvido — sem ele, a conta é mantida como está (falha fechada).
    let cancelled: any = null;
    try {
      const res = await fetch(`${MP_API_BASE}/preapproval/${encodeURIComponent(String(data?.mp_preapproval_id))}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${mpAccessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' }),
        signal: AbortSignal.timeout(MP_TIMEOUT_MS)
      });
      if (res.status === 404) {
        // O preapproval não existe mais no Mercado Pago: não há o que cobrar;
        // aplica o cancelamento local com a mesma regra de período.
        cancelled = { status: 'cancelled' };
      } else {
        if (!res.ok) return json({ error: 'O provedor de pagamento não respondeu como esperado.' }, 502);
        cancelled = await res.json().catch(() => null);
        if (!['canceled', 'cancelled'].includes(String(cancelled?.status || ''))) {
          return json({ error: 'O cancelamento não foi confirmado. Tente de novo.' }, 502);
        }
      }
    } catch {
      return json({ error: 'O provedor de pagamento não respondeu como esperado.' }, 502);
    }

    // Cancelamento mantém o acesso até o fim do período pago (dedução, NÃO
    // PROVADO — mesma regra do webhook): com período vigente, o status Faro
    // fica `active` com cancel_at_period_end; só vira `canceled` quando termina.
    const nowIso = new Date().toISOString();
    const periodEnd = data?.current_period_end ? Date.parse(String(data.current_period_end)) : NaN;
    const keepAccess = Number.isFinite(periodEnd) && periodEnd > Date.now();
    const { error: upsertError } = await ctx.supabaseAdmin.from('faro_subscriptions').upsert({
      user_id: userId,
      status: keepAccess ? 'active' : 'canceled',
      mp_status: 'cancelled',
      cancel_at_period_end: keepAccess,
      updated_at: nowIso
    }, { onConflict: 'user_id' });
    if (upsertError) return json({ error: 'Não foi possível cancelar agora.' }, 500);
    return json({ canceled: true, cancel_at_period_end: keepAccess, current_period_end: data?.current_period_end || null });
  })
};
