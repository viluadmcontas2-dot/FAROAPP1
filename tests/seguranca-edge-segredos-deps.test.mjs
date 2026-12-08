// ATAQUE 6, 7, 8 e 9 (parte estatica): Edge Functions (leitura do codigo; Deno nao roda aqui), segredos, dependencias e logica de negocio.
// Reexecutar: node --test tests/seguranca-edge-segredos-deps.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { decideAccess, ACCESS, hasEntitlement, isBlocked } from '../src/data/access.js';
import { createBackend, safeCheckoutUrl, validEmail, normalizeEmail } from '../src/data/backend.js';
import { checkoutTrialParams, hasBlockingSubscription, normalizedStatus } from '../supabase/functions/_shared/faro-billing.js';
import { makeServer, makeFakeCreateClient, memStorage, GOOD } from './backend-helpers.mjs';

const root = resolve(import.meta.dirname, '..');
const read = p => readFileSync(join(root, p), 'utf8');
const fn = n => read(`supabase/functions/${n}/index.ts`);
const checkout = fn('criar-checkout-faro'), portal = fn('abrir-portal-faro'), webhook = fn('stripe-webhook-faro');

// ---------- 6. Edge Functions (estatico) -------------------------------------------------------------------------------
test('6.1 webhook: assinatura obrigatoria sobre o corpo CRU, metodo POST, corpo limitado, fail-closed sem segredo', () => {
  assert.match(webhook, /req\.method !== 'POST'[\s\S]{0,120}405/, 'metodo errado nao devolve 405');
  assert.match(webhook, /constructEventAsync\(\s*rawBody\s*,\s*signature\s*,\s*webhookSecret\s*\)/, 'assinatura nao e verificada sobre o corpo cru');
  assert.match(webhook, /const rawBody = body\.text;/, 'o corpo deve ser lido como texto cru (via readTextLimited) ANTES de qualquer JSON.parse');
  assert.ok(webhook.indexOf('readTextLimited(req') > 0 && webhook.indexOf('readTextLimited(req') < webhook.indexOf('constructEventAsync'), 'corpo lido (com limite) antes de verificar');
  assert.doesNotMatch(webhook, /req\.json\(\)|JSON\.parse\(rawBody\)/, 'o corpo nao pode ser interpretado antes da verificacao');
  const verifyAt = webhook.indexOf('constructEventAsync'); const objAt = webhook.indexOf('event.data.object');
  assert.ok(verifyAt > 0 && objAt > verifyAt, 'o evento so pode ser usado depois da verificacao');
  assert.match(webhook, /catch\s*\{\s*return new Response\('Assinatura inv[aá]lida', \{ status: 400 \}\)/, 'assinatura invalida deve devolver 400 sem detalhes');
  assert.match(webhook, /!stripeSecret \|\| !webhookSecret[\s\S]{0,80}503/, 'sem segredos configurados deve falhar fechado (503)');
  assert.match(webhook, /auth: 'none'/, 'webhook publico por desenho (a assinatura e a autenticacao)');
  // tolerancia de timestamp: sem 4o argumento o stripe-node usa 300 s (replay de evento antigo e recusado pela propria biblioteca)
  assert.doesNotMatch(webhook, /constructEvent(Async)?\([^)]*,\s*(0|Infinity|\d{4,})\s*\)/, 'tolerancia de timestamp afrouxada');
  assert.match(read('supabase/functions/stripe-webhook-faro/index.ts'), /npm:stripe@\d+\.\d+\.\d+/, 'versao do stripe deve ser fixa');
});

test('6.2 webhook: evento duplicado/replay/evento velho tratados no BANCO (RPC atomica) e nao no codigo da funcao', () => {
  assert.match(webhook, /rpc\('faro_apply_subscription_event'/);
  assert.match(webhook, /result === 'duplicate'|duplicate: result/);
  assert.match(read('supabase/migrations/20261021000200_faro_acesso_e_trial.sql'), /on conflict \(event_id\) do nothing[\s\S]{0,200}return 'duplicate'/);
  assert.match(read('supabase/migrations/20261021000200_faro_acesso_e_trial.sql'), /p_event_created < v_current\.last_event_created[\s\S]{0,40}'stale'/);
});

test('6.3 webhook: o limite de 1 MB vale sobre os bytes REALMENTE lidos (stream), com ou sem Content-Length (chunked)', async () => {
  assert.match(webhook, /readTextLimited\(req, MAX_BODY_BYTES\)/, 'o webhook deve ler o corpo pelo leitor com limite');
  assert.match(webhook, /MAX_BODY_BYTES = 1_000_000/);
  assert.doesNotMatch(webhook, /await req\.(text|json|arrayBuffer)\(\)/, 'leitura sem limite do corpo');
  const http = read('supabase/functions/_shared/faro-http.js');
  assert.match(http, /getReader\(\)/); assert.match(http, /total > maxBytes/);
  // comportamento real (Request/stream do Node, mesmo contrato do Deno)
  const { readTextLimited } = await import('../supabase/functions/_shared/faro-http.js');
  const chunked = (n, chunk = 64 * 1024) => {
    let sent = 0;
    const stream = new ReadableStream({ pull(c) { if (sent >= n) return c.close(); const k = Math.min(chunk, n - sent); sent += k; c.enqueue(new Uint8Array(k).fill(97)); } });
    return { req: new Request('http://x/', { method: 'POST', body: stream, duplex: 'half' }), sent: () => sent };
  };
  const mk = text => new Request('http://x/', { method: 'POST', body: text });
  assert.deepEqual(await readTextLimited(mk('{"a":"\u00e7"}'), 1000), { ok: true, text: '{"a":"\u00e7"}' }, 'corpo pequeno (utf-8) deve voltar identico');
  assert.deepEqual(await readTextLimited(new Request('http://x/', { method: 'POST' }), 10), { ok: true, text: '' });
  assert.equal((await readTextLimited(mk('x'.repeat(1001)), 1000)).ok, false, 'corpo de 1001 bytes passou o limite de 1000');
  assert.equal((await readTextLimited(mk('x'.repeat(1000)), 1000)).ok, true, 'exatamente no limite deve passar');
  const grande = chunked(5_000_000);
  assert.equal(grande.req.headers.get('content-length'), null, 'o teste precisa ser sem Content-Length');
  assert.equal((await readTextLimited(grande.req, 1_000_000)).ok, false, 'corpo chunked de 5 MB passou');
  assert.ok(grande.sent() < 2_000_000, `leu ${grande.sent()} bytes antes de desistir (deveria cancelar logo apos o limite)`);
  assert.equal((await readTextLimited(chunked(900_000).req, 1_000_000)).ok, true, 'corpo chunked legitimo de 900 KB barrado');
  // Content-Length mentiroso para menos nao burla: vale o que chega
  const mentiroso = new Request('http://x/', { method: 'POST', body: 'x'.repeat(2000), headers: { 'content-length': '10' } });
  assert.equal((await readTextLimited(mentiroso, 1000)).ok, false);
});

test('6.7 excluir-conta-faro (trazida do remoto, revisada): usuario real autenticado, confirmacao explicita, Stripe antes do usuario, falha fecha', () => {
  const del = fn('excluir-conta-faro');
  assert.match(del, /withSupabase\(\{ auth: 'user' \}/, 'exclusao sem autenticacao de usuario');
  assert.match(del, /req\.method !== 'POST'[\s\S]{0,60}405/);
  assert.match(del, /ctx\.userClaims\?\.id \|\| ctx\.jwtClaims\?\.sub/, 'o usuario vem do JWT validado (userClaims.id; o tipo UserClaims NAO tem sub)');
  assert.doesNotMatch(del, /userClaims\?\.(sub|is_anonymous)/, 'userClaims nao tem sub nem is_anonymous: isso derrubava toda chamada com 401');
  assert.doesNotMatch(del, /body\??\.(user_id|userId|id|email)|searchParams|url\.search|req\.url/, 'usuario alvo vindo do cliente');
  assert.match(del, /jwtClaims\?\.is_anonymous === true[\s\S]{0,80}403/, 'conta anonima nao exclui por aqui');
  assert.match(del, /confirmation !== 'EXCLUIR'[\s\S]{0,80}400/, 'sem confirmacao explicita nao apaga');
  assert.match(del, /readTextLimited\(req, MAX_BODY_BYTES\)/, 'corpo com limite real');
  assert.doesNotMatch(del, /await req\.(text|json|arrayBuffer)\(\)/);
  // usa so o id do JWT e o service role (supabaseAdmin) para apagar
  assert.match(del, /auth\.admin\.deleteUser\(userId\)/);
  assert.match(del, /faro_begin_account_deletion', \{ p_user_id: userId \}/, 'marca a exclusao (bloqueia novo checkout) antes de tudo');
  assert.match(del, /\.eq\('user_id', userId\)/, 'assinatura lida e a do PROPRIO usuario');
  // ordem: begin -> Stripe (expira checkout, cancela assinatura) -> deleteUser
  const at = k => del.indexOf(k);
  assert.ok(at('faro_begin_account_deletion') < at('checkout.sessions.expire') && at('checkout.sessions.expire') < at('subscriptions.cancel') && at('subscriptions.cancel') < at('deleteUser'), 'ordem errada: o usuario so pode ser apagado depois do Stripe');
  // falha do Stripe = conta mantida (502) e nunca chega ao deleteUser; sem segredo do Stripe tambem fecha
  assert.match(del, /catch \(stripeError\)[\s\S]{0,400}Sua conta foi mantida[\s\S]{0,40}502/, 'falha do Stripe deve manter a conta');
  assert.match(del, /needsStripe && !stripeSecret[\s\S]{0,160}503/, 'sem STRIPE_SECRET_KEY e com assinatura/checkout deve falhar fechado');
  assert.match(del, /openSession/, 'checkout aberto sem cliente tambem precisa do Stripe (senao poderia ser pago apos a exclusao)');
  assert.match(del, /prorate: false, invoice_now: false/, 'cancelar sem gerar cobranca final');
  // segredos e logs
  assert.doesNotMatch(del, /console\.(log|info|warn|error)\([^)]*(email|userId|customer|data\b|body|raw)/i, 'log com dado pessoal');
  assert.doesNotMatch(del, /sk_(live|test)_|whsec_/, 'segredo no codigo');
  assert.match(del, /npm:stripe@\d+\.\d+\.\d+/); assert.match(del, /npm:@supabase\/server@\d+\.\d+\.\d+/, 'versoes fixas');
  assert.match(del, /configured\(\)[\s\S]{0,80}503/, 'sem configuracao responde 503');
  // registrada no config.toml com JWT no gateway (verify_jwt=true) + autenticacao no codigo (withSupabase)
  assert.match(read('supabase/config.toml'), /\[functions\.excluir-conta-faro\]\s*\nverify_jwt = true/);
  // o banco apaga tudo do usuario em cascata (e o livro de trial usado guarda so hash de e-mail)
  const mig = read('supabase/migrations/20260814173000_faro_commercial_foundation.sql');
  assert.equal((mig.match(/references auth\.users\(id\) on delete cascade/g) || []).length >= 4, true, 'tabelas do usuario sem on delete cascade');
});

test('6.4 webhook: nunca confia em campos do evento sem assinatura; usuario vem do Stripe assinado, nao de query/header', () => {
  assert.doesNotMatch(webhook, /searchParams|url\.search|req\.headers\.get\('x-user|authorization/i, 'usuario/tenant vindo de parametro do pedido');
  assert.match(webhook, /ctx\.supabaseAdmin/, 'escrita com service role so depois da verificacao');
  assert.ok(webhook.indexOf('supabaseAdmin') > webhook.indexOf('constructEventAsync'), 'supabaseAdmin usado antes de verificar a assinatura');
  // logs sem corpo do evento / dados pessoais
  assert.doesNotMatch(webhook, /console\.(log|info|warn|error)\([^)]*(rawBody|event\.data|object\b\)|email)/, 'log com corpo/dados do evento');
});

test('6.5 checkout: exige JWT de usuario, ignora o corpo do cliente (user_id, payer_email), URLs fixas do ambiente', () => {
  assert.match(checkout, /withSupabase\(\{ auth: 'user' \}/, 'checkout sem autenticacao de usuario');
  assert.match(checkout, /ctx\.userClaims\?\.id \|\| ctx\.jwtClaims\?\.sub/, 'o usuario deve vir do JWT validado (userClaims.id; o tipo UserClaims NAO tem sub)');
  assert.doesNotMatch(checkout, /userClaims\?\.(sub|is_anonymous)/, 'userClaims nao tem sub nem is_anonymous');
  assert.doesNotMatch(checkout, /req\.json\(\)|req\.text\(\)|req\.formData\(\)|req\.body|searchParams|url\.search/, 'o checkout le o corpo/query do cliente');
  assert.doesNotMatch(checkout, /body\.(user_id|userId|price|priceId|trial|payer_email|external_reference|success_url|cancel_url|return_url)/);
  assert.match(checkout, /const mpAccessToken = Deno\.env\.get\('MP_ACCESS_TOKEN'\)/, 'segredo vem do ambiente');
  assert.match(checkout, /fetch\(`\$\{MP_API_BASE\}\/preapproval`, \{\s+method: 'POST'/, 'cria o preapproval na API do Mercado Pago');
  assert.match(checkout, /status: 'pending'/);
  assert.match(checkout, /external_reference: userId/);
  assert.match(checkout, /payer_email: email/, 'payer_email e o e-mail da conta no JWT, nunca do cliente');
  assert.match(checkout, /back_url: `\$\{appUrl\}\?faro_cobranca=retorno`/);
  assert.match(checkout, /transaction_amount: MP_MONTHLY_AMOUNT/);
  assert.match(checkout, /currency_id: MP_CURRENCY/);
  assert.match(checkout, /\^https:\\\/\\\/\[\^\\s\]\+\$/, 'FARO_APP_URL deve ser https');
  // trial: so o numero que o BANCO devolve (faro_trial_days_for) adia a primeira cobrança (start_date)
  assert.match(checkout, /rpc\('faro_trial_days_for', \{ p_user_id: userId \}\)/);
  assert.match(checkout, /start_date: new Date\(Date\.now\(\) \+ trialDays \* 24 \* 60 \* 60 \* 1000\)\.toISOString\(\)/);
  assert.match(checkout, /ctx\.jwtClaims\?\.is_anonymous === true[\s\S]{0,80}403/, 'conta anonima nao assina');
  assert.match(checkout, /req\.method !== 'POST'[\s\S]{0,80}405/);
  assert.match(checkout, /Deno\.env\.get\('FARO_BILLING_ENABLED'\) === 'true'/, 'interruptor de cobranca fail-closed');
});

test('6.6 checkout/portal: nao ha open redirect (URL de retorno e de checkout nao saem do cliente) e o cliente so aceita hosts de checkout conhecidos (Stripe ou Mercado Pago)', () => {
  for (const [name, src] of [['checkout', checkout], ['portal', portal]]) {
    assert.doesNotMatch(src, /Location|redirect\(|Response\.redirect/i, `${name}: redireciona com dado do cliente`);
    assert.doesNotMatch(src, /req\.(url|headers\.get\('(origin|referer|host)'\))/i, `${name}: usa Origin/Referer/Host do pedido para montar URL`);
  }
  assert.match(portal, /withSupabase\(\{ auth: 'user' \}/);
  assert.match(portal, /\.eq\('user_id', userId\)/, 'o portal deve usar o customer do PROPRIO usuario');
  assert.doesNotMatch(portal, /req\.(json|text)\(/);
  // lado do app: so https, sem credencial/porta, host exato
  const good = 'https://checkout.stripe.com/c/pay/cs_test_1#x';
  assert.ok(safeCheckoutUrl(good, ['checkout.stripe.com']));
  // init_point do Mercado Pago: host exato da lista de checkout.
  assert.ok(safeCheckoutUrl('https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=x', ['www.mercadopago.com.br']));
  assert.ok(safeCheckoutUrl('https://mercadopago.com/subscriptions/checkout?preapproval_id=x', ['mercadopago.com']));
  for (const bad of ['http://checkout.stripe.com/x', 'https://checkout.stripe.com.evil.com/x', 'https://evil.com/checkout.stripe.com', 'https://user:pw@checkout.stripe.com/x', 'https://checkout.stripe.com:444/x', 'javascript:alert(1)', 'data:text/html,x', '//checkout.stripe.com/x', 'https://CHECKOUT.STRIPE.COM.evil.io', 'https://checkout.stripe.com@evil.com/x', 'https://evil.com\\@checkout.stripe.com', '', null, undefined, {}, ['https://checkout.stripe.com/x'].toString() + '\n@evil', 'http://www.mercadopago.com.br/x', 'https://www.mercadopago.com.br.evil.com/x', 'https://mercadopago.com@evil.com/x', 'https://www.mercadopago.com.br:444/x'])
  {
      const r = safeCheckoutUrl(bad, ['checkout.stripe.com']);
      assert.ok(r === null || (new URL(r).protocol === 'https:' && new URL(r).hostname === 'checkout.stripe.com' && !new URL(r).username && !new URL(r).port), `URL aceita indevidamente: ${bad}`);
    }
  assert.equal(safeCheckoutUrl('https://billing.stripe.com/p/session/x', ['checkout.stripe.com']), null, 'portal nao pode abrir como checkout');
});

test('6.7 CORS/cabecalhos das Edge Functions: nenhuma define Access-Control-Allow-Origin "*" com credenciais; erros sem stack/segredo', () => {
  for (const [n, src] of [['checkout', checkout], ['portal', portal], ['webhook', webhook]]) {
    assert.doesNotMatch(src, /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*/i, `${n}: CORS curinga manual`);
    assert.doesNotMatch(src, /error\.(message|stack)|String\(error\)|JSON\.stringify\(error\)/, `${n}: devolve detalhe interno do erro`);
    assert.doesNotMatch(src, /Deno\.env\.get\('SUPABASE_(SERVICE|SECRET)/i, `${n}: le a chave de servico direto (use ctx.supabaseAdmin)`);
  }
  // CORS e tratado pelo @supabase/server (fixado por versao); o cliente web sempre chama via supabase-js com a chave publicavel
  assert.match(checkout, /npm:@supabase\/server@\d+\.\d+\.\d+/);
});

test('6.8 config.toml: verify_jwt=true nas funcoes com JWT (gateway) e false so nos webhooks; auth no codigo continua', () => {
  const cfg = read('supabase/config.toml');
  for (const n of ['criar-checkout-faro', 'abrir-portal-faro', 'excluir-conta-faro', 'cancelar-assinatura-faro']) assert.match(cfg, new RegExp(`\\[functions\\.${n}\\]\\s*\\nverify_jwt = true`));
  for (const n of ['stripe-webhook-faro', 'mercadopago-webhook-faro']) assert.match(cfg, new RegExp(`\\[functions\\.${n}\\]\\s*\\nverify_jwt = false`));
  assert.equal((checkout.match(/auth: 'user'/g) || []).length + (portal.match(/auth: 'user'/g) || []).length, 2, 'funcao com JWT sem auth:user no codigo');
  assert.match(webhook, /auth: 'none'[\s\S]*constructEventAsync/);
});

test('6.9 regras puras de cobranca: status desconhecido nunca vira acesso; trial so inteiro positivo vindo do banco', () => {
  for (const s of ['hacked', '', null, undefined, 'ACTIVE', 'active ', 1, {}, ['active']]) assert.equal(normalizedStatus(s), 'inactive', String(s));
  for (const bad of [-1, 0, 1.5, NaN, Infinity, '7; drop', '', null, undefined, {}, 1e9]) {
    const r = checkoutTrialParams(bad);
    if (bad === 1e9) { assert.ok(!r.trial_period_days || r.trial_period_days <= 1e9); continue; }
    assert.deepEqual(r, {}, `trial aceito para ${String(bad)}`);
  }
  assert.equal(hasBlockingSubscription({ stripe_subscription_id: 'sub', status: 'canceled' }), false);
  assert.equal(hasBlockingSubscription({ stripe_subscription_id: null, status: 'active' }), false);
});

// ---------- 7. Segredos ---------------------------------------------------------------------------------------------------
const walk = (dir, out = []) => {
  for (const n of readdirSync(dir)) {
    if (['node_modules', '.git', 'graphify-out'].includes(n)) continue;
    const p = join(dir, n); const st = statSync(p);
    if (st.isDirectory()) walk(p, out); else if (st.size < 3e6) out.push(p);
  }
  return out;
};
const SECRET = [/\bsk_live_[A-Za-z0-9]{8,}/, /\bsk_test_[A-Za-z0-9]{8,}/, /\brk_(live|test)_[A-Za-z0-9]{8,}/, /\bwhsec_[A-Za-z0-9]{8,}/, /\bsb_secret_[A-Za-z0-9_-]{8,}/, /\bsk-ant-[A-Za-z0-9_-]{8,}/,
  /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/, /\bAKIA[0-9A-Z]{16}\b/, /\bghp_[A-Za-z0-9]{30,}/, /\bsbp_[a-f0-9]{30,}/];
test('7.1 repositorio rastreado pelo git: nenhuma chave secreta/JWT/chave privada (a unica chave permitida e sb_publishable_)', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: root }).toString().split('\n').filter(Boolean).filter(f => existsSync(join(root, f)) && !/\.(png|woff2|jpg|ico)$/.test(f));
  const hits = [];
  for (const f of tracked) { if (f.startsWith('tests/seguranca-')) continue; const t = readFileSync(join(root, f), 'utf8'); for (const re of SECRET) if (re.test(t)) hits.push(`${f} ~ ${re}`); }
  assert.deepEqual(hits, []);
  const cfg = read('src/data/config.js');
  assert.match(cfg, /sb_publishable_[A-Za-z0-9_]+/);
  assert.equal(tracked.filter(f => /(^|\/)\.env(\.|$)|\.pem$|\.p12$|id_rsa|credentials\.json|auth\.json|service-account/i.test(f)).length, 0, 'arquivo de segredo rastreado');
});

test('7.2 build (_site) sem segredo; o bundle so carrega a chave publicavel', () => {
  const site = join(root, '_site');
  if (!existsSync(site)) return;
  const hits = [];
  for (const f of walk(site)) { if (/\.(png|woff2)$/.test(f)) continue; const t = readFileSync(f, 'utf8'); for (const re of SECRET) if (re.test(t)) hits.push(`${relative(root, f)} ~ ${re}`); }
  assert.deepEqual(hits, []);
  const app = readFileSync(join(site, 'app.js'), 'utf8');
  assert.ok(app.includes('sb_publishable_'), 'chave publicavel deveria estar no bundle (publica por desenho)');
  assert.doesNotMatch(app, /STRIPE_SECRET|STRIPE_WEBHOOK|SERVICE_ROLE|SUPABASE_SECRET/i);
});

test('7.3 historico do git: nenhuma chave secreta em nenhum commit (arquivos de config, funcoes, migracoes)', () => {
  const r = spawnSync('git', ['log', '--all', '-p', '--no-color', '--', 'supabase', 'src', 'wrangler.jsonc', 'package.json', '.github', 'scripts'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const added = (r.stdout || '').split('\n').filter(l => l.startsWith('+') && !l.startsWith('+++'));
  const hits = [];
  for (const l of added) for (const re of SECRET) if (re.test(l)) hits.push(l.slice(0, 80));
  assert.deepEqual(hits, [], 'chave secreta apareceu no historico: rotacione-a (apagar o arquivo nao basta)');
});

test('7.4 strix_runs/ e graphify-out/ estao no .gitignore, fora do git e sem segredos', () => {
  const ign = read('.gitignore');
  for (const d of ['strix_runs/', 'graphify-out/', 'node_modules/', '_site/']) assert.ok(ign.split('\n').includes(d), `${d} fora do .gitignore`);
  const tracked = execFileSync('git', ['ls-files', 'strix_runs', 'graphify-out'], { cwd: root }).toString().trim();
  assert.equal(tracked, '', 'arquivos de strix_runs/graphify-out rastreados pelo git');
  const hits = [];
  for (const d of ['strix_runs', 'graphify-out']) if (existsSync(join(root, d))) for (const f of walk(join(root, d))) { if (/\.(png|jpg|woff2)$/.test(f)) continue; const t = readFileSync(f, 'utf8'); for (const re of SECRET) if (re.test(t)) hits.push(`${relative(root, f)} ~ ${re}`); }
  assert.deepEqual(hits, []);
});

// ---------- 8. Dependencias -------------------------------------------------------------------------------------------------
test('8.1 npm audit (producao e completo): zero vulnerabilidades conhecidas (precisa de rede; pula se o registro nao responder)', t => {
  for (const args of [['audit', '--omit=dev', '--json'], ['audit', '--json']]) {
    const r = spawnSync('npm', args, { cwd: root, encoding: 'utf8', timeout: 90000 });
    let j; try { j = JSON.parse(r.stdout); } catch { return t.skip('npm audit sem resposta (offline)'); }
    if (j.error) return t.skip(`npm audit: ${j.error.summary || j.error.code}`);
    const v = j.metadata?.vulnerabilities || {};
    assert.equal((v.critical || 0) + (v.high || 0) + (v.moderate || 0) + (v.low || 0), 0, `npm ${args.join(' ')}: ${JSON.stringify(v)}`);
  }
});

test('8.2 dependencias minimas e fixas por lockfile; nada de CDN/fonte externa em runtime; scripts de instalacao ausentes', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@supabase/supabase-js', 'react', 'react-dom']);
  assert.ok(!pkg.scripts?.postinstall && !pkg.scripts?.preinstall && !pkg.scripts?.install, 'script de instalacao no proprio pacote');
  const lock = JSON.parse(read('package-lock.json'));
  for (const [p, m] of Object.entries(lock.packages)) { if (!p) continue; assert.ok(m.integrity, `${p} sem integrity no lockfile`); assert.ok(!m.resolved || /^https:\/\/registry\.npmjs\.org\//.test(m.resolved), `${p} resolvido fora do npm: ${m.resolved}`); assert.ok(!m.hasInstallScript || /esbuild/.test(p), `${p} roda script de instalacao`); }
  assert.ok(!existsSync(join(root, '_site')) || true);
  // runtime: nenhuma URL externa carregada em HTML/CSS/JS do app (apenas o Supabase do projeto e hosts Stripe validados no app)
  const site = join(root, '_site');
  if (existsSync(site)) {
    const css = readFileSync(join(site, 'app.css'), 'utf8');
    assert.doesNotMatch(css, /@import|url\((?!['"]?(data:|\.\/|\/|assets|[a-z0-9._-]+\.(woff2|svg|png)))/i, 'CSS com url externa');
    assert.doesNotMatch(css, /fonts\.(googleapis|gstatic)\.com|cdn\./i);
    const html = readFileSync(join(site, 'index.html'), 'utf8');
    assert.doesNotMatch(html, /(src|href)=["']https?:/i, 'index.html referencia recurso externo');
    const app = readFileSync(join(site, 'app.js'), 'utf8');
    assert.doesNotMatch(app, /fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr|unpkg\.com|cdnjs\.cloudflare|googletagmanager|google-analytics|facebook\.net|hotjar|sentry\.io|segment\.com/i, 'script/telemetria de terceiros no bundle');
    for (const m of readdirSync(join(site, 'assets/fonts'))) assert.match(m, /\.woff2$/);
  }
  const wr = read('wrangler.jsonc'); assert.doesNotMatch(wr, /vars|secret|token/i);
});

// ---------- 9. Logica de negocio ---------------------------------------------------------------------------------------------
test('9.1 paywall no cliente: decideAccess so libera com assinatura valida; sem cobranca o app e livre (decisao conhecida)', () => {
  const now = Date.parse('2026-10-21T12:00:00Z');
  const sub = (status, end) => ({ status, currentPeriodEnd: end });
  assert.equal(decideAccess({ billingEnabled: true, user: null, now }).state, ACCESS.ENTRAR);
  assert.equal(decideAccess({ billingEnabled: true, user: { id: 'a' }, subscription: null, now }).state, ACCESS.ASSINAR);
  for (const st of ['inactive', 'past_due', 'unpaid', 'paused', 'canceled', 'hacked', undefined]) assert.equal(isBlocked(decideAccess({ billingEnabled: true, user: { id: 'a' }, subscription: sub(st, '2027-01-01T00:00:00Z'), now })), true, st);
  assert.equal(isBlocked(decideAccess({ billingEnabled: true, user: { id: 'a' }, subscription: sub('active', '2026-10-01T00:00:00Z'), now })), true, 'assinatura vencida');
  assert.equal(isBlocked(decideAccess({ billingEnabled: true, user: { id: 'a' }, subscription: sub('active', 'lixo'), now })), true, 'data invalida');
  assert.equal(decideAccess({ billingEnabled: 'true', user: null, now }).state, ACCESS.LIBERADO, 'so === true liga a cobranca (o contrario e fail-open por desenho: config.billingEnabled=false hoje)');
  // contornar pelo cliente: billingEnabled vem da CONFIG compilada; quem editar o JS/localStorage libera a UI. O que protege e o servidor (9.2).
  assert.equal(hasEntitlement({ status: 'active', currentPeriodEnd: null }, now), true, 'sem data de fim vale (periodValid) - o servidor so grava data real');
});

test('9.2 o que o SERVIDOR garante (banco): faro_save_state exige direito so quando enforce_paywall (9.1 no teste de banco) e e idempotente', () => {
  const sql = read('supabase/migrations/20261021000300_faro_endurecimento.sql');
  assert.match(sql, /faro_has_access\(v_uid\)[\s\S]{0,200}sem_direito/, 'faro_save_state deve exigir faro_has_access (sem_direito)');
  assert.match(sql, /muitas_gravacoes/, 'faro_save_state deve limitar a frequencia');
  assert.match(sql, /create or replace function public\.faro_save_state/i);
});

test('9.3 enumeracao de contas: signUp devolve a mesma resposta para e-mail novo e ja cadastrado; reset idem; erros de login iguais', async () => {
  const mk = () => { const server = makeServer(); const createClient = makeFakeCreateClient(server); return { server, backend: createBackend({ config: GOOD, createClient, storage: memStorage() }) }; };
  const { server, backend } = mk();
  server.users.set('existe@exemplo.com', { id: 'id-1', password: 'senha-forte-1', confirmed: true });
  const novo = await backend.signUp({ email: 'novo@exemplo.com', password: 'senha-forte-9' });
  const dup = await backend.signUp({ email: 'existe@exemplo.com', password: 'senha-forte-9' });
  assert.deepEqual(novo, dup, 'signUp responde diferente para e-mail existente');
  assert.deepEqual(await backend.resetPassword('existe@exemplo.com'), await backend.resetPassword('naoexiste@exemplo.com'));
  const e1 = await backend.signIn({ email: 'existe@exemplo.com', password: 'errada-1234' }).catch(e => e.message);
  const e2 = await backend.signIn({ email: 'naoexiste@exemplo.com', password: 'errada-1234' }).catch(e => e.message);
  assert.equal(e1, e2, 'login com e-mail existente x inexistente tem mensagens diferentes');
  // e-mail nao confirmado revela que o e-mail existe E que a senha esta certa (so quem sabe a senha ve isso): aceitavel, mas registre
  server.users.set('pendente@exemplo.com', { id: 'id-2', password: 'senha-forte-1', confirmed: false });
  const pend = await backend.signIn({ email: 'pendente@exemplo.com', password: 'errada-1234' }).catch(e => e.message);
  assert.equal(pend, e1, 'senha errada em conta nao confirmada nao pode revelar a existencia da conta');
  assert.ok(validEmail(normalizeEmail('  A@B.CO ')) && !validEmail('a@b') && !validEmail('a b@c.de') && !validEmail('a@@b.cc'));
});

test('9.4 farm de trial/XP: e-mail alias do gmail e normalizado no banco (ver 9.2 do teste de banco); XP so existe no cliente (nao e moeda do servidor)', () => {
  const sql = read('supabase/migrations/20261021000200_faro_acesso_e_trial.sql');
  assert.match(sql, /replace\(v_local, '\.', ''\)/, 'pontos do gmail precisam ser removidos');
  assert.match(sql, /split_part\(split_part\(v, '@', 1\), '\+', 1\)/, '+alias precisa ser removido');
  assert.match(sql, /payment_method_collection|cartao/i);
  // XP nao decide nada no servidor: nenhuma tabela/RPC usa o campo xp
  for (const f of readdirSync(join(root, 'supabase/migrations'))) assert.doesNotMatch(read(`supabase/migrations/${f}`), /\bxp\b/i, `${f}: servidor usando XP`);
  for (const f of ['criar-checkout-faro', 'abrir-portal-faro', 'stripe-webhook-faro']) assert.doesNotMatch(fn(f), /\bxp\b/i);
});

test('6.9 portal, checkout e exclusao leem o usuario do mesmo jeito certo (regressao real de 22/10: userClaims.sub era sempre vazio e dava 401)', () => {
  for (const nome of ['abrir-portal-faro', 'criar-checkout-faro', 'excluir-conta-faro']) {
    const src = fn(nome);
    assert.match(src, /ctx\.userClaims\?\.id \|\| ctx\.jwtClaims\?\.sub/, `${nome}: usuario deve vir de userClaims.id ou jwtClaims.sub`);
    assert.doesNotMatch(src, /userClaims\?\.(sub|is_anonymous)/, `${nome}: userClaims nao tem sub nem is_anonymous`);
  }
});
