# ADR 0011 — Mercado Pago no lugar do Stripe

> RECONSTRUÇÃO — 2026-12-07. O original
> (`docs/decisions/0011-mercado-pago-no-lugar-do-stripe.md`, commit
> ae326e2) foi perdido quando o PC do dono foi formatado.
> Reconstruído a partir da nota "Decisão - Faro troca o Stripe pelo
> Mercado Pago" (Drive, 26/10/2026).

## Decisão

Em 26/10/2026 o dono trocou o Stripe pelo Mercado Pago como cobrança
do Faro. Vale o ADR 0011 e não se rediscute.

## Por quê

O bloqueio era a conta live do Stripe (identidade e conta bancária)
e o dono decidiu usar o Mercado Pago.

## O que muda

- O teste de 2 dias passa a ser concedido pelo próprio Faro, sem
  cartão (ADR 0010).
- A assinatura paga é uma assinatura recorrente do Mercado Pago,
  sem plano; o estado é sempre relido do Mercado Pago.
- Cancelar mantém o acesso até o fim do período pago.

## Fica fora desta entrega

- Cupons (RATAO, PRAGAS, FARODONO) e limite de chamadas na
  sincronização. (O Pix recorrente estava aqui e entrou no escopo em
  08/12/2026, por decisão do dono — ver o Adendo no fim deste arquivo.)
- Reembolso é manual no painel do Mercado Pago.

## Stripe

As funções ficam publicadas e inofensivas (sem assinantes) até o
dono apagá-las com os segredos STRIPE_*, depois de provar o
Mercado Pago.

## Como aplicar

Executar o plano (`specs/active/faro-2-0/mercado-pago.md`). Dúvida
sobre o comportamento do Mercado Pago é "não provado" (ver
"Referência - Faro Mercado Pago fatos e não provado").

## Fatos do Mercado Pago (da documentação, lido em 26/10, não testado)

- Assinatura sem plano, fluxo pendente: POST /preapproval com
  status pending, external_reference (id do usuário no Faro),
  payer_email, back_url e auto_recurring devolve o init_point.
- Estados: pending, authorized, paused, canceled (aceitar também
  cancelled); cancelar não desfaz.
- payer_email precisa ser o e-mail digitado no pagamento.
  A primeira cobrança sai cerca de 1 h depois da autorização (fato da
  documentação). Em tensão com isso, o checkout adia a primeira cobrança
  para o fim do trial por `auto_recurring.start_date` (DEDUÇÃO, não
  provado que o Mercado Pago respeita o start_date); o teste real de
  R$ 1,00 decide.
- Parcela recusada fica em recycling (4 tentativas em 10 dias);
  depois de 3 recusadas o Mercado Pago cancela.
- Webhook: cabeçalhos x-signature (ts e v1) e x-request-id; o painel
  envia o corpo moderno {type, data:{id}} por POST, sem query (o IPN
  legado usa query ?id=&topic=); tópico do ciclo de vida
  `subscription_preapproval` e da cobrança `subscription_authorized_payment`
  (data.id é a cobrança — resolve-se por GET /authorized_payments/{id});
  manifesto da assinatura `id:{data.id};request-id:{x-request-id};ts:{ts};`
  com HMAC-SHA256; resposta 200 ou 201 em 22 s; repetido a cada 15 min.
  (Corrigido em 08/12/2026, revisão do passo 8, F1/N10: a versão anterior
  dizia "data.id na consulta", o que ignorava o corpo moderno.)

## Não provado até agora

- Chamada real à API, primeiro pagamento e webhook real; a
  documentação diz que o painel pode não oferecer webhook para
  assinaturas (por isso a sincronização ativa, R4).
- Como `summarized` e `canceled` x `cancelled` chegam de verdade;
  a regra do período pago (mapPreapproval) é dedução.
- Pix recorrente, validade do init_point e quais meios de pagamento
  o checkout oferece.
- Se o Mercado Pago aceita o dono pagar a própria assinatura com
  a mesma conta que recebe.
- Tolerância de 3 dias no período pago: depende da resposta
  jurídica do dono.

## Riscos conhecidos (R1–R8)

- O texto original de R1–R3 e de R5–R8 foi perdido com a branch
  formatada e NÃO foi reconstruído: não consta nas notas do Drive
  de 26/10/2026 nem em nenhuma outra fonte consultada em 07/12/2026.
  Não inventar os demais riscos — eles seguem como "texto perdido"
  até que o dono ou uma fonte original os recupere.
- Só o R4 é conhecido, pelas notas: o webhook pode não existir
  para assinaturas, por isso a sincronização ativa (o estado é
  sempre relido do Mercado Pago).

## Adendo — Pix recorrente (08/12/2026, decisão do dono)

- O Pix recorrente estava fora do escopo desta entrega ("Fica fora
  desta entrega"). Em 08/12/2026 o dono pediu pagamento em Pix
  recorrente e cartão de crédito, e o Pix entrou no escopo.
- Mecanismo: Pix Automático (autorização única no app do banco do
  pagador; débitos mensais automáticos). Não existe endpoint próprio
  nem campo de método no POST /preapproval — o pagador escolhe Pix
  na página do init_point; o webhook grava o `payment_method_id`
  devolvido pelo GET /preapproval (normalizado por
  `mapMpPaymentMethod`) em `mp_payment_method`. Ver
  `docs/evidence/faro-2-0/pix-recorrente-desenho.md` (Opção A).
- Pré-requisito do dono: chaves Pix cadastradas na conta do Mercado
  Pago, senão o Pix nem aparece como opção no init_point.
- NÃO PROVADO: que escolher Pix no init_point cria um mandato
  recorrente (e não um Pix único); que o `start_date` adia a primeira
  cobrança Pix; que o GET /preapproval devolve
  `payment_method_id: "pix"`. Só o teste real prova.
