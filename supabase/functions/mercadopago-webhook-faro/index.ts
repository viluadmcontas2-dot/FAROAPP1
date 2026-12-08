import { withSupabase } from 'npm:@supabase/server@1.4.1';
import { readTextLimited } from '../_shared/faro-http.js';
import {
  mapMpPreapprovalStatus,
  mapMpPaymentMethod,
  mpPeriodEndFrom,
  parseMpSignature,
  verifyMpSignature,
  MP_API_BASE
} from '../_shared/faro-billing.js';
import {
  extractMpNotification,
  mpTrialEndFrom,
  mpAuthorizedPaymentApproved,
  mpPreapprovalIdFromInvoice
} from '../_shared/faro-mp-webhook.js';

const mpAccessToken = Deno.env.get('MP_ACCESS_TOKEN') || '';
const webhookSecret = Deno.env.get('MP_WEBHOOK_SECRET') || '';
const MAX_BODY_BYTES = 1_000_000;
const MP_TIMEOUT_MS = 10_000;
const json = (body: unknown, status = 200) => Response.json(body, { status });

// Webhook do Mercado Pago (ADR 0011). O estado é sempre relido do Mercado Pago:
// a notificação só diz QUAL recurso mudou; o estado aplicado é o do
// GET /preapproval/{id} (ciclo de vida) ou do GET /authorized_payments/{id}
// (cada cobrança do ciclo). Por isso uma entrega repetida ou fora de ordem não
// regride nada — a releitura devolve o estado atual.
//
// Tópicos (conferidos na documentação em 08/12/2026): `subscription_preapproval`
// (ciclo de vida: authorized/paused/cancelled) e `subscription_authorized_payment`
// (cada tentativa de cobrança; data.id é a cobrança, não o preapproval).
// Formato: corpo moderno {type, data:{id}} por POST, sem query; o IPN legado
// usa query ?id=&topic= (ou ?data.id=&type=). O corpo é lido (texto cru, com
// limite) só para extrair tópico/id e montar a verificação — nada é aplicado
// a partir dele.
//
// Ordem: método -> segredos -> corpo com limite -> extração -> assinatura
// (x-signature + x-request-id) -> só então banco e API. Nada é escrito antes
// de verificar.
//
// NÃO PROVADO (da documentação, lido em 26/10/2026 e 08/12/2026): o formato
// exato do manifesto da assinatura, como `summarized` e `canceled` x
// `cancelled` chegam, a regra do período pago (ver mapMpPreapprovalStatus /
// mpPeriodEndFrom e o comentário do cancelamento abaixo), se o GET
// /preapproval devolve `start_date` e `next_payment_date`, e se o status da
// cobrança autorizada vem em `payment.status` ou no nível superior.
// Pix recorrente (Opção A): também não provado que o GET /preapproval
// devolve `payment_method_id: "pix"` quando o pagador escolhe Pix, nem que
// escolher Pix no init_point cria um mandato recorrente (e não um Pix único).
// O teste real prova.
export default {
  fetch: withSupabase({ auth: 'none' }, async (req, ctx) => {
    if (req.method !== 'POST') return new Response('Método não permitido', { status: 405, headers: { Allow: 'POST' } });
    if (!mpAccessToken || !webhookSecret) return json({ error: 'Webhook ainda não configurado.' }, 503);

    // Limite REAL de 1 MB sobre os bytes lidos; o corpo é lido como texto cru.
    // A interpretação (JSON.parse do texto já lido) extrai só tópico e id para
    // a verificação — nada do corpo é aplicado antes de verificar.
    const body = await readTextLimited(req, MAX_BODY_BYTES);
    if (!body.ok) return new Response('Corpo grande demais', { status: 413 });

    const { topic, notificationId } = extractMpNotification({ url: req.url, bodyText: body.text });
    // Sem id não dá para verificar a assinatura nem reler o recurso:
    // reconhece sem tocar no banco (nada para registrar) e evita a repetição
    // a cada 15 min de uma notificação que nunca seria processável.
    if (!notificationId) {
      console.warn('FARO webhook MP: notificação sem identificador', topic || 'sem-topico');
      return json({ received: true, result: 'ignored' });
    }

    const signature = parseMpSignature(req.headers.get('x-signature') || '');
    if (!signature) return new Response('Assinatura inválida', { status: 400 });
    // x-request-id: a documentação diz que sempre vem. Sem ele, a verificação
    // tenta o manifesto sem o segmento request-id (regra de omitir segmentos
    // ausentes) e a idempotência usa data.id + tópico — nunca se sintetiza um
    // request-id para o manifesto (ele falharia e entraria em loop de reenvio).
    const requestId = req.headers.get('x-request-id') || null;
    const eventId = requestId || `mp-${topic || 'subscription'}-${notificationId}`;
    const valid = await verifyMpSignature({
      secret: webhookSecret,
      requestId,
      notificationId,
      ts: signature.ts,
      v1: signature.v1
    });
    if (!valid) return new Response('Assinatura inválida', { status: 400 });

    // Só a partir daqui o banco é tocado (a assinatura é a autenticação).
    const recordEvent = async (preapprovalId: string | null, result: string) => {
      const { error } = await ctx.supabaseAdmin.from('faro_mp_webhook_events').insert({
        event_id: eventId,
        topic: topic || 'subscription_preapproval',
        preapproval_id: preapprovalId,
        payload: { topic: topic || 'subscription_preapproval', notification_id: notificationId, result }
      });
      if (error && (error as { code?: string }).code === '23505') return 'duplicate';
      if (error) throw error;
      return result;
    };

    const fetchPreapproval = async (id: string) => {
      try {
        const res = await fetch(`${MP_API_BASE}/preapproval/${encodeURIComponent(id)}`, {
          headers: { Authorization: `Bearer ${mpAccessToken}` },
          signal: AbortSignal.timeout(MP_TIMEOUT_MS)
        });
        if (res.status === 404) {
          const result = await recordEvent(id, 'preapproval_not_found');
          return { response: json({ received: true, result, duplicate: result === 'duplicate' }) };
        }
        if (!res.ok) return { response: json({ error: 'O provedor de pagamento não respondeu como esperado.' }, 502) };
        return { data: await res.json() };
      } catch {
        return { response: json({ error: 'O provedor de pagamento não respondeu como esperado.' }, 502) };
      }
    };

    // Aplica o estado relido de um preapproval na linha da assinatura.
    // `renewal` = veio de subscription_authorized_payment com cobrança
    // aprovada: o período é estendido e o trial (se havia) termina — a
    // cobrança aprovada prova que o período pago começou, mesmo que o
    // start_date ainda esteja no futuro (o Mercado Pago pode cobrar antes
    // dele; ver N10).
    const applyPreapproval = async (preapprovalId: string, preapproval: any, { renewal = false } = {}) => {
      const mpStatusRaw = String(preapproval?.status || '');
      const faroStatus = mapMpPreapprovalStatus(mpStatusRaw);
      const userId = String(preapproval?.external_reference || '');
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId);

      // Linha da assinatura: primeiro pelo preapproval, senão pelo usuário
      // (external_reference). Um preapproval novo só "adota" a linha do usuário
      // quando ela não tem preapproval vivo — senão uma entrega atrasada do
      // preapproval antigo sobrescreveria o novo (armadilha da duplicata).
      let row: any = null;
      {
        const { data } = await ctx.supabaseAdmin.from('faro_subscriptions')
          .select('user_id,mp_preapproval_id,mp_status,status,current_period_end,cancel_at_period_end')
          .eq('mp_preapproval_id', preapprovalId).maybeSingle();
        row = data || null;
      }
      if (!row && isUuid) {
        const { data } = await ctx.supabaseAdmin.from('faro_subscriptions')
          .select('user_id,mp_preapproval_id,mp_status,status,current_period_end,cancel_at_period_end')
          .eq('user_id', userId).maybeSingle();
        if (data) {
          const storedLive = data.mp_preapproval_id && !['canceled', 'cancelled'].includes(String(data.mp_status || '').toLowerCase());
          if (storedLive && data.mp_preapproval_id !== preapprovalId) {
            const result = await recordEvent(preapprovalId, 'preapproval_mismatch');
            return json({ received: true, result, duplicate: result === 'duplicate' });
          }
          row = data;
        }
      }
      if (!row && !isUuid) {
        const result = await recordEvent(preapprovalId, 'orphan');
        return json({ received: true, result, duplicate: result === 'duplicate' });
      }

      const nowIso = new Date().toISOString();
      // Trial em curso: preapproval autorizado com a primeira cobrança adiada
      // (start_date no futuro). Sem start_date não dá para afirmar trial.
      const trialEnd = !renewal && faroStatus === 'active' ? mpTrialEndFrom(preapproval) : null;
      const update: Record<string, unknown> = {
        mp_preapproval_id: preapprovalId,
        mp_status: mpStatusRaw,
        mp_payer_email: typeof preapproval?.payer_email === 'string' ? preapproval.payer_email : (row?.mp_payer_email ?? null),
        updated_at: nowIso
      };
      // Método de pagamento (Pix recorrente, Opção A): o GET /preapproval
      // devolve `payment_method_id`; grava o valor normalizado para o app
      // mostrar Pix x cartão. Sem o campo, a coluna fica como estava (não
      // apaga o método já gravado).
      const method = mapMpPaymentMethod(preapproval?.payment_method_id);
      if (method) update.mp_payment_method = method;
      let result = renewal ? 'renewed' : 'applied';
      if (faroStatus === 'canceled') {
        // Cancelamento mantém o acesso até o fim do período pago (dedução, NÃO
        // PROVADO): com período pago vigente, o status Faro fica `active` com
        // cancel_at_period_end; só vira `canceled` quando o período termina.
        const periodEnd = row?.current_period_end ? Date.parse(String(row.current_period_end)) : NaN;
        if (Number.isFinite(periodEnd) && periodEnd > Date.now()) {
          update.status = 'active';
          update.cancel_at_period_end = true;
          result = 'canceled_at_period_end';
        } else {
          update.status = 'canceled';
          update.cancel_at_period_end = false;
        }
      } else if (faroStatus === 'active') {
        if (trialEnd) {
          // Em teste: o app mostra "Teste grátis" e o aviso de fim de teste
          // (o status `trialing` alimenta o decideAccess); o fim do trial é
          // o fim do período por enquanto (a primeira cobrança ainda não saiu).
          update.status = 'trialing';
          update.trial_end = trialEnd;
          update.current_period_end = trialEnd;
          update.cancel_at_period_end = false;
          result = 'trial_started';
        } else {
          update.status = 'active';
          update.cancel_at_period_end = false;
          update.current_period_end = mpPeriodEndFrom(preapproval);
          update.trial_end = null;
        }
      } else if (faroStatus === 'paused') {
        update.status = 'paused';
      } else if (faroStatus === 'pending') {
        update.status = 'pending';
      } else {
        // Estado desconhecido: guarda o estado cru, não muda o acesso.
        result = 'unknown_status';
      }

      const targetUserId = row?.user_id || userId;
      const { error: upsertError } = await ctx.supabaseAdmin.from('faro_subscriptions').upsert({
        user_id: targetUserId,
        status: (update.status as string) || row?.status || 'inactive',
        ...update
      }, { onConflict: 'user_id' });
      if (upsertError) {
        if ((upsertError as { code?: string }).code === '23503') {
          const orphan = await recordEvent(preapprovalId, 'orphan');
          return json({ received: true, result: orphan, duplicate: orphan === 'duplicate' });
        }
        throw upsertError;
      }

      // Trial de fato iniciado (autorizado com primeira cobrança adiada):
      // registra o uso no livro de trials (ADR 0010) para uma conta nova
      // com o mesmo e-mail não ganhar outro teste. Se o registro falhar,
      // a assinatura já foi aplicada; só registra o erro (o teste real
      // precisa confirmar a linha em faro_trials_used).
      if (result === 'trial_started') {
        const { error: trialError } = await ctx.supabaseAdmin.rpc('faro_record_mp_trial_used', {
          p_user_id: targetUserId,
          p_trial_ends_at: trialEnd
        });
        if (trialError) console.error('FARO webhook MP: trial não registrado', eventId);
      }

      const recorded = await recordEvent(preapprovalId, result);
      return json({ received: true, result: recorded, duplicate: recorded === 'duplicate' });
    };

    try {
      const { data: seen } = await ctx.supabaseAdmin
        .from('faro_mp_webhook_events').select('event_id').eq('event_id', eventId).maybeSingle();
      if (seen) return json({ received: true, result: 'duplicate', duplicate: true });

      // Cada cobrança do ciclo: data.id é a cobrança autorizada (invoice),
      // não o preapproval. Resolve o preapproval por GET /authorized_payments.
      if (topic === 'subscription_authorized_payment') {
        let invoice: any;
        try {
          const res = await fetch(`${MP_API_BASE}/authorized_payments/${encodeURIComponent(notificationId)}`, {
            headers: { Authorization: `Bearer ${mpAccessToken}` },
            signal: AbortSignal.timeout(MP_TIMEOUT_MS)
          });
          if (res.status === 404) {
            const result = await recordEvent(null, 'authorized_payment_not_found');
            return json({ received: true, result, duplicate: result === 'duplicate' });
          }
          if (!res.ok) return json({ error: 'O provedor de pagamento não respondeu como esperado.' }, 502);
          invoice = await res.json();
        } catch {
          return json({ error: 'O provedor de pagamento não respondeu como esperado.' }, 502);
        }
        const preapprovalId = mpPreapprovalIdFromInvoice(invoice);
        if (!preapprovalId) {
          const result = await recordEvent(null, 'authorized_payment_no_preapproval');
          return json({ received: true, result, duplicate: result === 'duplicate' });
        }
        if (!mpAuthorizedPaymentApproved(invoice)) {
          // Cobrança não aprovada: só registra. O acesso NÃO é cortado na
          // primeira recusa — o Mercado Pago retenta sozinho (recycling, 4
          // tentativas em 10 dias); o cancelamento chega pelo ciclo de vida.
          const result = await recordEvent(preapprovalId, 'payment_not_approved');
          return json({ received: true, result, duplicate: result === 'duplicate' });
        }
        const fetched = await fetchPreapproval(preapprovalId);
        if (fetched.response) return fetched.response;
        return await applyPreapproval(preapprovalId, fetched.data, { renewal: true });
      }

      // Só o tópico de assinaturas muda assinatura; os demais (ex.: pagamento)
      // só ficam registrados para auditoria. O cancelamento por 3 recusas chega
      // como mudança de estado do preapproval. Tópico vazio (notificação sem
      // tipo) é tratado como ciclo de vida, como antes.
      if (topic && topic !== 'subscription_preapproval' && topic !== 'preapproval') {
        const result = await recordEvent(null, 'ignored');
        return json({ received: true, result, duplicate: result === 'duplicate' });
      }

      const fetched = await fetchPreapproval(notificationId);
      if (fetched.response) return fetched.response;
      return await applyPreapproval(notificationId, fetched.data);
    } catch {
      console.error('FARO webhook MP falhou', eventId, topic || 'sem-topico');
      return json({ received: false }, 500);
    }
  })
};
