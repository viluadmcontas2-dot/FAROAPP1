# Revisão completa da branch `claude/faro-mercado-pago` — 2026-12-07/08

- Revisor independente (não escreveu as tarefas 1–3). Só leitura e teste local; nenhum código alterado.
- Escopo: diff `f8b7998..59cb0e5` (reconstrução de docs, PR #41, tarefas 1–3, ledger, linha de base).
- HEAD revisado: `59cb0e5` ("Ledger: registra a Tarefa 3 (app) concluida em d345834").
- Data da revisão: 2026-12-08 ~00:40 -03. PC VVMACHINE, repo `C:\Users\hugov\FAROAPP1`.
- Fontes externas conferidas: documentação do Mercado Pago sobre webhooks
  (tópicos `subscription_preapproval` / `subscription_authorized_payment`,
  corpo moderno `{type, data: {id}}` x IPN legado `?id=&topic=`, manifesto
  `id:{data.id};request-id:{x-request-id};ts:{ts};` com `data.id` da query
  **ou** do corpo) e guia independente sobre assinaturas MP (2026).

## Veredito

- **Nenhum BLOQUEADOR para o passo 10 (publicar com a cobrança desligada).**
  Com a cobrança desligada não existe assinatura, o webhook falha fechado
  sem segredos (503) e nada nesta branch liga cobrança, faz merge ou publica.
- **1 achado CORRIGIR ANTES DO TESTE REAL (F1): o webhook ignora as
  notificações reais do Mercado Pago.** Do jeito que está, o teste de
  R$ 1,00 não consegue provar a ativação via webhook: a assinatura ficaria
  presa em `pending`/`inactive` no banco.
- **3 notas que bloqueiam a ABERTURA (não o teste): F2, F3, N1.** A renovação
  mensal não estende o período pago; o trial do Mercado Pago nunca é
  registrado como usado; "Gerenciar assinatura" devolve 404 para quem só
  tem Mercado Pago. Corrigir antes de ligar a cobrança.
- **Testes: 357 testes, 248 pass, 10 fail, 99 skipped** — igual à referência
  após a tarefa 3. As 10 falhas são as da base; nenhuma falha nova.

## Classes

- **BLOQUEADOR** — impede publicar com a cobrança desligada (passo 10).
- **CORRIGIR ANTES DO TESTE REAL** — impede o teste de R$ 1,00 (passo 11).
- **NOTA** — não impede o passo 10 nem o teste; algumas bloqueiam a abertura.

## CORRIGIR ANTES DO TESTE REAL

### F1 — O webhook ignora as notificações reais do Mercado Pago (tópico e corpo)

Arquivo: `supabase/functions/mercadopago-webhook-faro/index.ts:38-41,56-58`.

O que o código faz:

- Lê tópico e id **só da query**: `query.get('topic') || query.get('type')`
  e `query.get('id') || query.get('data.id')`. O corpo JSON nunca é lido.
- Só processa quando o tópico está vazio ou é exatamente `'preapproval'`
  (`if (topic && topic !== 'preapproval')` → registra `'ignored'` e devolve
  200 sem aplicar nada).
- Sem id na query, devolve 200 `'ignored'` antes de qualquer verificação.

O que o Mercado Pago realmente envia (conferido na documentação e em
duas fontes independentes em 08/12/2026):

- O tópico do ciclo de vida da assinatura é **`subscription_preapproval`**
  (não `preapproval`). O código o trata como `'ignored'` e nunca aplica.
- O webhook configurado no painel envia o **corpo moderno**
  `{type, data: {id}}` por POST, **sem query string** → `notificationId`
  fica vazio → 200 `'ignored'`. Ou seja, nas duas formas (corpo moderno
  e IPN legado `?id=&topic=`), nenhuma notificação real de assinatura é
  processada.
- O `data.id` do manifesto da assinatura vem de
  `req.query["data.id"] || req.body?.data?.id` (query **ou** corpo).
  O código só olha a query.
- Evidência dentro do próprio repo: `tests/sql/mercado-pago.test.sql:40`
  usa o tópico `'subscription_preapproval'` na tabela de eventos — quem
  escreveu o teste sabia o nome do tópico, mas o webhook verifica
  `'preapproval'`.

Consequência no teste de R$ 1,00: o dono autoriza no Mercado Pago, o
webhook devolve 200 `'ignored'`, a linha em `faro_subscriptions` fica
`pending` (ou `inactive`), e a landing (`src/ui/landing.js`, `verify()`)
passa 20 s relendo o banco sem encontrar acesso → tela de "aguardando
confirmação" sem saída. A ativação via webhook — o ponto central do
teste — não acontece.

Correção sugerida (não aplicada nesta revisão):

- Ler o corpo JSON com tolerância a falha, só para extrair `type` e
  `data.id`; tópico = `query.topic || query.type || body.type`; id =
  `query['data.id'] || query.id || body.data?.id`.
- Aceitar `subscription_preapproval` como o tópico que muda assinatura;
  `subscription_authorized_payment` precisa de tratamento próprio (ver
  F2); demais tópicos só registram.
- Manter a verificação da assinatura **antes** de qualquer escrita — o
  corpo só pode ser *lido* para montar o manifesto; nada pode ser
  *aplicado* antes de verificar.
- Dedup por `x-request-id` quando existir; sem ele, por
  `data.id + tópico` (é a chave que a documentação recomenda).
- Atualizar os testes estáticos que hoje **travam o bug**:
  `tests/mercado-pago-funcoes.test.mjs` afirma `topic !== 'preapproval'`
  e proíbe `req.json()`/`JSON.parse(rawBody)` — a proibição de ler o
  corpo antes de verificar está certa como "não agir", mas errada como
  "não ler": sem ler o corpo não há `data.id` para verificar.
- Corrigir a mesma premissa nos docs reconstruídos: "data.id na
  consulta" (`specs/active/faro-2-0/mercado-pago.md` e ADR 0011).
- O teste de R$ 1,00 precisa confirmar qual forma chega de verdade
  (corpo moderno x IPN) e qual formato de manifesto (`documentado` x
  `legado`) — ver N7.

Não bloqueia o passo 10: com a cobrança desligada não há assinaturas e
o webhook é inerte (503 sem segredos, falha fechada).

## NOTA — bloqueiam a abertura (ligar a cobrança), não o teste

### F2 — A renovação mensal não estende o período pago; não existe "sincronização ativa"

Arquivo: `supabase/functions/mercadopago-webhook-faro/index.ts:76-79`.

- O código ignora `subscription_authorized_payment` por desenho (só
  registra `'ignored'`). Mas esse é o **único** evento por ciclo de
  cobrança. `current_period_end` só avança no ramo `'active'`, que só
  roda em evento `subscription_preapproval` (criação/autorização/pausa/
  cancelamento — não renovação).
- Depois dos primeiros 30 dias, `periodValid` falha → `hasEntitlement`
  falso → um assinante pagante perde o acesso enquanto o Mercado Pago
  continua cobrando.
- O comentário do código diz que "a sincronização ativa cobre o resto".
  Conferido por busca no repo: **não existe nenhuma função de
  sincronização ativa** — só o comentário (e `src/data/sync.js`, que é
  sync offline de dados, não de assinatura). A rede de segurança em que
  o desenho confia (risco R4) não está implementada.
- Correção sugerida: tratar `subscription_authorized_payment` relendo o
  preapproval e estendendo `current_period_end` (e registrando o
  resultado da cobrança); ou implementar a sincronização ativa
  prometida. Antes de ligar a cobrança, não antes do teste de R$ 1,00
  (o teste não alcança 30 dias).

### F3 — O webhook do Mercado Pago nunca registra o trial usado

- No caminho Stripe, `faro_apply_subscription_event` grava
  `faro_trials_used` quando vê `'trialing'` (o "livro de trial já
  usado"). O webhook do Mercado Pago não insere em `faro_trials_used`
  em nenhum ramo, e o fluxo MP nem tem estado `'trialing'`
  (preapproval autorizado vira `'active'` direto).
- Dentro de uma mesma conta, o segundo trial é bloqueado pelo
  `mp_preapproval_id` presente na linha. Mas **apagar a conta e criar
  outra com o mesmo e-mail libera um novo trial de 2 dias**, porque
  `faro_trial_days_for` consulta `faro_trials_used` por hash de e-mail
  e nada foi registrado — viola o ADR 0010 ("teste vale uma vez por
  pessoa").
- Correção sugerida: registrar o trial usado quando o webhook aplicar
  um preapproval autorizado criado com trial (ou no checkout, quando
  `trialDays > 0`). Antes de ligar a cobrança.

### N1 — "Gerenciar assinatura" devolve 404 para quem só tem Mercado Pago

- `src/ui/vals-secondary.js`: o cartão `active`/`authorized` oferece
  "Gerenciar assinatura" (ação `portal`).
- `supabase/functions/abrir-portal-faro/index.ts` exige
  `stripe_customer_id`; sem ele devolve 404 "Nenhuma assinatura
  encontrada para esta conta." — mesmo com assinatura ativa no Mercado
  Pago.
- Correção sugerida: equivalente do Mercado Pago (cancelar/gerenciar)
  ou esconder a ação para assinantes só-MP. Antes de ligar a cobrança.
  Já registrado no ledger; confirmado aqui.

## NOTA — demais

### N2 — Aviso "teste acabando" nunca dispara para o Mercado Pago

- `src/data/access.js` (`decideAccess`) só calcula o aviso quando
  `status === 'trialing'`. O webhook MP nunca escreve `'trialing'` nem
  `trial_end` (o trial é o adiamento da primeira cobrança por
  `start_date`, não provado que o Mercado Pago respeita). O assinante
  MP vê "Assinatura ativa" desde o dia 1, sem aviso de fim de teste.
  Já registrado no ledger; confirmado aqui. Antes da abertura.

### N3 — `faro_save_checkout` não grava `mp_preapproval_id` nem `status`

Arquivo: `supabase/migrations/20261021000200_faro_acesso_e_trial.sql:248`
(função pré-existente, não alterada pela tarefa 2).

- O checkout salva o id do preapproval só na coluna genérica
  `checkout_session_id`. Consequências:
  - O caminho de reuso por `hasMpLivePreapproval` (checkout) nunca
    dispara antes do webhook — a proteção contra duplicata antes da
    autorização depende só da janela de 30–60 min de
    `faro_reserve_checkout` (`'reuse'`).
  - A linha fica `'inactive'` até o webhook disparar: quem começou o
    checkout e voltou ao app vê "Comece o teste grátis" em vez de
    "aguardando confirmação". A tela `pending` só aparece depois de um
    evento `'pending'` do webhook, que pode nem chegar antes da
    autorização.
- Sugestão: gravar `mp_preapproval_id`/`mp_status='pending'`/status na
  criação do checkout (ou documentar que a tela `pending` é rara).
  Observar a linha de status real durante o teste de R$ 1,00.

### N4 — Checkout: releitura com 404 devolve 502 e trava o usuário

Arquivo: `supabase/functions/criar-checkout-faro/index.ts:51-53`.

- Se o preapproval pendente gravado não existe mais no Mercado Pago
  (404 na releitura), o checkout devolve 502 em **toda** tentativa; a
  linha obsoleta nunca é limpa. Sugestão: em 404, tratar como
  preapproval morto e criar um novo (o `faro_save_checkout` seguinte
  sobrescreve). Caso raro; não impede o teste.

### N5 — Exclusão: cancelar preapproval já cancelado pode travar a exclusão

Arquivo: `supabase/functions/excluir-conta-faro/index.ts` (bloco MP).

- Qualquer PUT sem `ok` ou com estado não confirmado é falha → conta
  mantida. Se o Mercado Pago devolver 400 para um preapproval já
  cancelado, o usuário nunca consegue excluir a conta. Não provado;
  verificar no teste real (cancelar um preapproval já cancelado via
  API) antes de confiar no caminho.

### N6 — Ledger impreciso: "exige x-request-id"

- O ledger (tarefa 2) diz que o webhook "exige x-request-id". O código
  não exige: sem o cabeçalho, sintetiza
  `mp-${topic}-${notificationId}` — e aí o manifesto é montado com o
  valor sintetizado, então a verificação falha (400) e o Mercado Pago
  reenvia em loop. Pela documentação o cabeçalho sempre vem, então é
  imprecisão de doc + fragilidade, não bug ativo. O código também não
  implementa a regra da documentação de **omitir do manifesto os
  segmentos ausentes**.

### N7 — Formato "legado" da assinatura (`{id}{ts}`) não é documentado

Arquivo: `supabase/functions/_shared/faro-billing.js`
(`verifyMpSignature`).

- Além do manifesto documentado, o código aceita `{notificationId}{ts}`.
  Os dois exigem o segredo, então não há enfraquecimento de segurança;
  mas o formato legado não foi encontrado na documentação — se o
  Mercado Pago nunca o envia, é código morto. O teste real precisa
  confirmar qual formato chega de verdade.

### N8 — Testes estáticos travam o comportamento errado do webhook

- `tests/mercado-pago-funcoes.test.mjs` é quase todo regex sobre o
  código-fonte. Isso trava o contrato, mas **não pega bug de
  comportamento** como o F1 — e duas asserções travam o bug (ver F1).
- Os testes de unidade das regras puras (`mapMpPreapprovalStatus`,
  `verifyMpSignature`, `mpPeriodEndFrom`, `parseMpSignature`) são
  reais e bons — exercem o comportamento de verdade, incluindo
  segredo errado, `ts` adulterado e `v1` errado.
- Sugestão: depois do F1, acrescentar um teste de runtime do webhook
  com `fetch` mockado, alimentando uma notificação no formato real
  (corpo moderno e query legada) e afirmando a atualização da linha.

### N9 — Lacunas conhecidas confirmadas (nenhuma bloqueia o passo 10)

- **SQL não executado localmente**: confirmado — o PC não tem
  PostgreSQL/Docker/WSL/Supabase CLI e o `run-local.sh` é Linux. A
  migration foi verificada só por leitura: o nome
  `faro_subscriptions_status_check` confere com o nome gerado
  automaticamente pelo `check` inline da migration de fundação
  (`20260814173000`, linha 32); a nova lista de status é superconjunto
  da antiga (nenhuma linha existente viola); `unique` em coluna
  anulável aceita vários NULLs (não falha nas linhas existentes);
  `faro_trial_days_for` é cópia fiel + o teste MP; a tabela
  `faro_mp_webhook_events` tem RLS + revoke de anon/authenticated.
  Ressalva: `add column if not exists ... unique` pula a criação do
  unique se a coluna já existir sem ele (execução parcial anterior) —
  improvável, mas a validação no banco real (passo 9) precisa conferir
  o unique. O teste `tests/sql/mercado-pago.test.sql` está bem
  estruturado (colunas, unicidade, check, trial, RLS) e entrou no
  `run-local.sh`.
- **R1–R8**: só o R4 é conhecido; o texto dos demais segue perdido e
  não foi inventado — confirmado no spec, no ADR 0011 e no ledger.
- **Redesign do Cláudio**: não localizado — confirmado por busca no
  repo (nenhum arquivo `*redesign*`, nenhuma menção a "redesign"/
  "Cláudio" em `.md` ou commit de nenhuma branch;
  `origin/claude/faro-2-0-beta-pago` parada em `f8b7998`). O app desta
  branch é o atual, sem telas novas. **Atenção**: se o redesign existir
  fora do repo, a tarefa 3 pode ter sido feita sobre a base errada —
  o dono precisa dizer onde ele está antes da abertura.

### N10 — Spec/ADR: "data.id na consulta" e "primeira cobrança ~1h"

- Os docs reconstruídos afirmam "data.id na consulta" — a mesma
  premissa errada do F1; corrigir junto com ele.
- "A primeira cobrança sai cerca de 1 h depois da autorização" (fato
  da documentação) convive com a dedução do `start_date` (primeira
  cobrança no fim do trial). As duas estão marcadas como não provadas;
  o teste de R$ 1,00 decide. Se o `start_date` não for respeitado, o
  usuário paga na hora e não recebe os 2 dias grátis anunciados.

## O que foi verificado e está certo

1. **Conformidade com o plano** — tudo aditivo (migration só acrescenta;
   nenhuma coluna existente alterada; `faro_trial_days_for` recriada
   igual + teste MP). Cobrança desligada: `billingEnabled: false` por
   padrão (`src/data/config.js:5`, só vira `true` com config explícita),
   `FARO_BILLING_ENABLED` é exigido pelo checkout (503 se não for
   `'true'`), nada no código liga a chave. **Nenhum segredo** no código
   ou nos docs (varredura: segredos só via `Deno.env.get`; o único
   achado é um doc antigo de evidência do Stripe que cita um id de
   conta de teste, sem valor de chave). Nenhum merge, nenhuma publicação,
   nada empurrado para `claude/faro-2-0-beta-pago` ou `main`.
   **Funções Stripe intocadas**: `stripe-webhook-faro` e
   `abrir-portal-faro` não estão no diff; `excluir-conta-faro` mantém o
   caminho de cancelamento do Stripe e soma o do Mercado Pago.
2. **Migration** — colunas, check estendido, índice, função de trial e
   tabela de idempotência conferidos por leitura (ver N9). Risco real de
   falha no banco real: baixo; validar no passo 9.
3. **Funções** — assinatura verificada antes de tocar o banco; corpo
   lido com limite real de 1 MB e nunca interpretado antes da
   verificação; idempotência por `x-request-id` com pré-leitura +
   tratamento de `23505`, e a releitura do preapproval torna a
   reaplicação convergente (repetição a cada 15 min coberta);
   mapeamento de estados correto (`canceled`/`cancelled` unificados,
   desconhecido não muda o acesso); regra do período pago e
   `mpPeriodEndFrom` marcadas como dedução não provada onde é o caso;
   `payer_email` sempre do JWT, nunca do corpo (o checkout não lê
   `req.json()`/`body`/`searchParams`); exclusão cancela o preapproval
   antes de apagar (ordem verificada: MP-cancel < `deleteUser`;
   Stripe intacto antes).
4. **App** — allowlist fechada: só https, sem usuário/senha/porta, host
   exato da lista (`checkout.stripe.com`, `www.mercadopago.com.br`,
   `mercadopago.com.br`, `www.mercadopago.com`, `mercadopago.com`);
   testes cobrem hosts falsos (`*.evil.com`, com porta, com credencial).
   `pending` bloqueia com "continuar" e reusa o `init_point`;
   `authorized` dá acesso; trial de 2 dias e tela de bloqueado do
   PR #41 intactos (testes cobrem `pending`, `authorized`, `paused` e
   os textos da tela).
5. **Testes** — `npm run check` rodado nesta revisão no PC:
   **357 testes, 248 pass, 10 fail, 99 skipped**, exit 1. As 10 falhas
   são exatamente as da base (graphify-gate 1, graphify-global 3,
   seguranca-edge-segredos-deps 7.4, seguranca-sw-estado 3.2,
   seguranca-xss-csp 4). Nenhuma falha nova; `app-template-compiler:92`
   **não** falhou nesta rodada. Os testes novos cobrem o que dizem
   cobrir, com a ressalva do N8 (contrato estático do webhook).
6. **Segurança** — nenhuma exposição de dado encontrada: webhook
   falha fechado, sem CORS curinga, sem detalhe interno de erro, sem
   log com dado pessoal (só strings fixas + `requestId`/tópico); o
   `payload` registrado é s�� `{topic, notification_id, result}`; a
   tela de bloqueado e o cartão `pending` usam só strings fixas; o
   `init_point` passa pelo `safeCheckoutUrl`.

## Próximos passos recomendados

1. Corrigir F1 (webhook: tópico `subscription_preapproval` + corpo
   moderno) e atualizar os testes estáticos que travam o bug — antes
   do teste de R$ 1,00. Sem isso o teste não prova ativação.
2. No teste de R$ 1,00, observar: qual formato de notificação chega,
   qual manifesto é aceito, se o `start_date` adia a primeira cobrança,
   se o `next_payment_date` vem no GET /preapproval, e o cancelamento
   de um preapproval já cancelado (N5).
3. Antes de ligar a cobrança: F2 (renovação), F3 (trial usado), N1
   (gerenciar assinatura MP) e N2 (aviso de fim de teste).
4. Passo 9 (validar a migration no banco real) continua pendente e
   precisa de rota Supabase provada.
5. Tarefa 4 (textos legais) continua pendente das 12 respostas do dono.
6. Passo 10 (publicar com a cobrança desligada) pode seguir — nenhum
   achado desta revisão o impede.
