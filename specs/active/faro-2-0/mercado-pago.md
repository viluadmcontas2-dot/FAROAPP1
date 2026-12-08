# Faro 2.0 — Mercado Pago no lugar do Stripe

> RECONSTRUÇÃO — 2026-12-07. A branch original `claude/faro-mercado-pago`
> (commits ae326e2 a 4d5b62c, sobre a base f8b7998) foi perdida quando o PC
> do dono foi formatado. Este arquivo foi reconstruído a partir das notas
> do Drive de 26/10/2026. Onde o original tinha detalhe que as notas não
> guardam, está marcado como "a reconstruir" — não inventar.

## Contexto

- Faro 2.0: app de finanças para motorista de aplicativo.
  R$ 22,99/mês depois de 2 dias de teste SEM cartão (ADR 0010).
- Cobrança trocada do Stripe para o Mercado Pago em 26/10/2026 (ADR 0011,
  `docs/decisions/0011-mercado-pago-no-lugar-do-stripe.md`): a conta live
  do Stripe nunca foi ativada (identidade e conta bancária).
- Repo: viluadmcontas2-dot/FAROAPP1. Branch do app:
  `claude/faro-2-0-beta-pago` (a Cloudflare publica dela; nunca apagar).
  Base desta branch: f8b7998.
- Nenhuma linha de código da troca foi escrita até 26/10.
- Estado verificado em 07/12/2026: cobrança desligada nas duas chaves,
  zero assinantes; aplicativo do Mercado Pago existe (ver "Estado").

## As tarefas

Troca em 3 tarefas de código em série (banco, funções do servidor, app)
mais a tarefa 4 de textos legais.

- Um implementador por vez; quem revisa nunca é quem escreveu.
- Nenhuma tarefa liga cobrança, faz junção (merge) nem publica.
- PR #41 (commit 51d1b97, "Tela bloqueada: quem já usou o teste assina
  de novo") entra na branch do Mercado Pago antes da tarefa 3.
  O #41 só fecha com o OK do dono.

### Tarefa 1 — banco

- Migração só acrescenta (nada de apagar ou alterar coluna existente).
- Validar a migração no banco real em transação revertida e aplicar
  com `apply_migration`.
- Histórico de migrações tem lacuna (20261022000200): nunca usar
  `supabase db push` sem `migration repair`.

### Tarefa 2 — funções do servidor

- Criar `mercadopago-webhook-faro` (o webhook já está salvo no
  aplicativo do Mercado Pago apontando para ela).
- Reescrever `criar-checkout-faro` e `excluir-conta-faro`.
- As funções do Stripe (`stripe-webhook-faro`, `abrir-portal-faro`)
  ficam publicadas e inofensivas (sem assinantes) até o dono
  apagá-las com os segredos STRIPE_*, depois de provar o Mercado Pago.

### Tarefa 3 — app

- App na `claude/faro-2-0-beta-pago` com a cobrança desligada
  (publica sozinho).
- Teste de 2 dias passa a ser concedido pelo próprio Faro, sem cartão.
- A assinatura paga é uma assinatura recorrente do Mercado Pago,
  sem plano; o estado é sempre relido do Mercado Pago.
- Cancelar mantém o acesso até o fim do período pago.

### Tarefa 4 — textos legais

- Textos pelo coordenador; o dono responde as 12 perguntas legais
  e aprova os textos (com advogado).

## Ordem de publicação

Cada passo tem volta.

1. Migração (só acrescenta).
2. Funções.
3. Segredos do Mercado Pago (só o dono, no Supabase).
4. App na `claude/faro-2-0-beta-pago` com a cobrança desligada.
5. Teste real de R$ 1,00.
6. Abertura, só com o dono: PR da `claude/faro-2-0-beta-pago` para
   `main`, trocar a branch observada da Cloudflare para `main` e
   ligar as duas chaves de cobrança.

## Segredos (só o dono)

- O dono cola direto no Supabase: MP_ACCESS_TOKEN (produção),
  MP_WEBHOOK_SECRET e FARO_APP_URL. FARO_BILLING_ENABLED fica desligado.
- Segredo nunca vai no chat nem no repositório.
- Credencial de teste do Mercado Pago não envia webhook: a prova é
  um pagamento real de R$ 1,00, com o dono presente, usando o mesmo
  e-mail da conta Faro.

## Fatos do Mercado Pago (da documentação, lido em 26/10, não testado)

- Assinatura sem plano: POST /preapproval com status pending,
  external_reference (id do usuário no Faro), payer_email, back_url
  e auto_recurring devolve o init_point.
- Estados: pending, authorized, paused, canceled (aceitar também
  cancelled); cancelar não desfaz.
- payer_email precisa ser o e-mail digitado no pagamento.
  A primeira cobrança sai cerca de 1 h depois da autorização (fato da
  documentação). Em tensão com isso, o checkout adia a primeira cobrança
  para o fim do trial por `auto_recurring.start_date` (DEDUÇÃO, não
  provado que o Mercado Pago respeita o start_date): se o start_date não
  for respeitado, o usuário paga na hora e não recebe os 2 dias grátis
  anunciados — o webhook vira a assinatura para `active` na primeira
  cobrança aprovada (`subscription_authorized_payment`). O teste real
  de R$ 1,00 decide.
- Parcela recusada fica em recycling (4 tentativas em 10 dias);
  depois de 3 recusadas o Mercado Pago cancela.
- Webhook: cabeçalhos x-signature (ts e v1) e x-request-id; o painel
  envia o corpo moderno {type, data:{id}} por POST, sem query (o IPN
  legado usa query ?id=&topic=); tópico do ciclo de vida
  `subscription_preapproval` e da cobrança `subscription_authorized_payment`
  (data.id é a cobrança — resolve-se por GET /authorized_payments/{id});
  manifesto da assinatura `id:{data.id};request-id:{x-request-id};ts:{ts};`
  com HMAC-SHA256; responder 200 ou 201 em 22 s; repetido a cada 15 min.
  (Corrigido em 08/12/2026, revisão do passo 8, F1/N10: a versão anterior
  dizia "data.id na consulta", o que ignorava o corpo moderno.)

## Não provado

- Chamada real à API, primeiro pagamento e webhook real.
- A documentação diz que o painel pode não oferecer webhook para
  assinaturas — por isso a sincronização ativa (risco R4).
- Como `summarized` e `canceled` x `cancelled` chegam de verdade;
  a regra do período pago (mapPreapproval) é dedução.
- Pix recorrente, validade do init_point e quais meios de pagamento
  o checkout oferece.
- Se o Mercado Pago aceita o dono pagar a própria assinatura com
  a mesma conta que recebe.
- Tolerância de 3 dias no período pago: depende da resposta
  jurídica do dono.
- Regra 8 do repositório: sem prova, escreva "não provado";
  não invente o comportamento do provedor.

## Riscos R1–R8

- Texto original perdido com a branch. Ver ADR 0011, seção
  "Riscos conhecidos": R1–R3 e R5–R8 seguem com o texto perdido e
  não foram reconstruídos (não inventar); só o R4 é conhecido —
  o webhook pode não existir para assinaturas, por isso a
  sincronização ativa.

## Fora desta entrega

- Cupons (RATAO, PRAGAS, FARODONO), Pix recorrente e limite de
  chamadas na sincronização. Reembolso é manual no painel do
  Mercado Pago.

## Armadilhas

- Assinatura duplicada e autorização órfã.
- Duas chaves de cobrança e o teste real (o dono paga a própria
  assinatura com o mesmo e-mail da conta Faro).

## Estado (verificado em 07/12/2026, pelo navegador)

- Aplicativo: "289290120 - MercadoPago application",
  nº 7282272583854376.
- Webhook de produção:
  https://mjbyqhreptllilkggiri.supabase.co/functions/v1/mercadopago-webhook-faro
  (URL de teste vazia). Tópicos: "Planos e assinaturas" e
  "Pagamentos (legacy)".
- Credenciais de produção existem (nenhum valor lido).
- Projeto Supabase: mjbyqhreptllilkggiri.
