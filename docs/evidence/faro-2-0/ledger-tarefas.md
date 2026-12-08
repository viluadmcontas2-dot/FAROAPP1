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
| 3 | Ledger do SDD | concluído | 3082602 | este arquivo |
| 4 | Tarefa 1 — banco | concluído | 6fcde5a | migration `20261207000100_faro_mercado_pago.sql` + `tests/sql/mercado-pago.test.sql` (SQL não rodado localmente; validação no banco real é o passo 9) |
| 5 | Tarefa 2 — funções do servidor | concluído | 3082602 | `mercadopago-webhook-faro` criada; `criar-checkout-faro` e `excluir-conta-faro` reescritas para o Mercado Pago; `tests/mercado-pago-funcoes.test.mjs` |
| 6 | Tarefa 3 — app | concluído | d345834 | redesign do Cláudio NÃO localizado (ver seção); allowlist de checkout aceita o Mercado Pago; app lê mp_status (pending/authorized); `npm run check` 357/248/10/99 |
| 7 | Tarefa 4 — textos legais | concluído | b8a0ca0 | textos atualizados para o Mercado Pago; simplificados em 08/12/2026 por decisão do dono (ver 8c) |
| 8 | Revisão completa da branch | concluído | d4b7d17 | `docs/evidence/faro-2-0/revisao-branch-2026-12-07.md` (0 bloqueadores p/ publicar com cobrança desligada; F1 corrigir antes do teste real; F2/F3/N1 antes da abertura) |
| 8b | Correção dos achados da revisão (F1/F2/F3/N1/N2/N6/N7/N10) | concluído | 9a7a690 | ver seção "Correção dos achados da revisão" abaixo; `npm run check` 370/261/10/99, sem regressão |
| 8c | Simplificação dos textos legais + inadimplente (decisão do dono 08/12) | concluído | — | ver seção abaixo; `npm run check` 372/263/10/99, sem regressão |
| 9 | Validar a migração no banco real | pendente | — | transação revertida + `apply_migration`; precisa de rota Supabase provada |
| 10 | Publicar com a cobrança desligada | concluído | bd141e5 | merge fast-forward f8b7998..bd141e5 em claude/faro-2-0-beta-pago (push confirmado); npm run check 378/269/10/99; cobrança desligada (billingEnabled false) |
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

## Tarefa 2 — funções do servidor (concluída, 3082602)

- Criada `supabase/functions/mercadopago-webhook-faro/index.ts`:
  valida x-signature (HMAC-SHA256 com MP_WEBHOOK_SECRET, manifesto
  `id:{id};request-id:{x-request-id};ts:{ts};` da documentação — ambos
  não provados contra um webhook real), idempotência em
  `faro_mp_webhook_events` pelo x-request-id, relê o preapproval na
  API do Mercado Pago e mapeia para `faro_subscriptions`
  (pending→pending, authorized→active, paused→paused,
  canceled/cancelled→canceled). Correção N6 (08/12/2026): o texto
  anterior dizia que o webhook "exige x-request-id" e que havia
  "fallback para o formato legado `{id}{ts}`" — impreciso nos dois
  pontos. O código sintetizava um request-id quando o cabeçalho
  faltava (e o manifesto com o valor sintetizado falhava, entrando
  em loop de reenvio) e aceitava um formato legado não documentado.
  Ver a seção "Correção dos achados da revisão" abaixo. Cancelamento mantém o acesso até o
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

## Tarefa 3 — app (concluída, d345834)

- Redesign do Cláudio: NÃO localizado (busca em 07/12/2026: nenhum
  arquivo `*redesign*` no repo, nenhuma menção a "redesign"/"Cláudio"
  em `.md` ou commit de nenhuma branch, e
  `origin/claude/faro-2-0-beta-pago` está parada em f8b7998, igual à
  base). O app desta tarefa é o da branch atual, sem telas novas.
- `src/data/backend.js`: `safeStripeUrl` → `safeCheckoutUrl`;
  CHECKOUT_HOSTS aceita os hosts de checkout do Mercado Pago
  (`www.mercadopago.com.br`, `mercadopago.com.br`,
  `www.mercadopago.com`, `mercadopago.com`) + `checkout.stripe.com`
  legado; lista fechada (só https, sem credencial/porta, host exato).
  `criar-checkout-faro` já devolvia `{ url: init_point }`, então o
  `startCheckout` existente abre o init_point sem outra mudança.
  `fetchSubscription` lê `mp_preapproval_id`/`mp_status`, aceita
  `pending`/`authorized` e devolve `mpStatus`; `hasCustomer` vale com
  preapproval. O retorno (`?faro_cobranca=retorno`) já era tratado
  pela landing (`verify()` relê a assinatura); só ganhou `authorized`
  na lista de acesso.
- `src/data/access.js`: `authorized` dá direito; `pending` bloqueia
  com "ainda não confirmou o pagamento" e volta ao checkout sem
  oferecer outro teste. `src/ui/vals-secondary.js`: `pending` mostra
  "Assinatura aguardando confirmação" com "Continuar assinatura";
  `authorized` aparece como ativa. Trial de 2 dias e tela de
  bloqueado do PR #41 intactos.
- Cobrança continua desligada; nada de segredo; nenhum merge, nenhuma
  publicação, nada empurrado para `claude/faro-2-0-beta-pago` ou `main`.
- Testes: 3 novos + cobertura da allowlist; `npm run check` após a
  tarefa: 357 testes, 248 pass, 10 fail, 99 skipped (rodada 2:
  357/247/11/99, 11ª falha = app-template-compiler:92, flutuação
  conhecida). Sem regressão; as 10 falhas são as da base.
- Pendências que esta tarefa deixa (para o passo 8 ou o dono):
  "Gerenciar assinatura" ainda chama o portal do Stripe
  (`abrir-portal-faro`); o equivalente do Mercado Pago
  (cancelar/gerenciar) não foi definido. O aviso "teste acabando"
  depende de `trialing` + `trial_end`, que o webhook do Mercado Pago
  não escreve — o trial do Mercado Pago é o adiamento da primeira
  cobrança por `start_date` (não provado que o Mercado Pago
  respeita o `start_date`).

## Tarefa 4 — textos legais (concluída, b8a0ca0)

- `docs/legal/termos-de-uso.md`, `politica-de-privacidade.md`,
  `suporte-e-contato.md`, `aviso-fim-do-teste.md` e `LEIA-ME.md`
  atualizados para o Mercado Pago (ADR 0011). Todas as referências
  ao Stripe (portal, cliente no Stripe, teste no Stripe) foram
  trocadas pelo equivalente do Mercado Pago: cancelamento na tela
  Conta ("Cancelar assinatura", via `cancelar-assinatura-faro`),
  reembolso manual no painel do Mercado Pago, exclusão cancela o
  preapproval antes de apagar. Cupons (RATAO, PRAGAS, FARODONO)
  removidos dos textos — fora desta entrega por ADR 0011.
- Respostas do dono (08/12/2026) incorporadas: DPO
  assessoriaflip@gmail.com (nome não informado); cancelamento com
  acesso até o fim do mês pago; aviso de mudança de preço de 15
  dias; caminho da exclusão conferido no código (Conta >
  "Excluir minha conta" > "Excluir tudo agora?", 2 passos).
- **Conflito de reembolso (não resolvido):** em 22/10 o dono
  decidiu reembolso em até 7 dias após a cobrança, valor integral;
  em 08/12 ele disse "se for pago, nao tem devolucao". Os textos
  mantêm a regra dos 7 dias (decisão registrada + CDC art. 49)
  marcada [CONFIRMAR COM O DONO] até ele confirmar o contrário.
  Prazo de devolução depois do pedido: sem resposta.
- Decisões da equipe (dono delegou), marcadas [CONFIRMAR COM O
  ADVOGADO]: tolerância de 3 dias com acesso mantido se a cobrança
  falhar; região atual do Supabase (confirmar no painel; preferir
  sa-east-1); hash do teste guardado para prevenção de fraude,
  apagado só por pedido LGPD expresso; backups diários via plano
  pago do Supabase (dono habilita antes da abertura); avisos de fim
  de teste dentro do app 24h antes e no último dia, sem e-mail/push.
- Suporte (proposta da equipe, [CONFIRMAR COM O DONO]): e-mail
  assessoriaflip@gmail.com, WhatsApp (71) 93300-8720, segunda a
  sexta 9h às 18h, resposta em até 2 dias úteis. Publicação dos
  textos no dia da abertura, links na tela Conta e na tela de
  assinatura ([CONFIRMAR COM O DONO]).
- Correção de comentário em `src/data/backend.js`: "cancela a
  assinatura no Stripe" → "cancela o preapproval no Mercado Pago".
- Tudo continua RASCUNHO escrito por IA: um advogado precisa
  revisar antes da primeira cobrança. `npm run check` após a
  tarefa: 370 testes, 261 pass, 10 fail, 99 skipped — igual à
  referência após o passo 8b, sem regressão.
- Achado fora do escopo, RESOLVIDO em 08/12/2026 (ver seção
  "Simplificação dos textos + inadimplente" abaixo): em
  `src/ui/vals-secondary.js`, `past_due`/`unpaid` usavam a ação
  `portal` ("Atualizar pagamento") — para quem só tem Mercado Pago
  isso chamava `abrir-portal-faro`, que exige `stripe_customer_id`.
  Agora quem tem `mpStatus` vai para um novo checkout e o
  `criar-checkout-faro` cancela o preapproval antigo antes de criar
  outro (autorizado em dia continua 409).

## Correção dos achados da revisão (passo 8b, 08/12/2026)

Relatório: `docs/evidence/faro-2-0/revisao-branch-2026-12-07.md`.
Tudo nesta seção foi corrigido antes do teste real de R$ 1,00 (F1) e
antes da abertura (F2/F3/N1/N2). Cobrança continua desligada; nada de
segredo; nenhum merge, nenhuma publicação.

- F1 (webhook ignorava as notificações reais): o webhook só lia
  tópico/id da query e só processava tópico vazio ou `'preapproval'`.
  Corrigido: extração em `supabase/functions/_shared/faro-mp-webhook.js`
  (`extractMpNotification`) — corpo moderno `{type, data:{id}}` por
  POST, IPN legado por query (`?id=&topic=` ou `?data.id=&type=`) e
  corpo legado `{topic, resource}`; tópico do ciclo de vida
  `subscription_preapproval` (o alias `'preapproval'` segue aceito).
  O corpo é interpretado (JSON.parse do texto cru já lido) só para
  extrair tópico/id e montar a verificação — nada é aplicado antes
  de verificar a x-signature. Os testes estáticos que travavam o bug
  foram atualizados e há testes de runtime da extração (N8).
- F2 (renovação não estendia o período pago): o webhook ignorava
  `subscription_authorized_payment` por desenho. Corrigido: o tópico
  resolve a cobrança por GET `/authorized_payments/{id}` (data.id é
  a cobrança, não o preapproval — conferido na documentação e em
  guia independente em 08/12/2026), lê `preapproval_id` e aprova só
  com o pagamento confirmado; cobrança aprovada estende
  `current_period_end` (resultado `'renewed'`) e encerra o trial.
  Cobrança não aprovada só registra (`'payment_not_approved'`): o
  acesso NÃO é cortado na primeira recusa — o Mercado Pago retenta
  sozinho (recycling). O comentário que prometia uma "sincronização
  ativa" inexistente foi removido — não existe função de sincronização
  no repo; a rede de segurança é o próprio webhook por ciclo.
- F3 (trial do Mercado Pago nunca registrado): ao aplicar um
  preapproval autorizado com a primeira cobrança adiada, o webhook
  chama a RPC nova `faro_record_mp_trial_used` (migration
  `20261208000100_faro_mp_trial_registro.sql`), que grava em
  `faro_trials_used` pelo hash do e-mail da conta (mesmo critério do
  fluxo Stripe), idempotente. Sem isso, apagar a conta e criar outra
  com o mesmo e-mail liberava um segundo trial (viola o ADR 0010).
- N1 ("Gerenciar assinatura" 404 para quem só tem Mercado Pago):
  decisão registrada — não existe URL documentada de "gerenciar
  assinatura" do lado do pagador no Mercado Pago (busca em
  08/12/2026: a documentação oficial só prevê gerenciar por API —
  PUT /preapproval/{id}). Por isso o caminho é o cancelamento via
  API, não redirecionamento: função nova
  `cancelar-assinatura-faro` (PUT /preapproval/{id}, status
  `cancelled`, com a mesma regra de período do webhook; idempotente;
  404 do Mercado Pago vira cancelamento local). App: o cartão de
  assinatura ativa/em teste de quem tem `mpStatus` oferece
  "Cancelar assinatura" (com confirmação) em vez de "Gerenciar
  assinatura"; quem tem Stripe segue no portal. Trocar o cartão
  fica para depois (precisa de card_token_id do cliente).
- N2 (aviso "teste acabando" nunca disparava para MP): o webhook
  agora escreve status `'trialing'` com `trial_end` e
  `current_period_end` no fim do trial quando o preapproval
  autorizado tem a primeira cobrança adiada (`start_date` no futuro,
  via `mpTrialEndFrom`) — e o aviso existente (`decideAccess`, que
  já avisa para `trialing` com poucos dias) passa a disparar sem
  outra mudança no app. Na primeira cobrança aprovada o status vira
  `'active'` e o `trial_end` é limpo.
- N6 (ledger impreciso): ver a correção na seção da Tarefa 2 acima.
  No código, sem x-request-id a verificação tenta o manifesto sem o
  segmento request-id (regra da documentação de omitir segmentos
  ausentes) e a idempotência usa data.id + tópico — nunca se
  sintetiza um request-id para o manifesto.
- N7 (formato "legado" `{id}{ts}` não documentado): removido de
  `verifyMpSignature` (`faro-billing.js`) e do teste que o aceitava.
  Só o manifesto documentado vale agora (e o sem request-id, ver
  N6). O teste real precisa confirmar qual formato chega.
- N10 (spec/ADR): corrigida a premissa "data.id na consulta" no
  spec e no ADR 0011 para o formato real (corpo `{type, data:{id}}`
  + tópico `subscription_preapproval`; cobrança por
  `/authorized_payments/{id}`), e registrada a tensão entre
  "primeira cobrança ~1h depois da autorização" (fato documentado)
  e a dedução do `start_date` (não provado que o Mercado Pago o
  respeita): se o start_date não for respeitado, o usuário paga na
  hora — o webhook vira para `active` na primeira cobrança aprovada.
- Testes: 13 novos, todos passando — 11 em
  `tests/mercado-pago-funcoes.test.mjs` (runtime da extração, do
  trial e da cobrança autorizada; contrato estático da renovação,
  do trial, do cancelamento e da config) e 2 em
  `tests/app-conta-access.test.mjs` (cartão de cancelamento MP e
  aviso de fim de teste). A suíte SQL ganhou asserções da RPC
  (`tests/sql/mercado-pago.test.sql`, não rodada localmente — passo 9).
  `npm run check` após a correção: 370 testes, 261 pass, 10 fail,
  99 skipped. Referência antes: 357/248/10/99 — 13 novos, sem
  regressão; as 10 falhas são as da base.
- O que o teste real de R$ 1,00 ainda precisa confirmar: qual forma
  de notificação chega (corpo moderno x IPN), qual manifesto é
  aceito, se o GET /preapproval devolve `start_date` e
  `next_payment_date` (sem eles o trial não é detectado e a F3/N2
  não disparam), se o status da cobrança autorizada vem em
  `payment.status` ou no nível superior, se o `start_date` adia a
  primeira cobrança, e se há linha em `faro_trials_used` após a
  autorização com trial.

## Simplificação dos textos + inadimplente (08/12/2026, decisão do dono)

- **Reembolso: regra dos 7 dias CONFIRMADA pelo dono** ("MantEM a
  regra dos 7 dias"). O conflito (22/10 x "se for pago, nao tem
  devolucao") está resolvido: valem os 7 dias, reembolso integral no
  mesmo meio de pagamento, feito manualmente no painel do Mercado
  Pago. Sem prazo de processamento inventado. Marca de conflito
  removida dos textos.
- **Sem DPO/encarregado:** toda menção removida dos textos, por
  decisão do dono ("nada de dpo"). Pedidos sobre dados vão pelo
  WhatsApp de suporte.
- **Suporte só pelo WhatsApp (71) 93300-8720:** e-mail, horário e
  prazo de resposta removidos dos textos.
- **Sem detalhe de infra nos textos:** região do Supabase, backups
  e prazos de guarda removidos da Política de Privacidade.
- **Sem prazo fixo de tolerância:** os textos dizem só que o Mercado
  Pago retenta a cobrança sozinho e o acesso continua enquanto a
  assinatura estiver ativa.
- Textos seguem RASCUNHO escrito por IA: um advogado precisa revisar
  antes da primeira cobrança (regra do projeto, não sofisticação).
- **Inadimplente:** `src/ui/vals-secondary.js` (`past_due`/`unpaid`)
  agora usa `action: isMp ? 'checkout' : 'portal'` — quem só tem
  Mercado Pago abre um novo checkout; Stripe continua no portal.
  Achado na implementação: o `criar-checkout-faro` devolvia 409
  ("Você já tem uma assinatura ativa") para preapproval autorizado,
  e o de um inadimplente está autorizado (só a cobrança falhou) — o
  botão não faria nada. Por isso o checkout agora, quando o status
  Faro é `past_due`/`unpaid`, cancela o preapproval antigo via PUT
  `/preapproval/{id}` (`cancelled`) ANTES de criar outro; se o
  cancelamento falhar, aborta com 502 (falha fechada); 404 no
  cancelamento significa que já não existe e segue. Autorizado em
  dia continua 409. O reuso de checkout salvo (`faro_reserve_checkout`)
  não atrapalha: a sessão salva expira em ~1h e o inadimplente é de
  dias depois; no caminho 'create' a reserva limpa a sessão antiga.
- Testes novos: `tests/app-conta-access.test.mjs` (inadimplente MP
  vai para checkout, Stripe para o portal) e
  `tests/mercado-pago-funcoes.test.mjs` (checkout cancela o antigo
  antes de criar o novo; 409 só fora do atraso).
- Placar `npm run check` após a simplificação: 372 testes, 263
  pass, 10 fail, 99 skipped. Referência antes: 370/261/10/99 — 2
  testes novos, todos passando, sem regressão. As 10 falhas são as
  da base (graphify-gate 1, graphify-global 3,
  seguranca-edge-segredos-deps 7.4, seguranca-sw-estado 3.2,
  seguranca-xss-csp 4).

## Pix recorrente — Opção A (08/12/2026, decisão do dono)

- Decisão do dono (08/12/2026): pagamento em Pix recorrente e cartão
  de crédito. O Pix estava fora do escopo do ADR 0011 e entrou no
  escopo — ver o Adendo ao ADR 0011 e
  `docs/evidence/faro-2-0/pix-recorrente-desenho.md`.
- Mecanismo: Pix Automático (autorização única no app do banco do
  pagador; débitos mensais automáticos). Não existe endpoint próprio
  nem campo de método no POST /preapproval — o pagador escolhe Pix
  na página do init_point; o webhook grava o `payment_method_id`
  devolvido pelo GET /preapproval (normalizado por
  `mapMpPaymentMethod`) em `mp_payment_method`.
- Código: migration `20261208000200_faro_mp_payment_method.sql`
  (coluna `mp_payment_method` + índice, aditivo); `mapMpPaymentMethod`
  em `_shared/faro-billing.js` (pix, bandeiras → card, account_money,
  resto → other, ausente → null); webhook grava o método ao aplicar o
  preapproval relido; `criar-checkout-faro` aceita `payment_method`
  ("pix" | "card") só como UX — valida e NÃO envia ao Mercado Pago;
  app: tela de assinatura oferece "Pix · débito automático" e "Cartão
  de crédito" antes do checkout; `fetchSubscription` devolve
  `paymentMethod`; a Conta mostra "Pagamento via Pix — débito
  automático" ou "Pagamento com cartão"; pending com Pix explica a
  autorização no banco.
- Textos legais citam o Pix Automático (termos, privacidade, suporte).
- Pré-requisito do dono (fora do código): chaves Pix cadastradas na
  conta do Mercado Pago — sem elas, o Pix nem aparece como opção no
  init_point. Verificar no painel do Mercado Pago antes do teste real.
- Opção B (função de mandato, QR/copia e cola, polling, CPF) NÃO foi
  implementada — só se o teste real mostrar que o init_point não cria
  mandato recorrente.
- Testes novos: `mapMpPaymentMethod` e contrato do webhook/checkout em
  `tests/mercado-pago-funcoes.test.mjs`; escolha do método e leitura do
  `paymentMethod` em `tests/backend-auth.test.mjs`; escolha na tela e
  exibição do método em `tests/app-conta-access.test.mjs`; asserção da
  coluna em `tests/sql/mercado-pago.test.sql` (não executada localmente
  — validação no banco real, passo 9).
- Placar `npm run check` após o Pix: 378 testes, 269 pass, 10 fail, 99
  skipped — os 10 fail são os mesmos da base (graphify-gate,
  graphify-global ×3, seguranca-edge-segredos-deps 7.4,
  seguranca-sw-estado 3.2, seguranca-xss-csp 2.1/2.2/2.3/2.6). Sem
  regressão. Billing continua off.

## Não provado (vale para as tarefas 1 e 2)

- Chamada real à API do Mercado Pago, primeiro pagamento e webhook
  real (só o teste de R$ 1,00 com o dono prova).
- Formato exato da x-signature que o Mercado Pago envia (manifesto
  com `id`, `request-id` e `ts` é o da documentação). O formato
  "legado" (`{id}{ts}`) foi removido em 08/12/2026 por não ser
  documentado (N7) — sem teste real, não há o que verificar contra ele.
- Se o GET /preapproval devolve `auto_recurring.start_date` e
  `next_payment_date` (sem eles o webhook não detecta o trial nem o
  fim do período pago pela próxima cobrança), e se o status da
  cobrança autorizada vem em `payment.status` ou no nível superior
  de GET /authorized_payments/{id}.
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
- Tolerância no período pago: os textos simplificados (08/12/2026,
  decisão do dono) não fixam prazo — dizem só que o Mercado Pago
  retenta sozinho e o acesso continua enquanto a assinatura estiver
  ativa. A proposta antiga de 3 dias foi retirada dos textos.

## Riscos R1–R8

- Texto original perdido com a branch formatada. Só o R4 é
  conhecido: o webhook pode não existir para assinaturas, por isso
  a sincronização ativa. R1–R3 e R5–R8: texto perdido, não
  reconstruído — não inventar. Ver ADR 0011, seção
  "Riscos conhecidos (R1–R8)".

## Passo 10 — publicar com a cobrança desligada (concluído, 08/12/2026)

- Merge fast-forward de `claude/faro-mercado-pago` (bd141e5) em `claude/faro-2-0-beta-pago` (f8b7998..bd141e5, 36 arquivos, sem conflitos) e push confirmado para origin. O Cloudflare publica automaticamente dessa branch: https://faroapp1.hugovitorslipknot.workers.dev
- `npm run check` na branch mesclada: 378 testes, 269 pass, 10 fail, 99 skipped — igual à referência, sem regressão.
- Cobrança desligada confirmada no código mesclado: `DEFAULT_CONFIG.billingEnabled: false` e `readConfig` só liga com `=== true` (fail-closed).
- Inclui o Pix recorrente (Opção A, bd141e5): escolha Pix/cartão no app, webhook grava o método, migration `20261208000200_faro_mp_payment_method.sql`.
- Passo 9 (validar a migração no banco real) continua pendente: o projeto Supabase "faro-financeiro" (sa-east-1) está pausado e precisa ser retomado pelo dono antes de rodar qualquer SQL.
