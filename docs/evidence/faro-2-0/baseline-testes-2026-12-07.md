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
