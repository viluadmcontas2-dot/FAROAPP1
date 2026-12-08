// Tarefa 2 — Mercado Pago: contrato estático das funções novas/reescritas
// (Deno não roda offline aqui; isto trava as defesas no código) e unidade
// das regras puras do Mercado Pago em supabase/functions/_shared/faro-billing.js.
// Correção dos achados da revisão (passo 8, 08/12/2026): F1 (tópico e corpo
// do webhook), F2 (renovação), F3 (trial registrado), N1 (cancelamento),
// N6 (x-request-id), N7 (manifesto legado removido) e testes de runtime do
// webhook com as regras puras de extração (N8). Simplificação de 08/12/2026:
// inadimplente só-MP atualiza o pagamento por novo checkout (o preapproval
// antigo é cancelado antes, para não duplicar; autorizado em dia segue 409).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const fn = n => readFileSync(new URL(`../supabase/functions/${n}/index.ts`, import.meta.url), 'utf8');
const mpWebhook = fn('mercadopago-webhook-faro');
const checkout = fn('criar-checkout-faro');
const del = fn('excluir-conta-faro');
const cancel = fn('cancelar-assinatura-faro');

// ---------- regras puras (unidade, comportamento real) ----------
test('MP shared: mapeamento de estados do preapproval (canceled e cancelled são o mesmo)', async () => {
  const m = await import('../supabase/functions/_shared/faro-billing.js');
  assert.equal(m.mapMpPreapprovalStatus('pending'), 'pending');
  assert.equal(m.mapMpPreapprovalStatus('authorized'), 'active');
  assert.equal(m.mapMpPreapprovalStatus('paused'), 'paused');
  assert.equal(m.mapMpPreapprovalStatus('canceled'), 'canceled');
  assert.equal(m.mapMpPreapprovalStatus('cancelled'), 'canceled');
  assert.equal(m.mapMpPreapprovalStatus('AUTHORIZED'), 'active');
  assert.equal(m.mapMpPreapprovalStatus('foo'), null);
  assert.equal(m.mapMpPreapprovalStatus(''), null);
  assert.equal(m.mapMpPreapprovalStatus(null), null);
  assert.equal(m.mapMpPreapprovalStatus(undefined), null);
});

test('MP shared: mapeamento do método de pagamento (pix, bandeiras, saldo, resto)', async () => {
  const m = await import('../supabase/functions/_shared/faro-billing.js');
  assert.equal(m.mapMpPaymentMethod('pix'), 'pix');
  assert.equal(m.mapMpPaymentMethod('PIX'), 'pix');
  for (const brand of ['visa', 'master', 'amex', 'elo', 'hipercard', 'diners']) assert.equal(m.mapMpPaymentMethod(brand), 'card', brand);
  assert.equal(m.mapMpPaymentMethod('account_money'), 'account_money');
  assert.equal(m.mapMpPaymentMethod('bolbradesco'), 'other');
  assert.equal(m.mapMpPaymentMethod('foo'), 'other');
  assert.equal(m.mapMpPaymentMethod(''), null);
  assert.equal(m.mapMpPaymentMethod(null), null);
  assert.equal(m.mapMpPaymentMethod(undefined), null);
  assert.deepEqual(m.MP_PAYMENT_METHODS, ['pix', 'card', 'account_money', 'other']);
});

test('MP shared: preapproval vivo é authorized ou pending, com id', async () => {
  const m = await import('../supabase/functions/_shared/faro-billing.js');
  assert.equal(m.hasMpLivePreapproval({ mp_preapproval_id: 'p1', mp_status: 'authorized' }), true);
  assert.equal(m.hasMpLivePreapproval({ mp_preapproval_id: 'p1', mp_status: 'pending' }), true);
  assert.equal(m.hasMpLivePreapproval({ mp_preapproval_id: 'p1', mp_status: 'canceled' }), false);
  assert.equal(m.hasMpLivePreapproval({ mp_preapproval_id: 'p1', mp_status: 'paused' }), false);
  assert.equal(m.hasMpLivePreapproval({ mp_preapproval_id: null, mp_status: 'authorized' }), false);
  assert.equal(m.hasMpLivePreapproval({ mp_status: 'authorized' }), false);
  assert.equal(m.hasMpLivePreapproval(null), false);
});

test('MP shared: fim do período pago prefere next_payment_date; sem ela, ciclo mensal', async () => {
  const m = await import('../supabase/functions/_shared/faro-billing.js');
  const now = Date.parse('2026-12-07T12:00:00Z');
  assert.equal(
    m.mpPeriodEndFrom({ next_payment_date: '2027-01-15T00:00:00Z' }, now),
    '2027-01-15T00:00:00.000Z');
  assert.equal(
    m.mpPeriodEndFrom({}, now),
    new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString());
  assert.equal(
    m.mpPeriodEndFrom({ next_payment_date: '2020-01-01T00:00:00Z' }, now),
    new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(), 'data passada não vale');
  assert.equal(
    m.mpPeriodEndFrom({ next_payment_date: 'lixo' }, now),
    new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(), 'data inválida não vale');
});

test('MP shared: parse da x-signature (ts e v1)', async () => {
  const m = await import('../supabase/functions/_shared/faro-billing.js');
  assert.deepEqual(m.parseMpSignature('ts=1700000000,v1=abcdef'), { ts: '1700000000', v1: 'abcdef' });
  assert.deepEqual(m.parseMpSignature('ts=1700000000,v1=ABCDEF'), { ts: '1700000000', v1: 'abcdef' });
  assert.equal(m.parseMpSignature('ts=1700000000'), null);
  assert.equal(m.parseMpSignature('v1=abcdef'), null);
  assert.equal(m.parseMpSignature(''), null);
  assert.equal(m.parseMpSignature(null), null);
  assert.equal(m.parseMpSignature(123), null);
});

test('MP shared: verifyMpSignature aceita o manifesto documentado; o legado foi removido (N7)', async () => {
  const m = await import('../supabase/functions/_shared/faro-billing.js');
  const secret = 'segredo-de-teste';
  const manifest = 'id:abc123;request-id:req-9;ts:1700000000;';
  const v1 = createHmac('sha256', secret).update(manifest).digest('hex');
  const base = { secret, requestId: 'req-9', notificationId: 'abc123', ts: '1700000000', v1 };
  assert.equal(await m.verifyMpSignature(base), true, 'manifesto documentado');
  const legacy = createHmac('sha256', secret).update('abc1231700000000').digest('hex');
  assert.equal(await m.verifyMpSignature({ ...base, v1: legacy }), false, 'formato legado não é mais aceito (não documentado)');
  assert.equal(await m.verifyMpSignature({ ...base, secret: 'outro-segredo' }), false, 'segredo errado');
  assert.equal(await m.verifyMpSignature({ ...base, ts: '1700000001' }), false, 'ts adulterado');
  assert.equal(await m.verifyMpSignature({ ...base, v1: '00' }), false, 'v1 errado');
  assert.equal(await m.verifyMpSignature({ ...base, requestId: '' }), false, 'sem request-id o manifesto com o segmento não vale');
  assert.equal(await m.verifyMpSignature({ ...base, notificationId: '' }), false, 'sem id');
});

test('MP shared: verifyMpSignature sem x-request-id tenta o manifesto sem o segmento (N6)', async () => {
  const m = await import('../supabase/functions/_shared/faro-billing.js');
  const secret = 'segredo-de-teste';
  const v1 = createHmac('sha256', secret).update('id:abc123;ts:1700000000;').digest('hex');
  assert.equal(await m.verifyMpSignature({ secret, requestId: null, notificationId: 'abc123', ts: '1700000000', v1 }), true, 'manifesto sem request-id');
  assert.equal(await m.verifyMpSignature({ secret, requestId: undefined, notificationId: 'abc123', ts: '1700000000', v1 }), true, 'request-id ausente');
  const full = createHmac('sha256', secret).update('id:abc123;request-id:req-9;ts:1700000000;').digest('hex');
  assert.equal(await m.verifyMpSignature({ secret, requestId: null, notificationId: 'abc123', ts: '1700000000', v1: full }), false, 'manifesto completo não vale sem request-id');
});

test('MP shared: preço mensal e base da API', async () => {
  const m = await import('../supabase/functions/_shared/faro-billing.js');
  assert.equal(m.MP_MONTHLY_AMOUNT, 22.99);
  assert.equal(m.MP_CURRENCY, 'BRL');
  assert.equal(m.MP_API_BASE, 'https://api.mercadopago.com');
});

// ---------- extração da notificação e trial (runtime, N8) ----------
test('MP webhook runtime: extrai tópico e id do corpo moderno {type, data:{id}} (F1)', async () => {
  const m = await import('../supabase/functions/_shared/faro-mp-webhook.js');
  const url = 'https://mjbyqhreptllilkggiri.supabase.co/functions/v1/mercadopago-webhook-faro';
  assert.deepEqual(
    m.extractMpNotification({ url, bodyText: JSON.stringify({ type: 'subscription_preapproval', data: { id: 'pre_1' } }) }),
    { topic: 'subscription_preapproval', notificationId: 'pre_1' });
  assert.deepEqual(
    m.extractMpNotification({ url, bodyText: JSON.stringify({ type: 'subscription_authorized_payment', data: { id: 'inv_9' } }) }),
    { topic: 'subscription_authorized_payment', notificationId: 'inv_9' });
});

test('MP webhook runtime: extrai do IPN legado por query (F1)', async () => {
  const m = await import('../supabase/functions/_shared/faro-mp-webhook.js');
  assert.deepEqual(
    m.extractMpNotification({ url: 'https://x/functions/v1/mercadopago-webhook-faro?topic=subscription_preapproval&id=pre_2', bodyText: '' }),
    { topic: 'subscription_preapproval', notificationId: 'pre_2' });
  assert.deepEqual(
    m.extractMpNotification({ url: 'https://x/functions/v1/mercadopago-webhook-faro?type=subscription_preapproval&data.id=pre_3', bodyText: '' }),
    { topic: 'subscription_preapproval', notificationId: 'pre_3' });
});

test('MP webhook runtime: corpo legado {topic, resource} e JSON inválido não quebram (F1)', async () => {
  const m = await import('../supabase/functions/_shared/faro-mp-webhook.js');
  assert.deepEqual(
    m.extractMpNotification({ url: 'https://x/w', bodyText: JSON.stringify({ topic: 'subscription_preapproval', resource: 'https://api.mercadopago.com/preapproval/pre_4' }) }),
    { topic: 'subscription_preapproval', notificationId: 'pre_4' });
  assert.deepEqual(
    m.extractMpNotification({ url: 'https://x/w?id=pre_5', bodyText: '{não-json' }),
    { topic: '', notificationId: 'pre_5' });
  assert.deepEqual(
    m.extractMpNotification({ url: 'https://x/w', bodyText: '' }),
    { topic: '', notificationId: '' });
});

test('MP webhook runtime: fim do trial é o start_date futuro; sem ele, não há trial (F3/N2)', async () => {
  const m = await import('../supabase/functions/_shared/faro-mp-webhook.js');
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.equal(
    m.mpTrialEndFrom({ auto_recurring: { start_date: '2026-12-10T12:00:00Z' } }, now),
    '2026-12-10T12:00:00.000Z');
  assert.equal(m.mpTrialEndFrom({ auto_recurring: { start_date: '2026-12-01T12:00:00Z' } }, now), null, 'start_date passado não é trial');
  assert.equal(m.mpTrialEndFrom({ auto_recurring: {} }, now), null, 'sem start_date não dá para afirmar trial');
  assert.equal(m.mpTrialEndFrom({}, now), null);
  assert.equal(m.mpTrialEndFrom(null, now), null);
});

test('MP webhook runtime: cobrança autorizada — preapproval_id e aprovação (F2)', async () => {
  const m = await import('../supabase/functions/_shared/faro-mp-webhook.js');
  assert.equal(m.mpPreapprovalIdFromInvoice({ preapproval_id: 'pre_1', payment: { status: 'approved' } }), 'pre_1');
  assert.equal(m.mpPreapprovalIdFromInvoice({ payment: { status: 'approved' } }), null, 'sem preapproval_id não resolve');
  assert.equal(m.mpPreapprovalIdFromInvoice(null), null);
  assert.equal(m.mpAuthorizedPaymentApproved({ payment: { status: 'approved' } }), true, 'payment.status approved');
  assert.equal(m.mpAuthorizedPaymentApproved({ status: 'approved' }), true, 'status no nível superior');
  assert.equal(m.mpAuthorizedPaymentApproved({ payment: { status: 'rejected' } }), false, 'rejeitada não aprova');
  assert.equal(m.mpAuthorizedPaymentApproved({ payment: { status: 'pending' } }), false, 'pendente não aprova');
  assert.equal(m.mpAuthorizedPaymentApproved({ status: 'processed' }), false, 'processed da invoice não é approved do pagamento');
  assert.equal(m.mpAuthorizedPaymentApproved(null), false);
});

// ---------- webhook novo (contrato estático) ----------
test('MP webhook: só POST, fail-closed sem segredos, assinatura verificada antes do banco, 400 em assinatura inválida', () => {
  assert.match(mpWebhook, /req\.method !== 'POST'[\s\S]{0,120}405/);
  assert.match(mpWebhook, /auth: 'none'/, 'webhook público por desenho (a assinatura é a autenticação)');
  assert.match(mpWebhook, /!mpAccessToken \|\| !webhookSecret[\s\S]{0,80}503/);
  assert.match(mpWebhook, /readTextLimited\(req, MAX_BODY_BYTES\)/);
  assert.match(mpWebhook, /MAX_BODY_BYTES = 1_000_000/);
  assert.ok(mpWebhook.indexOf('await verifyMpSignature(') > 0, 'verificação existe');
  assert.ok(mpWebhook.indexOf('await verifyMpSignature(') < mpWebhook.indexOf('supabaseAdmin'), 'verifica antes de tocar o banco');
  assert.match(mpWebhook, /return new Response\('Assinatura inválida', \{ status: 400 \}\)/);
  // O corpo é interpretado (JSON.parse do texto cru já lido) só para extrair
  // tópico/id e montar a verificação — nunca por req.json(), e nada do corpo
  // é aplicado antes de verificar.
  assert.doesNotMatch(mpWebhook, /req\.json\(\)/, 'o corpo nunca vem de req.json()');
  assert.match(mpWebhook, /extractMpNotification\(\{ url: req\.url, bodyText: body\.text \}\)/, 'tópico/id vêm do corpo moderno ou da query legada');
  assert.ok(mpWebhook.indexOf('extractMpNotification(') < mpWebhook.indexOf('await verifyMpSignature('), 'a extração alimenta a verificação');
});

test('MP webhook: idempotência pelo x-request-id em faro_mp_webhook_events; relê o preapproval; mapeia estados', () => {
  assert.match(mpWebhook, /x-request-id/);
  assert.match(mpWebhook, /from\('faro_mp_webhook_events'\)\.insert/);
  assert.match(mpWebhook, /event_id: eventId/);
  assert.match(mpWebhook, /code === '23505'/, 'duplicata (conflito de event_id) vira duplicate');
  assert.match(mpWebhook, /duplicate: result === 'duplicate'/);
  assert.match(mpWebhook, /\/preapproval\/\$\{encodeURIComponent\(id\)\}/, 'relê o preapproval na API');
  assert.match(mpWebhook, /fetchPreapproval\(notificationId\)/, 'o ciclo de vida relê o preapproval da notificação');
  assert.match(mpWebhook, /fetchPreapproval\(preapprovalId\)/, 'a cobrança relê o preapproval da invoice');
  assert.match(mpWebhook, /mapMpPreapprovalStatus\(mpStatusRaw\)/);
  assert.match(mpWebhook, /external_reference/, 'o usuário vem do preapproval relido, não da query');
  assert.doesNotMatch(mpWebhook, /searchParams\.get\('(external_reference|user_id|userId)'\)/, 'usuário nunca vem da query');
});

test('MP webhook: grava o método de pagamento do preapproval relido (Pix, Opção A)', () => {
  assert.match(mpWebhook, /mapMpPaymentMethod\(preapproval\?\.payment_method_id\)/);
  assert.match(mpWebhook, /if \(method\) update\.mp_payment_method = method;/, 'só grava quando o GET devolve o método');
});

test('MP webhook: cancelamento mantém acesso até o fim do período pago; estado desconhecido não muda o acesso', () => {
  assert.match(mpWebhook, /cancel_at_period_end = true/, 'cancelado com período vigente fica active + cancel_at_period_end');
  assert.match(mpWebhook, /canceled_at_period_end/);
  assert.match(mpWebhook, /unknown_status/);
  assert.match(mpWebhook, /mpPeriodEndFrom\(preapproval\)/, 'fim do período pago do preapproval autorizado');
  assert.match(mpWebhook, /preapproval_mismatch/, 'preapproval antigo não sobrescreve o novo');
});

test('MP webhook: tópico subscription_preapproval muda assinatura; demais tópicos só registram; sem id, reconhece sem tocar no banco', () => {
  assert.match(mpWebhook, /topic !== 'subscription_preapproval' && topic !== 'preapproval'/);
  assert.match(mpWebhook, /result: 'ignored'/);
  assert.match(mpWebhook, /preapproval_not_found/);
  assert.match(mpWebhook, /orphan/);
});

test('MP webhook: cobrança autorizada resolve o preapproval e só estende com pagamento aprovado (F2)', () => {
  assert.match(mpWebhook, /topic === 'subscription_authorized_payment'/, 'tópico da cobrança do ciclo');
  assert.match(mpWebhook, /\/authorized_payments\/\$\{encodeURIComponent\(notificationId\)\}/, 'data.id da cobrança é resolvido por GET /authorized_payments');
  assert.match(mpWebhook, /mpPreapprovalIdFromInvoice\(invoice\)/, 'o preapproval vem da cobrança');
  assert.match(mpWebhook, /mpAuthorizedPaymentApproved\(invoice\)/, 'só cobrança aprovada estende o período');
  assert.match(mpWebhook, /payment_not_approved/, 'cobrança não aprovada só registra (sem cortar o acesso)');
  assert.match(mpWebhook, /authorized_payment_not_found/);
  assert.match(mpWebhook, /renewed/, 'cobrança aprovada renova o período');
  assert.match(mpWebhook, /mpPeriodEndFrom\(preapproval\)/);
});

test('MP webhook: trial detectado vira trialing com trial_end e registra o uso (F3/N2)', () => {
  assert.match(mpWebhook, /mpTrialEndFrom\(preapproval\)/, 'fim do trial vem do start_date do preapproval');
  assert.match(mpWebhook, /update\.status = 'trialing'/, 'autorizado com primeira cobrança adiada é trial, não active');
  assert.match(mpWebhook, /update\.trial_end = trialEnd/);
  assert.match(mpWebhook, /trial_started/);
  assert.match(mpWebhook, /rpc\('faro_record_mp_trial_used', \{[\s\S]{0,60}p_user_id: targetUserId,[\s\S]{0,40}p_trial_ends_at: trialEnd[\s\S]{0,10}\}\)/, 'trial registrado no livro (ADR 0010)');
  assert.doesNotMatch(mpWebhook, /sincronização ativa/, 'o comentário que prometia a sincronização inexistente foi removido');
});

test('MP webhook: sem x-request-id não sintetiza valor para o manifesto (N6)', () => {
  assert.match(mpWebhook, /req\.headers\.get\('x-request-id'\) \|\| null/);
  assert.match(mpWebhook, /eventId = requestId \|\| `mp-\$\{topic \|\| 'subscription'\}-\$\{notificationId\}`/, 'idempotência sem o cabeçalho usa data.id + tópico');
  assert.doesNotMatch(mpWebhook, /requestId = req\.headers\.get\('x-request-id'\) \|\| `mp-/);
});

test('MP webhook: higiene — sem CORS curinga, sem detalhe interno do erro, sem log com dado pessoal', () => {
  assert.doesNotMatch(mpWebhook, /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*/i);
  assert.doesNotMatch(mpWebhook, /error\.(message|stack)|String\(error\)|JSON\.stringify\(error\)/);
  assert.doesNotMatch(mpWebhook, /Deno\.env\.get\('SUPABASE_(SERVICE|SECRET)/i);
  assert.doesNotMatch(mpWebhook, /console\.(log|info|warn|error)\([^)]*(rawBody|event\.data|payer_email|email)/, 'log com corpo/dados do evento');
});

// ---------- cancelamento (contrato estático, N1) ----------
test('MP cancelamento: só POST com usuário, exige cobrança ligada e MP configurado, cancela via PUT e mantém acesso até o fim do período', () => {
  assert.match(cancel, /withSupabase\(\{ auth: 'user' \}/);
  assert.match(cancel, /req\.method !== 'POST'[\s\S]{0,80}405/);
  assert.match(cancel, /Deno\.env\.get\('FARO_BILLING_ENABLED'\) === 'true'/, 'interruptor de cobrança fail-closed');
  assert.match(cancel, /!mpAccessToken[\s\S]{0,80}503/);
  assert.match(cancel, /from\('faro_subscriptions'\)/);
  assert.match(cancel, /mp_preapproval_id,mp_status,status,current_period_end,cancel_at_period_end/);
  assert.match(cancel, /Nenhuma assinatura do Mercado Pago encontrada para esta conta\./);
  assert.match(cancel, /method: 'PUT'/);
  assert.match(cancel, /\/preapproval\/\$\{encodeURIComponent\(String\(data\?\.mp_preapproval_id\)\)\}/);
  assert.match(cancel, /status: 'cancelled'/, 'o cancelamento via API usa `cancelled`');
  assert.match(cancel, /cancel_at_period_end: keepAccess/);
  assert.match(cancel, /canceled: true/);
  assert.doesNotMatch(cancel, /Stripe|stripe/, 'nada do Stripe no cancelamento do Mercado Pago');
});

// ---------- checkout reescrito (contrato estático) ----------
test('MP checkout: exige JWT de usuário, ignora o corpo do cliente, payer_email é o e-mail da conta', () => {
  assert.match(checkout, /withSupabase\(\{ auth: 'user' \}/);
  assert.match(checkout, /ctx\.userClaims\?\.id \|\| ctx\.jwtClaims\?\.sub/);
  assert.doesNotMatch(checkout, /userClaims\?\.(sub|is_anonymous)/);
  assert.doesNotMatch(checkout, /req\.json\(\)|req\.text\(\)|req\.formData\(\)|req\.body|searchParams|url\.search/, 'o checkout lê o corpo/query do cliente');
  assert.doesNotMatch(checkout, /body\.(user_id|userId|price|priceId|trial|payer_email|external_reference|success_url|cancel_url|return_url)/);
  assert.match(checkout, /jwtClaims\?\.email \|\| ctx\.userClaims\?\.email/, 'e-mail vem do JWT validado');
  assert.match(checkout, /ctx\.jwtClaims\?\.is_anonymous === true[\s\S]{0,80}403/, 'conta anônima não assina');
  assert.match(checkout, /req\.method !== 'POST'[\s\S]{0,80}405/);
  assert.match(checkout, /Deno\.env\.get\('FARO_BILLING_ENABLED'\) === 'true'/, 'interruptor de cobrança fail-closed');
  assert.match(checkout, /const mpAccessToken = Deno\.env\.get\('MP_ACCESS_TOKEN'\)/, 'segredo vem do ambiente');
  assert.ok(checkout.includes("if (!/^https:\\/\\/[^\\s]+$/.test(appUrl))"), 'FARO_APP_URL deve ser https');
});

test('MP checkout: cria o preapproval (pending, external_reference, payer_email, back_url, auto_recurring) e devolve o init_point', () => {
  assert.match(checkout, /fetch\(`\$\{MP_API_BASE\}\/preapproval`, \{\s+method: 'POST'/);
  assert.match(checkout, /status: 'pending'/);
  assert.match(checkout, /external_reference: userId/);
  assert.match(checkout, /payer_email: email/);
  assert.match(checkout, /back_url: `\$\{appUrl\}\?faro_cobranca=retorno`/);
  assert.match(checkout, /frequency: 1/);
  assert.match(checkout, /frequency_type: 'months'/);
  assert.match(checkout, /transaction_amount: MP_MONTHLY_AMOUNT/);
  assert.match(checkout, /currency_id: MP_CURRENCY/);
  assert.match(checkout, /init_point/);
  assert.match(checkout, /return json\(\{ url: preapproval\.init_point, trialDays \}\)/);
  assert.doesNotMatch(checkout, /Stripe|stripe/, 'nada do Stripe no checkout do Mercado Pago');
  assert.doesNotMatch(checkout, /trial_period_days:\s*\d+/, 'dias de trial não são fixos no código');
});

test('MP checkout: trial decidido no banco adia a primeira cobrança; reuso e idempotência evitam duplicata', () => {
  assert.match(checkout, /rpc\('faro_trial_days_for', \{ p_user_id: userId \}\)/);
  assert.ok(checkout.indexOf('faro_trial_days_for') < checkout.indexOf('fetch(`${MP_API_BASE}/preapproval`, {'), 'trial decidido antes de criar o preapproval');
  assert.match(checkout, /start_date: new Date\(Date\.now\(\) \+ trialDays \* 24 \* 60 \* 60 \* 1000\)\.toISOString\(\)/, 'primeira cobrança no fim do trial');
  assert.match(checkout, /hasMpLivePreapproval\(existing\)/, 'preapproval vivo não duplica');
  assert.match(checkout, /Você já tem uma assinatura ativa\./);
  assert.match(checkout, /X-Idempotency-Key': `faro-mp-preapproval-\$\{userId\}-\$\{windowIndex\}`/);
  assert.match(checkout, /faro_reserve_checkout/);
  assert.match(checkout, /faro_save_checkout/);
  assert.match(checkout, /faro_release_checkout/);
  assert.match(checkout, /decision === 'reuse'/);
  assert.match(checkout, /decision === 'busy'/);
});

test('MP checkout: pagamento em atraso (past_due/unpaid) cancela o preapproval antigo antes de criar outro; autorizado em dia continua 409', () => {
  assert.match(checkout, /existing\?\.status === 'past_due' \|\| existing\?\.status === 'unpaid'/, 'só o atraso abre exceção ao 409');
  assert.match(checkout, /method: 'PUT'/, 'cancelamento via PUT');
  assert.match(checkout, /\/preapproval\/\$\{encodeURIComponent\(String\(existing\?\.mp_preapproval_id\)\)\}/, 'cancela o preapproval antigo');
  assert.match(checkout, /status: 'cancelled'/, 'cancelamento com status cancelled');
  assert.match(checkout, /O cancelamento não foi confirmado\. Tente de novo\./, 'cancelamento sem confirmação aborta');
  const at = k => checkout.indexOf(k);
  assert.ok(at("past_due") < at('Você já tem uma assinatura ativa.'), 'o 409 só vale quando não é pagamento em atraso');
  assert.ok(at('cancelled') < at("fetch(`${MP_API_BASE}/preapproval`, {"), 'o antigo é cancelado antes de criar o novo');
});

test("MP checkout: aceita payment_method do app só como UX; não envia método ao Mercado Pago (Pix, Opção A)", () => {
  assert.match(checkout, /readTextLimited\(req, MAX_BODY_BYTES\)/, 'lê o corpo com limite');
  assert.match(checkout, /reqBody\?\.payment_method === 'pix'/, 'lê a escolha do app');
  assert.match(checkout, /Método de pagamento inválido/, 'recusa método inválido');
  const postBody = checkout.match(/fetch\(`\$\{MP_API_BASE\}\/preapproval`, \{[\s\S]*?body: JSON\.stringify\(\{([\s\S]*?)\n          \}\),/);
  assert.ok(postBody, 'corpo do POST /preapproval existe');
  assert.doesNotMatch(postBody[1], /payment_method/, 'nenhum campo de método vai ao Mercado Pago');
  assert.match(postBody[1], /status: 'pending'/);
  assert.match(postBody[1], /external_reference: userId/);
});

// ---------- exclusão reescrita (contrato estático) ----------
test('MP exclusão: cancela o preapproval vivo antes de apagar; falha mantém a conta; Stripe intacto', () => {
  assert.match(del, /mp_preapproval_id,mp_status/);
  assert.match(del, /needsMp/);
  assert.match(del, /needsMp && !mpAccessToken[\s\S]{0,160}503/, 'sem MP_ACCESS_TOKEN e com preapproval vivo deve falhar fechado');
  assert.match(del, /method: 'PUT'/);
  assert.match(del, /\/preapproval\/\$\{encodeURIComponent\(String\(data\?\.mp_preapproval_id\)\)\}/);
  assert.match(del, /status: 'cancelled'/);
  assert.match(del, /mp-cancel-failed|mp-cancel-unconfirmed/, 'cancelamento não confirmado é falha');
  assert.ok(del.indexOf('mp-cancel-failed') < del.indexOf('deleteUser'), 'o preapproval é cancelado antes de apagar o usuário');
  assert.match(del, /checkout\.sessions\.expire/);
  assert.match(del, /subscriptions\.cancel/);
  const at = k => del.indexOf(k);
  assert.ok(at('faro_begin_account_deletion') < at('checkout.sessions.expire') && at('checkout.sessions.expire') < at('subscriptions.cancel') && at('subscriptions.cancel') < at('deleteUser'), 'ordem errada: o usuário só pode ser apagado depois do Stripe e do Mercado Pago');
});

// ---------- config ----------
test('MP config.toml: mercadopago-webhook-faro registrada com verify_jwt explícito', () => {
  const toml = readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8');
  assert.match(toml, /\[functions\.mercadopago-webhook-faro\]\s*\nverify_jwt = false/);
});

test('MP config.toml: cancelar-assinatura-faro registrada com verify_jwt explícito', () => {
  const toml = readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8');
  assert.match(toml, /\[functions\.cancelar-assinatura-faro\]\s*\nverify_jwt = false/);
});
