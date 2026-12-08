# Linha de base dos testes — 2026-12-07

Base: f8b7998, branch `claude/faro-mercado-pago`, PC VVMACHINE (Windows).
Comando: `npm run check` (node --test tests/*.test.mjs), após `npm install`.
Arquivo de log original (fora do repo): baseline-testes.log.

## Resultado

- tests: 336
- pass: 227
- fail: 10
- skipped: 99
- exit: 1

## Falhas (pré-existentes na base limpa, antes do PR #41)

1. `tests/graphify-gate.test.mjs` — o arquivo inteiro falha.
2. `tests/graphify-global.test.mjs` — "instala duas vezes, cria
   configurações e funciona via entrada padrão fora do repo"
   (1 !== 0); "preserva chaves e ganchos existentes e mantém backup
   único" e "JSON inválido mantém original e backup e informa erro
   com saída zero" — ENOENT `C:\dev\null` (o teste usa /dev/null,
   que não existe no Windows).
3. `tests/seguranca-xss-csp.test.mjs` — 2.1, 2.2, 2.3 e 2.6:
   caminho com `undefined` (ex.: `...\undefined\sw.js`) — o teste
   espera um diretório de saída ou variável que não está definido
   sem o build; a investigar antes da tarefa 3.

## Pulados (99)

Testes de navegador marcados "# Chromium ou Playwright nao
encontrados" — o PC não tem Chromium/Playwright instalado.

## Regra

Nenhuma tarefa pode piorar este placar. Se um passo novo quebrar
teste que passava, o passo volta.

## Depois do PR #41 (cherry-pick 51d1b97)

- Rodada 1 após o cherry-pick: 338 testes, 228 pass, 11 fail.
- Rodada 2 (repetição, sem mudar nada): 338 testes, 229 pass,
  10 fail, 99 skipped — os mesmos 10 da base.
- Veredito: o cherry-pick não piorou o placar. A rodada com 11
  falhas foi flutuação: o teste app-template-compiler:92 passa
  11/11 isolado e falha só na suíte cheia (interferência entre
  arquivos de teste).
- Os 2 testes novos do PR #41 passam.
- Nota: rodar a suíte suja `src/ui/pseudo.gen.css` e
  `src/ui/view.gen.js` (só fim de linha LF/CRLF, sem mudança de
  conteúdo) — restaurar antes de commitar.

## Tarefa 1 — banco (2026-12-07)

- Migration `supabase/migrations/20261207000100_faro_mercado_pago.sql`:
  colunas anuláveis mp_preapproval_id (unique), mp_payer_email e
  mp_status em faro_subscriptions; check de status estendido com
  'pending' e 'authorized'; índice em mp_preapproval_id;
  faro_trial_days_for recriada igual à versão atual, mais retorno 0
  quando existe mp_preapproval_id; tabela faro_mp_webhook_events
  (event_id = x-request-id, topic, preapproval_id, payload jsonb,
  processed_at, created_at) com RLS e revoke de anon/authenticated.
  Nada apaga ou altera coluna existente; policies de
  faro_subscriptions e grants não mexidos.
- Teste `tests/sql/mercado-pago.test.sql` (mesmo padrão dos outros):
  colunas existem; unicidade de mp_preapproval_id; check aceita
  pending/authorized e rejeita valor inválido; faro_trial_days_for
  retorna 0 com mp_preapproval_id; faro_mp_webhook_events existe,
  com RLS e sem acesso de anon/authenticated. `run-local.sh` passa
  a rodar o teste novo.
- Placar `npm run check` após a tarefa: 338 testes, 229 pass,
  10 fail, 99 skipped — igual à base após o PR #41. (Uma rodada
  no meio marcou 228/11; repetição confirmou 229/10 — a mesma
  flutuação do app-template-compiler já registrada.)
- Suíte SQL NÃO rodada: o PC não tem PostgreSQL, Docker, WSL com
  distribuição nem Supabase CLI, e o run-local.sh é Linux
  (caminhos /usr/lib/postgresql, su postgres). Nada foi inventado:
  a migration e o teste SQL seguem sem execução local. A validação
  no banco real é o passo 9 da fila.

## Tarefa 2 — funções do servidor (2026-12-07)

- Nova `supabase/functions/mercadopago-webhook-faro/index.ts`
  (valida x-signature HMAC-SHA256, idempotência em
  `faro_mp_webhook_events` pelo x-request-id, relê o preapproval
  na API e mapeia para `faro_subscriptions`); `criar-checkout-faro`
  e `excluir-conta-faro` reescritas para o Mercado Pago; regras
  puras novas em `supabase/functions/_shared/faro-billing.js`
  (mapa de estados, fim do período pago, verificação da assinatura).
  Funções do Stripe intocadas.
- Testes: `tests/mercado-pago-funcoes.test.mjs` (16 testes novos:
  unidade das regras puras + contrato estático do webhook, do
  checkout e da exclusão). `tests/backend-edge-contract.test.mjs`
  e `tests/seguranca-edge-segredos-deps.test.mjs` atualizados do
  contrato Stripe do checkout para o contrato Mercado Pago.
- Placar `npm run check` após a tarefa: 354 testes, 245 pass,
  10 fail, 99 skipped (rodada 2 de confirmação; a rodada 1 marcou
  354/244/11/99 — a 11ª falha foi o app-template-compiler:92, a
  mesma flutuação já registrada após o PR #41). Referência antes
  da tarefa: 338/229/10/99 — 16 testes novos, todos passando,
  sem regressão. As 10 falhas são as da base (graphify-gate 1,
  graphify-global 3, seguranca-edge-segredos-deps 7.4,
  seguranca-sw-estado 3.2, seguranca-xss-csp 4).
- As funções TypeScript não são executadas pela suíte (Deno não
  roda offline aqui); a sintaxe foi conferida com esbuild no PC
  antes do commit.
- Segue não provado: chamada real à API, webhook real, formato
  exato da x-signature, regra do período pago e `start_date` do
  trial — tudo marcado NÃO PROVADO no código e no ledger
  (`docs/evidence/faro-2-0/ledger-tarefas.md`).

## Tarefa 3 — app (2026-12-07)

- `src/data/backend.js`: `safeStripeUrl` vira `safeCheckoutUrl` e a
  allowlist de checkout passa a aceitar os hosts do Mercado Pago
  (`www.mercadopago.com.br`, `mercadopago.com.br`,
  `www.mercadopago.com`, `mercadopago.com`), além do
  `checkout.stripe.com` legado — lista fechada, só https, sem
  credencial/porta, host exato. `fetchSubscription` passa a ler
  `mp_preapproval_id`/`mp_status`, aceita os estados
  `pending`/`authorized` do webhook e devolve `mpStatus`;
  `hasCustomer` vale com preapproval.
- `src/data/access.js`: `authorized` dá direito; `pending` bloqueia
  com o texto "ainda não confirmou o pagamento" (volta ao checkout,
  sem oferecer outro teste). A tela de bloqueado do PR #41 e o trial
  de 2 dias seguem valendo: `trialing` e `canceled`/`past_due`/
  `unpaid` não mudaram.
- `src/ui/vals-secondary.js`: `pending` mostra "Assinatura aguardando
  confirmação" com o botão "Continuar assinatura" (o servidor
  reutiliza o init_point); `authorized` aparece como ativa.
  `src/ui/landing.js`: o retorno do pagamento (`?faro_cobranca=
  retorno`) aceita `authorized` como acesso, além de `active` e
  `trialing`. O retorno em si já existia (`verify()` relê a
  assinatura); nada de novo foi inventado para ele.
- Cobrança continua desligada (`FARO_BILLING_ENABLED` off; o app
  não cobra ninguém). O botão "Gerenciar assinatura" ainda chama o
  portal do Stripe (`abrir-portal-faro`): o equivalente do Mercado
  Pago não foi definido nesta tarefa — pendência registrada no
  ledger. O aviso "teste acabando" depende de `trialing` + `trial_end`,
  que o webhook do Mercado Pago não escreve (o trial do Mercado Pago
  é o adiamento da primeira cobrança por `start_date`); também
  registrado no ledger.
- Redesign do Cláudio: NÃO localizado. Busca em 07/12/2026: nenhum
  arquivo `*redesign*` no repo, nenhuma menção a "redesign" ou
  "Cláudio" em nenhum `.md` ou commit de nenhuma branch
  (`git log --all --grep=redesign -i` e `--grep=claudio -i` vazios),
  e a branch do app `origin/claude/faro-2-0-beta-pago` está parada
  em f8b7998 (igual à base). O app desta tarefa é o da branch atual,
  sem telas novas inventadas.
- Testes: 3 novos (fetchSubscription com linha do Mercado Pago;
  cartão "aguardando confirmação" + authorized como ativa; direito e
  texto da tela bloqueada para pending) e cobertura estendida da
  allowlist (init_point aceito; imitações de host do Mercado Pago
  recusadas). `tests/backend-auth.test.mjs`,
  `tests/seguranca-edge-segredos-deps.test.mjs` (6.6) e
  `tests/app-conta-access.test.mjs` atualizados do nome antigo
  `safeStripeUrl` para `safeCheckoutUrl`.
- Placar `npm run check` após a tarefa: rodada 1: 357 testes, 248
  pass, 10 fail, 99 skipped; rodada 2: 357 testes, 247 pass, 11 fail,
  99 skipped — a 11ª falha foi o app-template-compiler:92, a mesma
  flutuação já registrada. Referência antes da tarefa: 354/245/10/99
  — 3 testes novos, todos passando, sem regressão. As 10 falhas são
  as da base (graphify-gate 1, graphify-global 3,
  seguranca-edge-segredos-deps 7.4, seguranca-sw-estado 3.2,
  seguranca-xss-csp 4).

## Correção dos achados da revisão (passo 8b, 08/12/2026)

Relatório: `docs/evidence/faro-2-0/revisao-branch-2026-12-07.md`.
Detalhe no ledger (`docs/evidence/faro-2-0/ledger-tarefas.md`,
seção "Correção dos achados da revisão").

- F1: webhook passa a ler o corpo moderno `{type, data:{id}}` e o
  tópico `subscription_preapproval` (antes só query e só
  `'preapproval'`); extração pura em
  `supabase/functions/_shared/faro-mp-webhook.js`, com testes de
  runtime (N8).
- F2: `subscription_authorized_payment` resolve a cobrança por GET
  `/authorized_payments/{id}` e estende `current_period_end` só com
  pagamento aprovado; o comentário da "sincronização ativa"
  inexistente foi removido.
- F3: webhook registra o trial em `faro_trials_used` via RPC nova
  `faro_record_mp_trial_used` (migration
  `20261208000100_faro_mp_trial_registro.sql`).
- N1: função nova `cancelar-assinatura-faro` (cancelamento via API);
  app oferece "Cancelar assinatura" para quem só tem Mercado Pago.
- N2: webhook escreve `'trialing'` + `trial_end` quando a primeira
  cobrança está adiada; o aviso de fim de teste passa a disparar.
- N6/N7: sem x-request-id não se sintetiza valor para o manifesto;
  formato legado `{id}{ts}` removido por não ser documentado.
- N10: spec e ADR 0011 corrigidos ("data.id na consulta" → corpo
  moderno) e a tensão "primeira cobrança ~1h" x `start_date`
  registrada como fato x dedução.
- Testes: 13 novos, todos passando (11 em
  `tests/mercado-pago-funcoes.test.mjs`, 2 em
  `tests/app-conta-access.test.mjs`); a suíte SQL ganhou asserções
  da RPC (não rodada localmente — passo 9).
- Placar `npm run check` após a correção: 370 testes, 261 pass,
  10 fail, 99 skipped. Referência antes: 357/248/10/99 — 13 testes
  novos, todos passando, sem regressão. As 10 falhas são as da base
  (graphify-gate 1, graphify-global 3, seguranca-edge-segredos-deps
  7.4, seguranca-sw-estado 3.2, seguranca-xss-csp 4).
- Nota: a sintaxe TypeScript das funções alteradas/criadas foi
  conferida com `node --check` no PC (Node v24.22.3, type-stripping);
  o Deno não roda offline aqui, então as funções seguem sem execução
  local — o teste real de R$ 1,00 prova o comportamento.

## Tarefa 4 — textos legais (08/12/2026, b8a0ca0)

- `docs/legal/termos-de-uso.md`, `politica-de-privacidade.md`,
  `suporte-e-contato.md`, `aviso-fim-do-teste.md` e `LEIA-ME.md`
  atualizados para o Mercado Pago (ADR 0011); cupons removidos dos
  textos (fora da entrega). Comentário em `src/data/backend.js`
  corrigido ("cancela a assinatura no Stripe" → "cancela o
  preapproval no Mercado Pago").
- Respostas do dono (08/12) incorporadas; conflito de reembolso
  (7 dias em 22/10 x "sem devolução se pago" em 08/12) mantido nos
  textos com a regra dos 7 dias + marca [CONFIRMAR COM O DONO].
  Decisões delegadas (tolerância de 3 dias, dados, avisos, links,
  suporte) marcadas [CONFIRMAR COM O ADVOGADO] ou [CONFIRMAR COM O
  DONO]. Textos seguem RASCUNHO: advogado precisa revisar antes da
  primeira cobrança.
- Placar `npm run check` após a tarefa: 370 testes, 261 pass,
  10 fail, 99 skipped — igual à referência após o passo 8b, sem
  regressão.

## Simplificação dos textos + inadimplente (08/12/2026)

- Decisão do dono: MANTER a regra dos 7 dias de reembolso e NÃO
  sofisticar — só o básico para publicar. DPO removido dos textos;
  suporte só pelo WhatsApp (71) 93300-8720; sem região/backups/prazos
  de guarda na Política de Privacidade; sem prazo fixo de tolerância
  (só que o Mercado Pago retenta sozinho e o acesso continua enquanto
  a assinatura estiver ativa).
- Arquivos: `docs/legal/termos-de-uso.md`,
  `politica-de-privacidade.md`, `suporte-e-contato.md`,
  `aviso-fim-do-teste.md` e `LEIA-ME.md` simplificados. Textos seguem
  RASCUNHO: advogado precisa revisar antes da primeira cobrança.
- Inadimplente: `src/ui/vals-secondary.js` (`past_due`/`unpaid`) com
  `isMp ? 'checkout' : 'portal'`; `supabase/functions/criar-checkout-faro/index.ts`
  cancela o preapproval antigo (PUT, `cancelled`) antes de criar
  outro quando o status é `past_due`/`unpaid`; autorizado em dia
  continua 409. Testes novos em `tests/app-conta-access.test.mjs` e
  `tests/mercado-pago-funcoes.test.mjs`.
- Placar `npm run check` após a simplificação: 372 testes, 263 pass,
  10 fail, 99 skipped. Referência antes: 370/261/10/99 — 2 testes
  novos, todos passando, sem regressão. As 10 falhas são as da base
  (graphify-gate 1, graphify-global 3, seguranca-edge-segredos-deps
  7.4, seguranca-sw-estado 3.2, seguranca-xss-csp 4).

## Adendo — Pix recorrente, Opção A (08/12/2026)

- 6 testes novos (378 no total): `mapMpPaymentMethod` (unidade) e
  contrato do webhook/checkout em `tests/mercado-pago-funcoes.test.mjs`
  (3); escolha do método no checkout e leitura do `paymentMethod` em
  `tests/backend-auth.test.mjs` (2); escolha Pix/cartão na tela e
  exibição do método em `tests/app-conta-access.test.mjs` (1). Asserção
  da coluna `mp_payment_method` em `tests/sql/mercado-pago.test.sql`
  (não executada localmente — validação no banco real, passo 9).
- Placar após o Pix: **378 testes, 269 pass, 10 fail, 99 skipped**.
  Os 10 fail são exatamente os da base (graphify-gate,
  graphify-global ×3, seguranca-edge-segredos-deps 7.4,
  seguranca-sw-estado 3.2, seguranca-xss-csp 2.1/2.2/2.3/2.6).
  Sem regressão. Billing continua off.
- `src/ui/view.gen.js` regenerado a partir do template (botões Pix e
  cartão); `src/ui/pseudo.gen.css` restaurado (só ruído de CRLF).
