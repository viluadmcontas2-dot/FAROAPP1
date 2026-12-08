# Pix recorrente no Faro — desenho (pesquisa + proposta)

> Data: 2026-12-08. Branch: `claude/faro-mercado-pago`.
> Regra do projeto: sem prova, é "não provado". Nada aqui inventa comportamento
> da API do Mercado Pago. O que não está na documentação oficial está marcado.
> Este arquivo é só desenho — nenhum código de produção foi escrito nele.

## 1. Resposta direta

- **O POST /preapproval aceita Pix?** A referência oficial da API **não
  documenta nenhum campo para escolher Pix na criação** (`payment_method_id`
  não existe no corpo da requisição; só `card_token_id` aparece no exemplo,
  para cartão). O que a documentação oficial diz é que o **pagador escolhe o
  meio de pagamento no formulário do Mercado Pago** (página do `init_point`),
  e que **Pix está na lista de meios de pagamento das Assinaturas**.
- **O Pix Automático é o caminho?** Sim, como mecanismo — e não como endpoint
  separado. O Pix Automático é o débito recorrente do Pix, regulado pelo Banco
  Central: o pagador autoriza **uma única vez, no app do banco dele**, e os
  débitos mensais passam a ocorrer sozinhos. O material comercial do Mercado
  Pago afirma que **a solução de Assinaturas aceita Pix Automático como meio
  de pagamento**. Mas **não existe, na documentação de desenvolvedores, uma
  página de API do Pix Automático** (sem endpoint, sem campos de requisição,
  sem tópico de webhook próprio). Ou seja: o Pix recorrente, no Faro, passa
  pelo mesmo `/preapproval` e pelo mesmo `init_point` de hoje — e a prova de
  que escolher Pix ali cria um mandato recorrente (e não um Pix único) só o
  teste real dá.

## 2. O que o Mercado Pago oferece de fato (com fontes)

### 2.1 Assinaturas — visão geral (oficial, Developers)

- Página: https://www.mercadopago.com.br/developers/pt/docs/subscriptions/overview
- "Você cria uma assinatura por meio da nossa API definindo a frequência
  desejada, e compartilha o link de pagamento no seu site ou diretamente com
  seus clientes. Após o primeiro pagamento via Mercado Pago as cobranças
  seguintes ocorrem automaticamente."
- Processo de cobrança (documentado): 1) o comprador acessa o link; 2) é
  redirecionado para o formulário de pagamento; 3) **"é possível selecionar o
  meio de pagamento desejado — seja um já salvo na conta ou um novo a ser
  adicionado"**; 4) após concluir o pagamento, fica inscrito e é cobrado
  conforme a periodicidade.
- Meios listados para Assinaturas: "Dinheiro em conta, Pix, cartão de crédito
  ou débito, Línea de crédito, boleto."
- Pré-requisitos: conta de vendedor, aplicação do Mercado Pago, credenciais.

### 2.2 Criar assinatura — referência da API (oficial)

- Página: https://www.mercadopago.com/developers/en/reference/online-payments/subscriptions/create-preapproval/post
- `POST https://api.mercadopago.com/preapproval`, com `Authorization: Bearer
  <Access Token>`.
- Campos do corpo documentados: `preapproval_plan_id` (opcional),
  `reason` (obrigatório sem plano), `external_reference` (obrigatório sem
  plano), `payer_email` (obrigatório), `auto_recurring` (`frequency`,
  `frequency_type`, `start_date`, `end_date`, `transaction_amount`,
  `currency_id`, `free_trial`), `back_url`, `status`.
- O exemplo da referência inclui `card_token_id` (token do cartão gerado no
  front). **Nenhum campo `payment_method_id` ou equivalente para Pix é
  documentado no corpo da requisição.**
- A resposta traz `id`, `init_point`, `payer_id`, `card_id`,
  **`payment_method_id`** (ex.: `"master"` — ou seja, o método é um dado de
  **resposta**, não de requisição), `next_payment_date`, `status`.

### 2.3 Assinatura com pagamento pendente (oficial)

- Página: https://www.mercadopago.com.br/developers/pt/docs/subscriptions/integration-configuration/subscription-no-associated-plan/pending-payments
- "Assinaturas com pagamento pendente são um modelo de assinaturas onde um
  meio de pagamento não é definido no momento de sua criação. Quando isso
  ocorre, os pagamentos automaticamente ficam com status `pending`."
- É possível atualizar a assinatura e definir um meio de pagamento por
  `PUT /preapproval/{id}` ou compartilhar o link para o comprador concluir
  com o meio de sua preferência. É exatamente o modelo que o Faro já usa
  (`status: "pending"` + `init_point`).

### 2.4 Meios de pagamento disponíveis (oficial)

- Página: https://www.mercadopago.com.br/developers/en/docs/sales-processing/payment-methods
- "Bank Transfer" no Brasil = **Pix**. O rodapé "*Payment methods not
  available for Subscriptions" marca com asterisco apenas: CAIXA virtual
  debit card, Elo (débito), Rapipago e Pago Facil. **Pix não tem asterisco** —
  não está na lista de excluídos das Assinaturas.

### 2.5 Pix Automático — o que é (Banco Central + material do Mercado Pago)

- Em vigor desde **16 de junho de 2025** (regulamentação do Banco Central).
- Fontes: https://www.mercadopago.com.br/blog/pix-automatico-assinaturas-contas-recorrentes,
  https://www.mercadopago.com.br/blog/pix-cobrar-mensalidades-recorrentes-automatico,
  https://www.mercadopago.com.br/blog/pix-automatico-inadimplencia-manutencao-reparos
  (blog do Mercado Pago — material comercial, não documentação de API).
- Como funciona: o pagador autoriza **uma única vez, no app do banco**,
  um mandato com recebedor, periodicidade, **valor máximo por débito** e data
  de término; depois os débitos ocorrem sozinhos nas datas combinadas.
- O pagador pode **cancelar a autorização a qualquer momento pelo app do
  banco**, até as 23h59 do dia anterior ao vencimento.
- "Para cobrar de forma recorrente com Pix sem depender da ação do cliente,
  o caminho é o Pix Automático" (blog). E: "a solução de Assinaturas do
  Mercado Pago [...] aceita Pix Automático como meio de pagamento" (blog).
- Retentativa por saldo insuficiente: o blog fala em **até 3 novas tentativas
  dentro de uma semana** — fonte comercial, não confirmada na documentação
  de API; tratar como não provado até o teste.
- **Limite estrutural (BC): a autorização acontece obrigatoriamente no app
  do banco do cliente.** Nenhuma integração — nossa, do Mercado Pago ou de
  terceiros — captura essa autorização inteiramente dentro do site/app.

### 2.6 O que NÃO foi encontrado na documentação oficial

- Nenhuma página de API do "Pix Automático" em developers.mercadopago.com.br
  (sem endpoint, sem campos, sem tópico de webhook próprio).
- Nenhum campo de requisição do `/preapproval` para forçar Pix, mandar CPF
  do pagador ou receber QR Code / Pix Copia e Cola de autorização.
- Nenhum valor mínimo documentado para Pix Automático em assinaturas, e
  nenhuma janela oficial de expiração da autorização.
- Um plano de terceiros (Lovable, fora do Mercado Pago) afirma que o POST
  `/preapproval` com método Pix Automático + CPF/CNPJ devolve QR/copia e
  cola — **não verificado contra a documentação oficial; tratar como não
  provado e não usar como base de implementação**.

### 2.7 Credenciais e escopos

- **Nenhuma credencial ou escopo diferente foi encontrado para o Pix
  Automático**: mesma aplicação, mesmo `MP_ACCESS_TOKEN`, mesmo webhook.
- Pré-requisito documentado para Pix em geral: a **conta do vendedor precisa
  ter chaves Pix cadastradas**; sem isso, a opção Pix não aparece. (Verificar
  na conta do dono antes do teste.)
- Tópicos de webhook já configurados na aplicação (`Planos e assinaturas` +
  `Pagamentos (legacy)`) cobrem o ciclo de vida da assinatura. Se existir um
  tópico próprio de mandato, ele **não está documentado** — não provado.

## 3. Fluxo proposto (Opção A — recomendada; sem endpoint novo)

O desenho usa o que já existe e só prova o comportamento no teste real:

1. App: na tela de assinatura, o usuário escolhe **"Pix (débito automático)"**
   ou **"Cartão"** antes de chamar o checkout.
2. App chama `criar-checkout-faro` (sem mudança no corpo do POST; a escolha
   vai só como informação de UX — não existe campo de método na API).
3. Servidor cria o preapproval `pending` (igual a hoje) e devolve o
   `init_point`. O trial de 2 dias continua adiando a primeira cobrança por
   `start_date` (dedução já registrada; não provado que o Mercado Pago
   respeita o `start_date` para Pix).
4. App abre o `init_point`. O pagador escolhe **Pix** no formulário do
   Mercado Pago e **autoriza o débito recorrente no app do banco dele**
   (QR/código que o próprio Mercado Pago exibe).
5. Webhook `subscription_preapproval` → `authorized`: o webhook relê o
   `GET /preapproval` (como já faz) e grava o método devolvido em
   `payment_method_id` na linha da assinatura. Acesso liberado como hoje.
6. Cobranças mensais: débito automático via Pix Automático; cada cobrança
   chega como `subscription_authorized_payment` (já tratado) e estende o
   período pago. Falha por saldo: o Mercado Pago retenta sozinho; o acesso
   segue a regra atual (não cortar na primeira recusa; cancelamento chega
   pelo ciclo de vida).
7. Cancelamento: pelo app (`cancelar-assinatura-faro`, como hoje) **ou**
   pelo app do banco do pagador (revoga o mandato). Os dois caminhos chegam
   ao webhook como mudança de estado do preapproval.

### Opção B — fallback, só se o teste mostrar que a Opção A não cria mandato

Se, no teste real, escolher Pix no `init_point` pagar só a primeira cobrança
(Pix único) sem criar débito recorrente, o caminho passa a ser investigar
— com uma chamada real de teste — se o `/preapproval` devolve dados de
autorização (QR/copia e cola) quando o pagador é identificado. Isso exigiria:
nova função de servidor para o fluxo de mandato, nova tela no app exibindo
QR/copia e cola + polling do status, e coleta de CPF do pagador (dado
sensível, LGPD). **A Opção B é especulativa e não deve ser implementada sem
a prova da Opção A.**

## 4. Mudanças de código necessárias (por arquivo)

### 4.1 `supabase/functions/criar-checkout-faro/index.ts`

- **Opção A: nenhuma mudança no corpo do POST.** Não existe campo de método
  Pix na referência oficial; inventar um seria adivinhar a API.
- Aceitar (opcional) um campo `payment_method` no corpo da requisição do app
  (`"pix"` | `"card"`) **apenas para registro/UX** — não enviado ao Mercado
  Pago. Sem ele, o fluxo continua idêntico ao de cartão.
- Manter: reuso do `init_point` pendente, 409 para autorizado em dia,
  cancelamento prévio do preapproval antigo em `past_due`/`unpaid`.
- Atenção: com Pix, o `start_date` do trial pode se comportar diferente
  (o mandato pode exigir autorização imediata mesmo com trial) — não
  provado; o teste real decide.

### 4.2 `supabase/functions/mercadopago-webhook-faro/index.ts`

- **Nenhuma mudança estrutural**: os tópicos já tratados
  (`subscription_preapproval` e `subscription_authorized_payment`) cobrem
  o ciclo de vida e cada cobrança, qualquer que seja o método.
- Acrescentar: ao aplicar o preapproval relido, gravar
  `payment_method_id` (devolvido pelo `GET /preapproval`) na linha da
  assinatura (ver 4.4).
- Checar no teste real: se o Mercado Pago enviar algum tópico novo
  relacionado a mandato, o filtro atual o marcaria `ignored` — nesse caso,
  acrescentar o tópico à lista tratada (não inventar o nome antes).
- Atenção: o pagador pode autorizar o mandato e a primeira cobrança (Pix)
  ficar pendente até o débito compensar; o webhook não deve marcar falha
  nesse intervalo — o estado aplicado continua sendo o do `GET /preapproval`
  relido, como hoje.

### 4.3 `supabase/functions/_shared/faro-billing.js`

- Acrescentar (regras puras, testáveis): `mapMpPaymentMethod(value)` —
  normaliza o `payment_method_id` devolvido (`"pix"` → `"pix"`, bandeiras
  de cartão → `"card"`, `"account_money"` → `"account_money"`, resto →
  `"other"`); e uma constante com os métodos conhecidos.
- Nada muda em `mapMpPreapprovalStatus`, `hasMpLivePreapproval`,
  `mpPeriodEndFrom`, `parseMpSignature` e `verifyMpSignature`.

### 4.4 Migration (nova, aditiva)

- `supabase/migrations/20261208000200_faro_mp_payment_method.sql` (ou o
  próximo timestamp livre): `alter table public.faro_subscriptions add
  column if not exists mp_payment_method text;` + índice opcional.
  Nenhuma mudança de RLS. O webhook passa a gravar o método ali.
- Nenhuma outra tabela nova é necessária (a idempotência continua em
  `faro_mp_webhook_events`).

### 4.5 `supabase/functions/_shared/faro-mp-webhook.js`

- **Nenhuma mudança esperada**: a extração de tópico/id é agnóstica ao
  método de pagamento. (Ver o item de checagem de tópico novo em 4.2.)

### 4.6 App — `src/data/backend.js`, tela de assinatura, `src/ui/vals-secondary.js`

- `backend.js`: `startCheckout` passa a aceitar a escolha do método
  (`"pix"` | `"card"`) e a enviar ao `criar-checkout-faro`; o `init_point`
  continua abrindo por `safeCheckoutUrl` (hosts do Mercado Pago já estão na
  allowlist — nenhuma mudança de segurança).
- Tela de assinatura: duas opções claras — "Pix (débito automático mensal)"
  e "Cartão de crédito" — com a explicação de que o Pix exige autorizar o
  débito recorrente **no app do banco**.
- Estado pendente: reutilizar o fluxo de `pending` existente ("Você começou
  a assinatura, mas ainda não confirmou o pagamento. Toque para continuar."),
  com texto próprio para Pix aguardando autorização no banco.
- Conta (`vals-secondary.js`): mostrar o método — "Pagamento via Pix —
  débito automático" ou "Cartão" — e manter "Cancelar assinatura" (o
  cancelamento no app continua valendo; o mandato também pode ser revogado
  no app do banco).
- Opção B (só se necessária): nova tela de QR/copia e cola + polling.

### 4.7 Testes

- `tests/mercado-pago-funcoes.test.mjs`: `mapMpPaymentMethod` (pix, bandeiras,
  account_money, desconhecido).
- Contrato do webhook: preapproval Pix `authorized` aplica igual ao de
  cartão; cobrança `subscription_authorized_payment` com Pix estende o
  período; tópico desconhecido continua `ignored` (até prova de tópico novo).
- `tests/sql/`: asserção da coluna `mp_payment_method` (não executada
  localmente — validação no banco real, passo 9).
- Roteiro do teste real: ver seção 6.

### 4.8 Textos legais e ADR

- `docs/legal/`: termos e privacidade passam a citar o Pix Automático
  (autorização no app do banco, débito mensal de R$ 22,99, cancelamento no
  app ou no banco). Suporte: explicar que a autorização do Pix é feita no
  banco do cliente.
- ADR 0011 deixava o Pix recorrente fora do escopo; registrar a decisão do
  dono (pedido de 08/12) como adendo — nova ADR ou emenda à 0011 — antes de
  implementar.

## 5. O que é dedução / não provado

- Que escolher Pix no `init_point` cria um mandato de Pix Automático
  (recorrente) em vez de um Pix único pela primeira cobrança. O blog do
  Mercado Pago afirma que Assinaturas aceitam Pix Automático; a referência
  da API não detalha o mecanismo. **Só o teste real prova.**
- Que o `start_date` (trial de 2 dias) adia a primeira cobrança Pix como
  adia a do cartão. Não provado.
- Que o `GET /preapproval` devolve `payment_method_id: "pix"` para
  assinaturas Pix (o exemplo da referência mostra `"master"`).
- Que não existe tópico de webhook próprio para o mandato.
- Retentativas por saldo insuficiente (até 3 em uma semana) — fonte
  comercial, não API.
- Valor mínimo e janela de expiração da autorização — não encontrados na
  documentação oficial.
- A afirmação de terceiros de que o POST `/preapproval` com Pix devolve
  QR/copia e cola de autorização — não verificada; não usar como base.

## 6. O que só o teste real prova (roteiro)

Com a cobrança ligada e o dono presente (teste de R$ 1,00 não serve para
Pix recorrente — o valor do teste é a assinatura real de R$ 22,99 ou um
preapproval de teste com valor real; definir antes):

1. Criar o preapproval e abrir o `init_point`: o Pix aparece como opção?
2. Escolher Pix: o Mercado Pago pede autorização de débito recorrente
   (mandato) ou só o pagamento único da primeira cobrança?
3. Autorizar no app do banco: o preapproval vira `authorized`? O que o
   `GET /preapproval` devolve em `payment_method_id`?
4. O webhook recebe `subscription_preapproval` e aplica `active`?
5. Com trial: a primeira cobrança Pix respeita o `start_date`?
6. Cancelar no app do banco revoga o mandato e chega como mudança de
   estado do preapproval no webhook?
7. Saldo insuficiente no vencimento: há retentativa? O acesso segue a regra
   atual?

## 7. Pré-requisitos do dono (antes do teste)

- Chaves Pix cadastradas na conta do Mercado Pago (sem elas, o Pix não
  aparece como opção).
- Decisão registrada (adendo ao ADR 0011): Pix recorrente entra no escopo.
- Cobrança ligada (`FARO_BILLING_ENABLED=true` + segredos no Supabase) —
  continua sendo passo do dono, como no plano original.
