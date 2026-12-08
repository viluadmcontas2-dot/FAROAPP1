// Tarefa 2 — Mercado Pago: contrato estático das funções novas/reescritas
// (Deno não roda offline aqui; isto trava as defesas no código) e unidade
// das regras puras do Mercado Pago em supabase/functions/_shared/faro-billing.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const fn = n => readFileSync(new URL(`../supabase/functions/${n}/index.ts`, import.meta.url), 'utf8');
const mpWebhook = fn('mercadopago-webhook-faro');
const checkout = fn('criar-checkout-faro');
const del = fn('excluir-conta-faro');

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

test('MP shared: verifyMpSignature aceita o manifesto documentado e o legado; recusa o resto', async () => {
  const m = await import('../supabase/functions/_shared/faro-billing.js');
  const secret = 'segredo-de-teste';
  const manifest = 'id:abc123;request-id:req-9;ts:1700000000;';
  const v1 = createHmac('sha256', secret).update(manifest).digest('hex');
  const base = { secret, requestId: 'req-9', notificationId: 'abc123', ts: '1700000000', v1 };
  assert.equal(await m.verifyMpSignature(base), true, 'manifesto documentado');
  const legacy = createHmac('sha256', secret).update('abc1231700000000').digest('hex');
  assert.equal(await m.verifyMpSignature({ ...base, v1: legacy }), true, 'formato legado');
  assert.equal(await m.verifyMpSignature({ ...base, secret: 'outro-segredo' }), false, 'segredo errado');
  assert.equal(await m.verifyMpSignature({ ...base, ts: '1700000001' }), false, 'ts adulterado');
  assert.equal(await m.verifyMpSignature({ ...base, v1: '00' }), false, 'v1 errado');
  assert.equal(await m.verifyMpSignature({ ...base, requestId: '' }), false, 'sem request-id');
  assert.equal(await m.verifyMpSignature({ ...base, notificationId: '' }), false, 'sem id');
});

test('MP shared: preço mensal e base da API', async () => {
  const m = await import('../supabase/functions/_shared/faro-billing.js');
  assert.equal(m.MP_MONTHLY_AMOUNT, 22.99);
  assert.equal(m.MP_CURRENCY, 'BRL');
  assert.equal(m.MP_API_BASE, 'https://api.mercadopago.com');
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
  assert.doesNotMatch(mpWebhook, /req\.json\(\)|JSON\.parse\(rawBody\)/, 'o corpo não pode ser interpretado antes da verificação');
});

test('MP webhook: idempotência pelo x-request-id em faro_mp_webhook_events; relê o preapproval; mapeia estados', () => {
  assert.match(mpWebhook, /x-request-id/);
  assert.match(mpWebhook, /from\('faro_mp_webhook_events'\)\.insert/);
  assert.match(mpWebhook, /event_id: requestId/);
  assert.match(mpWebhook, /code === '23505'/, 'duplicata (conflito de event_id) vira duplicate');
  assert.match(mpWebhook, /duplicate: result === 'duplicate'/);
  assert.match(mpWebhook, /\/preapproval\/\$\{encodeURIComponent\(notificationId\)\}/, 'relê o preapproval na API');
  assert.match(mpWebhook, /mapMpPreapprovalStatus\(mpStatusRaw\)/);
  assert.match(mpWebhook, /external_reference/, 'o usuário vem do preapproval relido, não da query');
  assert.doesNotMatch(mpWebhook, /searchParams\.get\('(external_reference|user_id|userId)'\)/, 'usuário nunca vem da query');
});

test('MP webhook: cancelamento mantém acesso até o fim do período pago; estado desconhecido não muda o acesso', () => {
  assert.match(mpWebhook, /cancel_at_period_end = true/, 'cancelado com período vigente fica active + cancel_at_period_end');
  assert.match(mpWebhook, /canceled_at_period_end/);
  assert.match(mpWebhook, /unknown_status/);
  assert.match(mpWebhook, /mpPeriodEndFrom\(preapproval\)/, 'fim do período pago do preapproval autorizado');
  assert.match(mpWebhook, /preapproval_mismatch/, 'preapproval antigo não sobrescreve o novo');
});

test('MP webhook: tópico diferente de preapproval só registra; sem id, reconhece sem tocar no banco', () => {
  assert.match(mpWebhook, /topic !== 'preapproval'/);
  assert.match(mpWebhook, /result: 'ignored'/);
  assert.match(mpWebhook, /preapproval_not_found/);
  assert.match(mpWebhook, /orphan/);
});

test('MP webhook: higiene — sem CORS curinga, sem detalhe interno do erro, sem log com dado pessoal', () => {
  assert.doesNotMatch(mpWebhook, /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*/i);
  assert.doesNotMatch(mpWebhook, /error\.(message|stack)|String\(error\)|JSON\.stringify\(error\)/);
  assert.doesNotMatch(mpWebhook, /Deno\.env\.get\('SUPABASE_(SERVICE|SECRET)/i);
  assert.doesNotMatch(mpWebhook, /console\.(log|info|warn|error)\([^)]*(rawBody|event\.data|payer_email|email)/, 'log com corpo/dados do evento');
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
