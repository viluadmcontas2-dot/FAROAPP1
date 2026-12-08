# Ledger das tarefas — Faro 2.0, troca Stripe → Mercado Pago (SDD)

Branch: `claude/faro-mercado-pago` (base f8b7998). Repo: viluadmcontas2-dot/FAROAPP1.
Plano: `specs/active/faro-2-0/mercado-pago.md`. Decisão: ADR 0011
(`docs/decisions/0011-mercado-pago-no-lugar-do-stripe.md`).
Regras: nenhuma tarefa liga cobrança (`FARO_BILLING_ENABLED` fica off),
faz merge nem publica; segredo nunca vai no chat nem no repositório
(o dono cola MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET e FARO_APP_URL direto
no Supabase). Placar de referência do `npm run check`: 338 testes,
229 pass, 10 fail, 99 skipped (10 falhas pré-existentes de ambiente;
ver `docs/evidence/faro-2-0/baseline-testes-2026-12-07.md`).

## Fila

| Passo | Item | Estado | Commit | Evidência |
| --- | --- | --- | --- | --- |
| 0 | Conferir a base (f8b7998) | concluído | — | base verificada em 07/12/2026 |
| 1 | Linha de base dos testes | concluído | 9f13894 | `docs/evidence/faro-2-0/baseline-testes-2026-12-07.md` |
| 2 | PR #41 (cherry-pick 51d1b97) | concluído | 9410ca4 | sem regressão (338/229/10/99); o PR #41 em si só fecha com o OK do dono |
| 3 | Ledger do SDD | concluído | (este commit) | este arquivo |
| 4 | Tarefa 1 — banco | concluído | 6fcde5a | migration `20261207000100_faro_mercado_pago.sql` + `tests/sql/mercado-pago.test.sql` (SQL não rodado localmente; validação no banco real é o passo 9) |
| 5 | Tarefa 2 — funções do servidor | concluído | (este commit) | `mercadopago-webhook-faro` criada; `criar-checkout-faro` e `excluir-conta-faro` reescritas para o Mercado Pago; `tests/mercado-pago-funcoes.test.mjs` |
| 6 | Tarefa 3 — app | pendente | — | depende: localizar o redesign do Cláudio ou confirmar que a branch do app já o contém; atualizar a lista de hosts de checkout no app (`src/data/backend.js`) para aceitar o Mercado Pago, senão o `init_point` é recusado no cliente |
| 7 | Tarefa 4 — textos legais | pendente | — | dono responde as 12 perguntas legais e aprova os textos (com advogado) |
| 8 | Revisão completa da branch | pendente | — | — |
| 9 | Validar a migração no banco real | pendente | — | transação revertida + `apply_migration`; precisa de rota Supabase provada |
| 10 | Publicar com a cobrança desligada | pendente | — | — |
| 11 | Teste real de R$ 1,00 + abertura | pendente | — | só com o dono: segredos no Supabase, pagamento real com o e-mail da conta Faro, abertura (PR para `main`, Cloudflare para `main`, ligar as duas chaves) |
| 12 | PR da branch | pendente | — | por sessão local ou pelo dono |

## Tarefa 1 — banco (concluída, 6fcde5a)

- `faro_subscriptions` ganhou `mp_preapproval_id` (unique),
  `mp_payer_email` e `mp_status`; check de status estendido com
  `pending` e `authorized`; índice em `mp_preapproval_id`.
- `faro_trial_days_for` recriada igual à versão atual, mais retorno 0
  quando existe `mp_preapproval_id`.
- Tabela `faro_mp_webhook_events` (`event_id` = x-request-id, topic,
  preapproval_id, payload jsonb, processed_at, created_at) com RLS e
  revoke de anon/authenticated.
- Nada apaga ou altera coluna existente. `npm run check` após a
  tarefa: 338/229/10/99 — igual à referência.

## Tarefa 2 — funções do servidor (concluída, este commit)

- Criada `supabase/functions/mercadopago-webhook-faro/index.ts`:
  valida x-signature (HMAC-SHA256 com MP_WEBHOOK_SECRET, manifesto
  `id:{id};request-id:{x-request-id};ts:{ts};` da documentação, com
  fallback para o formato legado `{id}{ts}` — ambos não provados
  contra um webhook real), exige x-request-id, idempotência em
  `faro_mp_webhook_events` pelo x-request-id, relê o preapproval na
  API do Mercado Pago e mapeia para `faro_subscriptions`
  (pending→pending, authorized→active, paused→paused,
  canceled/cancelled→canceled). Cancelamento mantém o acesso até o
  fim do período pago: com período pago ainda vigente o status Faro
  fica `active` com `cancel_at_period_end = true`; só vira
  `canceled` quando o período termina. Essa regra do período pago é
  dedução — não provada (ver "Não provado" abaixo).
- Reescrita `supabase/functions/criar-checkout-faro/index.ts`:
  cria a assinatura via POST /preapproval (status pending,
  external_reference = id do usuário, payer_email = e-mail da conta
  no JWT — nunca do corpo do cliente, back_url, auto_recurring
  mensal de R$ 22,99 BRL) e devolve o `init_point`. Com trial
  disponível, `auto_recurring.start_date` vai para o fim do trial
  (dedução — não provado que o Mercado Pago respeita o start_date
  para adiar a primeira cobrança). Reuso do `init_point` dentro da
  janela de 30 min via `faro_reserve_checkout`/`faro_save_checkout`;
  duplicata evitada por X-Idempotency-Key estável por usuário+janela.
- Reescrita `supabase/functions/excluir-conta-faro/index.ts`:
  além do que já fazia no Stripe, cancela o preapproval do Mercado
  Pago (PUT /preapproval/{id}, status `cancelled`) quando existe
  `mp_preapproval_id` vivo, antes de apagar o usuário. Se o
  cancelamento falhar, a conta é mantida (nunca apaga e deixa
  cobrando). Nada do Stripe foi apagado.
- Funções do Stripe (`stripe-webhook-faro`, `abrir-portal-faro`)
  intocadas e publicadas.
- Testes: `tests/mercado-pago-funcoes.test.mjs` (contrato estático
  do webhook novo + unidade das regras puras do Mercado Pago em
  `supabase/functions/_shared/faro-billing.js` + contrato do
  checkout e da exclusão). `tests/backend-edge-contract.test.mjs`
  e `tests/seguranca-edge-segredos-deps.test.mjs` atualizados do
  contrato Stripe do checkout para o contrato Mercado Pago.
- `npm run check` após a tarefa: 354 testes, 245 pass, 10 fail,
  99 skipped (rodada 2 de confirmação; a rodada 1 marcou
  354/244/11/99 pela flutuação conhecida do
  app-template-compiler:92, a mesma registrada após o PR #41).
  16 testes novos, todos passando; as 10 falhas são as da base.

## Não provado (vale para as tarefas 1 e 2)

- Chamada real à API do Mercado Pago, primeiro pagamento e webhook
  real (só o teste de R$ 1,00 com o dono prova).
- Formato exato da x-signature que o Mercado Pago envia (manifesto
  com `id`, `request-id` e `ts` é o da documentação; o fallback
  legado também não foi testado).
- Como `summarized` e `canceled` x `cancelled` chegam de verdade.
- A regra do período pago (fim do período no cancelamento e
  `current_period_end` sem `next_payment_date` na resposta do
  preapproval) é dedução.
- Se o Mercado Pago respeita `auto_recurring.start_date` para adiar
  a primeira cobrança até o fim do trial de 2 dias.
- Pix recorrente, validade do `init_point` e quais meios de
  pagamento o checkout oferece.
- Se o Mercado Pago aceita o dono pagar a própria assinatura com a
  mesma conta que recebe.
- Tolerância de 3 dias no período pago: depende da resposta
  jurídica do dono.

## Riscos R1–R8

- Texto original perdido com a branch formatada. Só o R4 é
  conhecido: o webhook pode não existir para assinaturas, por isso
  a sincronização ativa. R1–R3 e R5–R8: texto perdido, não
  reconstruído — não inventar. Ver ADR 0011, seção
  "Riscos conhecidos (R1–R8)".
