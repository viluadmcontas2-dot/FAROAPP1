import { withSupabase } from 'npm:@supabase/server@1.4.1';
import { readTextLimited } from '../_shared/faro-http.js';
import {
  mapMpPreapprovalStatus,
  mpPeriodEndFrom,
  parseMpSignature,
  verifyMpSignature,
  MP_API_BASE
} from '../_shared/faro-billing.js';

const mpAccessToken = Deno.env.get('MP_ACCESS_TOKEN') || '';
const webhookSecret = Deno.env.get('MP_WEBHOOK_SECRET') || '';
const MAX_BODY_BYTES = 1_000_000;
const MP_TIMEOUT_MS = 10_000;
const json = (body: unknown, status = 200) => Response.json(body, { status });

// Webhook do Mercado Pago (ADR 0011). O estado é sempre relido do Mercado Pago:
// a notificação só diz QUAL preapproval mudou; o estado aplicado é o do
// GET /preapproval/{id}. Por isso uma entrega repetida ou fora de ordem não
// regride nada — a releitura devolve o estado atual.
//
// Ordem: método -> segredos -> corpo com limite -> assinatura (x-signature +
// x-request-id) -> só então banco e API. Nada é escrito antes de verificar.
//
// NÃO PROVADO (da documentação, lido em 26/10/2026): o formato do manifesto
// da assinatura, como `summarized` e `canceled` x `cancelled` chegam, e a
// regra do período pago (ver mapMpPreapprovalStatus / mpPeriodEndFrom e o
// comentário do cancelamento abaixo). O teste real de R$ 1,00 prova.
export default {
  fetch: withSupabase({ auth: 'none' }, async (req, ctx) => {
    if (req.method !== 'POST') return new Response('Método não permitido', { status: 405, headers: { Allow: 'POST' } });
    if (!mpAccessToken || !webhookSecret) return json({ error: 'Webhook ainda não configurado.' }, 503);

    // Limite REAL de 1 MB sobre os bytes lidos; o corpo é lido como texto cru
    // e nunca interpretado antes da verificação (o id e o tópico vêm da query).
    const body = await readTextLimited(req, MAX_BODY_BYTES);
    if (!body.ok) return new Response('Corpo grande demais', { status: 413 });

    const query = new URL(req.url).searchParams;
    const topic = String(query.get('topic') || query.get('type') || '');
    const notificationId = String(query.get('id') || query.get('data.id') || '');
    // Sem id não dá para verificar a assinatura nem reler o preapproval:
    // reconhece sem tocar no banco (nada para registrar) e evita a repetição
    // a cada 15 min de uma notificação que nunca seria processável.
    if (!notificationId) {
      console.warn('FARO webhook MP: notificação sem identificador', topic || 'sem-topico');
      return json({ received: true, result: 'ignored' });
    }

    const signature = parseMpSignature(req.headers.get('x-signature') || '');
    if (!signature) return new Response('Assinatura inválida', { status: 400 });
    const requestId = req.headers.get('x-request-id') || `mp-${topic || 'preapproval'}-${notificationId}`;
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
        event_id: requestId,
        topic: topic || 'preapproval',
        preapproval_id: preapprovalId,
        payload: { topic: topic || 'preapproval', notification_id: notificationId, result }
      });
      if (error && (error as { code?: string }).code === '23505') return 'duplicate';
      if (error) throw error;
      return result;
    };

    try {
      // Só o tópico de assinaturas muda assinatura; os demais (ex.: pagamento)
      // só ficam registrados para auditoria. O cancelamento por 3 recusas chega
      // como mudança de estado do preapproval (e a sincronização ativa cobre o resto).
      if (topic && topic !== 'preapproval') {
        const result = await recordEvent(null, 'ignored');
        return json({ received: true, result, duplicate: result === 'duplicate' });
      }

      const { data: seen } = await ctx.supabaseAdmin
        .from('faro_mp_webhook_events').select('event_id').eq('event_id', requestId).maybeSingle();
      if (seen) return json({ received: true, result: 'duplicate', duplicate: true });

      let preapproval: any;
      try {
        const res = await fetch(`${MP_API_BASE}/preapproval/${encodeURIComponent(notificationId)}`, {
          headers: { Authorization: `Bearer ${mpAccessToken}` },
          signal: AbortSignal.timeout(MP_TIMEOUT_MS)
        });
        if (res.status === 404) {
          const result = await recordEvent(notificationId, 'preapproval_not_found');
          return json({ received: true, result, duplicate: result === 'duplicate' });
        }
        if (!res.ok) return json({ error: 'O provedor de pagamento não respondeu como esperado.' }, 502);
        preapproval = await res.json();
      } catch {
        return json({ error: 'O provedor de pagamento não respondeu como esperado.' }, 502);
      }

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
          .eq('mp_preapproval_id', notificationId).maybeSingle();
        row = data || null;
      }
      if (!row && isUuid) {
        const { data } = await ctx.supabaseAdmin.from('faro_subscriptions')
          .select('user_id,mp_preapproval_id,mp_status,status,current_period_end,cancel_at_period_end')
          .eq('user_id', userId).maybeSingle();
        if (data) {
          const storedLive = data.mp_preapproval_id && !['canceled', 'cancelled'].includes(String(data.mp_status || '').toLowerCase());
          if (storedLive && data.mp_preapproval_id !== notificationId) {
            const result = await recordEvent(notificationId, 'preapproval_mismatch');
            return json({ received: true, result, duplicate: result === 'duplicate' });
          }
          row = data;
        }
      }
      if (!row && !isUuid) {
        const result = await recordEvent(notificationId, 'orphan');
        return json({ received: true, result, duplicate: result === 'duplicate' });
      }

      const nowIso = new Date().toISOString();
      const update: Record<string, unknown> = {
        mp_preapproval_id: notificationId,
        mp_status: mpStatusRaw,
        mp_payer_email: typeof preapproval?.payer_email === 'string' ? preapproval.payer_email : (row?.mp_payer_email ?? null),
        updated_at: nowIso
      };
      let result = 'applied';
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
        update.status = 'active';
        update.cancel_at_period_end = false;
        update.current_period_end = mpPeriodEndFrom(preapproval);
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
          const orphan = await recordEvent(notificationId, 'orphan');
          return json({ received: true, result: orphan, duplicate: orphan === 'duplicate' });
        }
        throw upsertError;
      }

      const recorded = await recordEvent(notificationId, result);
      return json({ received: true, result: recorded, duplicate: recorded === 'duplicate' });
    } catch {
      console.error('FARO webhook MP falhou', requestId, topic || 'sem-topico');
      return json({ received: false }, 500);
    }
  })
};
