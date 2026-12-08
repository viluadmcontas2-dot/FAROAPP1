// Regra de acesso (paywall): puro, sem rede. Liberado | precisa_entrar | precisa_assinar | trial_acabando.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decideAccess, hasEntitlement, daysLeft, isBlocked, blockedIntro, ACCESS } from '../src/data/access.js';

const NOW = Date.parse('2026-10-21T12:00:00Z');
const inDays = n => new Date(NOW + n * 86400000).toISOString();
const user = { id: 'u1', email: 'a@b.com' };

test('cobrança desligada: sempre liberado, sem login', () => {
  for (const subscription of [null, undefined, { status: 'canceled' }, { status: 'active' }]) {
    const d = decideAccess({ billingEnabled: false, user: null, subscription, now: NOW });
    assert.equal(d.state, ACCESS.LIBERADO);
    assert.equal(isBlocked(d), false);
  }
  assert.equal(decideAccess({ now: NOW }).state, 'liberado'); // sem nada = desligada
  assert.equal(decideAccess({ billingEnabled: 'true', user: null, now: NOW }).state, 'liberado'); // só `true` liga (fail-closed da config)
});

test('cobrança ligada: sem sessão manda entrar', () => {
  const d = decideAccess({ billingEnabled: true, user: null, subscription: { status: 'active', currentPeriodEnd: inDays(30) }, now: NOW });
  assert.equal(d.state, 'precisa_entrar');
  assert.equal(isBlocked(d), true);
});

test('cobrança ligada: sem direito manda assinar (inativa, vencida, em atraso, cancelada)', () => {
  const casos = [null, { status: 'inactive' }, { status: 'canceled', currentPeriodEnd: inDays(10) }, { status: 'past_due', currentPeriodEnd: inDays(10) }, { status: 'unpaid' },
    { status: 'active', currentPeriodEnd: inDays(-1) }, { status: 'trialing', currentPeriodEnd: inDays(-2) }, { status: 'active', currentPeriodEnd: 'lixo' },
    { status: 'pending', currentPeriodEnd: inDays(10) }, { status: 'paused', currentPeriodEnd: inDays(10) }]; // Mercado Pago: pending = preapproval criado, ainda não autorizado; paused = pausado
  for (const subscription of casos) {
    const d = decideAccess({ billingEnabled: true, user, subscription, now: NOW });
    assert.equal(d.state, 'precisa_assinar', JSON.stringify(subscription));
    assert.equal(isBlocked(d), true);
  }
});

test('cobrança ligada: assinatura ativa ou em teste libera', () => {
  assert.equal(decideAccess({ billingEnabled: true, user, subscription: { status: 'active', currentPeriodEnd: inDays(20) }, now: NOW }).state, 'liberado');
  assert.equal(decideAccess({ billingEnabled: true, user, subscription: { status: 'active', currentPeriodEnd: null }, now: NOW }).state, 'liberado');
  const t = decideAccess({ billingEnabled: true, user, subscription: { status: 'trialing', currentPeriodEnd: inDays(6) }, now: NOW });
  assert.equal(t.state, 'liberado');
  assert.equal(t.daysLeft, 6);
  // Mercado Pago: authorized (assinatura viva no Mercado Pago) libera.
  assert.equal(decideAccess({ billingEnabled: true, user, subscription: { status: 'authorized', currentPeriodEnd: inDays(20) }, now: NOW }).state, 'liberado');
});

test('teste acabando: libera, mas avisa quando faltam poucos dias', () => {
  const d = decideAccess({ billingEnabled: true, user, subscription: { status: 'trialing', currentPeriodEnd: inDays(2) }, now: NOW });
  assert.equal(d.state, 'trial_acabando');
  assert.equal(d.daysLeft, 2);
  assert.equal(isBlocked(d), false);
  assert.equal(decideAccess({ billingEnabled: true, user, subscription: { status: 'trialing', currentPeriodEnd: inDays(3) }, now: NOW }).state, 'trial_acabando');
  assert.equal(decideAccess({ billingEnabled: true, user, subscription: { status: 'trialing', currentPeriodEnd: inDays(4) }, now: NOW }).state, 'liberado');
});

// ADR 0010: o teste acaba sem cartão e a assinatura é cancelada. Quem volta já usou o teste (vale uma vez): a tela não pode oferecer outro.
test('texto da tela bloqueada: quem nunca assinou começa o teste; quem já teve assinatura assina de novo', () => {
  const d = subscription => decideAccess({ billingEnabled: true, user, subscription, now: NOW });
  assert.match(blockedIntro(d(null)), /Comece o teste grátis para usar o Faro/);
  assert.match(blockedIntro(d({ status: 'inactive' })), /Comece o teste grátis/, 'cliente criado no começo do checkout, sem assinatura: ainda não usou o teste');
  for (const sub of [{ status: 'canceled', currentPeriodEnd: inDays(-1) }, { status: 'canceled' }, { status: 'trialing', currentPeriodEnd: inDays(-1) }]) {
    const t = blockedIntro(d(sub));
    assert.match(t, /Assine para voltar a usar o Faro/, JSON.stringify(sub));
    assert.doesNotMatch(t, /teste grátis/, `${JSON.stringify(sub)}: o teste já foi usado`);
  }
  for (const status of ['past_due', 'unpaid']) assert.match(blockedIntro(d({ status })), /Atualize o pagamento para voltar a usar o Faro/, status);
  // Mercado Pago: pending = começou o checkout e ainda não confirmou o pagamento; volta ao checkout, sem oferecer outro teste.
  assert.match(blockedIntro(d({ status: 'pending' })), /ainda não confirmou o pagamento/);
  assert.doesNotMatch(blockedIntro(d({ status: 'pending' })), /teste grátis/, 'pending: checkout já iniciado, não oferece outro teste');
  assert.match(blockedIntro(decideAccess({ billingEnabled: true, user: null, now: NOW })), /Entre ou crie sua conta para usar o Faro/);
  for (const sub of [null, { status: 'canceled' }, { status: 'past_due' }]) assert.match(blockedIntro(d(sub)), /Seus dados continuam salvos neste aparelho/);
});

test('tela de assinatura cancelada avisa que o 2º checkout cobra já e que o teste não repete', () => {
  const linha = readFileSync(new URL('../src/ui/vals-secondary.js', import.meta.url), 'utf8').split('\n').find(l => l.includes("title: 'Assinatura cancelada'"));
  assert.ok(linha, 'caso canceled/paused existe');
  assert.match(linha, /cobrado já no começo/); assert.match(linha, /O teste grátis vale uma vez por pessoa/);
  assert.match(linha, /label: 'Assinar de novo'/, 'o e2e procura este botão');
});

test('tela de assinatura aguardando confirmação: pending do Mercado Pago volta ao checkout', () => {
  const linha = readFileSync(new URL('../src/ui/vals-secondary.js', import.meta.url), 'utf8').split('\n').find(l => l.includes("case 'pending'"));
  assert.ok(linha, 'caso pending existe');
  assert.match(linha, /Assinatura aguardando confirmação/);
  assert.match(linha, /Mercado Pago/);
  assert.match(linha, /label: 'Continuar assinatura'/, 'o botão volta ao checkout (reuso do init_point)');
});

test('assinatura autorizada no Mercado Pago aparece como ativa', () => {
  const src = readFileSync(new URL('../src/ui/vals-secondary.js', import.meta.url), 'utf8');
  assert.match(src, /case 'active': case 'authorized':/, 'authorized cai no mesmo cartão de assinatura ativa');
});

// N1 (revisão, passo 8): quem só tem Mercado Pago não tem portal do Stripe —
// o cartão oferece "Cancelar assinatura" (via API) em vez de "Gerenciar assinatura".
test('tela Conta: assinante só-MP cancela pela API; assinante Stripe usa o portal', () => {
  const src = readFileSync(new URL('../src/ui/vals-secondary.js', import.meta.url), 'utf8');
  const active = src.split('\n').find(l => l.includes("case 'active': case 'authorized':"));
  assert.ok(active, 'caso active/authorized existe');
  assert.match(active, /action: isMp \? 'cancel' : 'portal'/, 'MP cancela, Stripe abre o portal');
  assert.match(active, /label: isMp \? 'Cancelar assinatura' : 'Gerenciar assinatura'/);
  assert.match(active, /if \(isMp && sub\.cancelAtPeriodEnd\)/, 'MP já cancelado não oferece outra ação');
  const trial = src.split('\n').find(l => l.includes("case 'trialing':"));
  assert.ok(trial, 'caso trialing existe');
  assert.match(trial, /action: isMp \? 'cancel' : 'portal'/, 'trial do Mercado Pago também cancela pela API');
  assert.match(src, /cancel: conta\.cancelSub/, 'a ação cancel chama conta.cancelSub');
  const actions = readFileSync(new URL('../src/ui/conta-actions.js', import.meta.url), 'utf8');
  assert.match(actions, /async cancelSub\(\)/, 'conta.cancelSub existe');
  assert.match(actions, /window\.confirm\('Cancelar a assinatura/, 'cancelar pede confirmação');
  assert.match(actions, /cancelSubscription\(\{ confirmed: true \}\)/, 'só cancela com confirmação');
  const backend = readFileSync(new URL('../src/data/backend.js', import.meta.url), 'utf8');
  assert.match(backend, /functions\.invoke\('cancelar-assinatura-faro'/, 'backend chama a função de cancelamento');
  assert.match(backend, /cancelSubscription,/, 'cancelSubscription é exportado');
});

// Inadimplente (simplificação, 08/12/2026): quem só tem Mercado Pago atualiza
// o pagamento por um novo checkout (o portal do Stripe devolve 404 sem
// stripe_customer_id); assinante Stripe continua no portal.
test('tela Conta: inadimplente só-MP atualiza o pagamento por novo checkout; Stripe usa o portal', () => {
  const src = readFileSync(new URL('../src/ui/vals-secondary.js', import.meta.url), 'utf8');
  const pastDue = src.split('\n').find(l => l.includes("case 'past_due': case 'unpaid':"));
  assert.ok(pastDue, 'caso past_due/unpaid existe');
  assert.match(pastDue, /action: isMp \? 'checkout' : 'portal'/, 'MP vai para novo checkout, Stripe abre o portal');
  assert.match(pastDue, /label: 'Atualizar pagamento'/);
  assert.match(src, /checkout: conta\.checkout/, 'a ação checkout chama conta.checkout');
  const backend = readFileSync(new URL('../src/data/backend.js', import.meta.url), 'utf8');
  assert.match(backend, /invokeAndGo\('criar-checkout-faro'/, 'checkout abre criar-checkout-faro');
  const actions = readFileSync(new URL('../src/ui/conta-actions.js', import.meta.url), 'utf8');
  assert.match(actions, /async checkout\(method\)/, 'conta.checkout recebe o método');
  assert.match(actions, /startCheckout\(m \? \{ paymentMethod: m \} : \{\}\)/, 'conta.checkout passa o método ao backend');
});

// N2 (revisão, passo 8): o webhook do Mercado Pago escreve status `trialing`
// com current_period_end no fim do trial quando a primeira cobrança está
// adiada (start_date) — e o aviso de fim de teste já existente passa a
// disparar para o Mercado Pago sem outra mudança no acesso.
test('aviso de fim de teste dispara para o trial do Mercado Pago (status trialing)', () => {
  const mpTrial = { status: 'trialing', currentPeriodEnd: inDays(2) };
  const d = decideAccess({ billingEnabled: true, user, subscription: mpTrial, now: NOW });
  assert.equal(d.state, 'trial_acabando');
  assert.equal(d.daysLeft, 2);
  assert.equal(isBlocked(d), false);
  assert.equal(decideAccess({ billingEnabled: true, user, subscription: { status: 'trialing', currentPeriodEnd: inDays(6) }, now: NOW }).state, 'liberado');
});

test('auxiliares: direito e dias restantes', () => {
  assert.equal(hasEntitlement({ status: 'active' }, NOW), true);
  assert.equal(hasEntitlement({ status: 'authorized' }, NOW), true, 'Mercado Pago: authorized dá direito');
  assert.equal(hasEntitlement({ status: 'pending' }, NOW), false, 'Mercado Pago: pending não dá direito');
  assert.equal(hasEntitlement({ status: 'paused' }, NOW), false);
  assert.equal(hasEntitlement({ status: 'past_due' }, NOW), false);
  assert.equal(hasEntitlement(null, NOW), false);
  assert.equal(daysLeft({ currentPeriodEnd: inDays(0.2) }, NOW), 1);
  assert.equal(daysLeft({ currentPeriodEnd: inDays(-5) }, NOW), 0);
  assert.equal(daysLeft({}, NOW), null);
});

// Pix recorrente (Opção A): a tela de assinatura oferece Pix ou cartão
// antes do checkout; a assinatura ativa mostra o método (Pix = débito
// automático); o pending com Pix explica a autorização no banco.
test('tela Conta: assinatura oferece Pix ou cartão; ativa mostra o método', () => {
  const src = readFileSync(new URL('../src/ui/vals-secondary.js', import.meta.url), 'utf8');
  const def = src.split('\n').find(l => l.includes("title: 'Sem assinatura'"));
  assert.ok(def, 'caso sem assinatura existe');
  assert.match(def, /methods: true/, 'nova assinatura oferece a escolha do método');
  const canceled = src.split('\n').find(l => l.includes("title: 'Assinatura cancelada'"));
  assert.ok(canceled, 'caso cancelada existe');
  assert.match(canceled, /methods: true/);
  const pending = src.split('\n').find(l => l.includes("case 'pending'"));
  assert.ok(pending, 'caso pending existe');
  assert.doesNotMatch(pending, /methods: true/, 'pending reusa o init_point, sem nova escolha');
  assert.match(pending, /Você escolheu Pix/, 'pending com Pix explica a autorização no banco');
  assert.match(src, /Pagamento via Pix — débito automático/, 'ativa mostra Pix como débito automático');
  assert.match(src, /const hasMethods = subView\.methods === true/, 'o cartão expõe hasMethods');
  assert.match(src, /hasAction: !!onSub, hasMethods, onAction/, 'o cartão passa hasMethods ao template');
  assert.match(src, /onPix: \(\) => conta\.checkout\('pix'\)/, 'Pix chama checkout com pix');
  assert.match(src, /onCard: \(\) => conta\.checkout\('card'\)/, 'cartão chama checkout com card');
  const tpl = readFileSync(new URL('../src/ui/template.body.html', import.meta.url), 'utf8');
  assert.match(tpl, /conta\.subscription\.onPix/, 'template tem o botão Pix');
  assert.match(tpl, /conta\.subscription\.onCard/, 'template tem o botão de cartão');
  assert.match(tpl, /Pix · débito automático/, 'rótulo do Pix');
});
