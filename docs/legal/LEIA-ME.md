# Documentos legais do Faro: leia primeiro

**ATENÇÃO: tudo nesta pasta é RASCUNHO escrito por IA, não é aconselhamento jurídico.**
**Um advogado precisa revisar tudo antes da primeira cobrança de verdade.** Cobrar sem isso é risco jurídico (CDC e LGPD), como diz `docs/decisions/0006-beta-pago-desde-o-primeiro-dia.md` e a regra 4 de `governance/constitution.md`.

## Já respondido pelo dono (22/10/2026)
- Responsável: 53.362.776 Vitor Hugo de Souza da Costa (MEI), CNPJ 53.362.776/0001-18 (ativo, consultado na base pública), Camaçari/BA.
- Suporte principal: WhatsApp (71) 93300-8720.
- Nome fantasia: Brasko Agency. Fatura do cartão: FAROAPP.
- Reembolso: até 7 dias depois da cobrança (valor integral).
- Endereço nos textos: o do cartão MEI (Rua Mairi, 3, Nova Abrantes, Camaçari/BA, CEP 42826-600), decisão do dono em 22/10.
- Atividade (CNAE): o dono escolheu seguir com "promoção de vendas" (7319-0/02), já no certificado. Ela não é de software/assinatura de aplicativo: ainda vale perguntar ao contador.
- Cupons: PRAGAS R$ 14,97, RATAO R$ 14,99 e FARODONO R$ 0 (teste), todos só na primeira compra. **Fora desta entrega por ADR 0011 — removidos dos textos novos.**

## Respondido pelo dono em 08/12/2026
- Encarregado de dados (DPO): e-mail assessoriaflip@gmail.com. Nome não informado.
- Cancelamento: o acesso vai até o fim do mês pago — sim.
- Mudança de preço: 15 dias de aviso.
- Reembolso: **CONFLITO** — em 22/10 o dono decidiu reembolso em até 7 dias depois da cobrança, valor integral; em 08/12 ele disse "se for pago, nao tem devolucao". Os textos mantêm a regra dos 7 dias (decisão registrada + CDC art. 49) até ele confirmar o contrário. Prazo de devolução depois do pedido: sem resposta.
- Caminho da exclusão de conta no app (conferido no código): tela Conta > "Excluir minha conta" > confirmar "Excluir tudo agora?" (2 passos).

## Decidido pela equipe (o dono delegou; confirmar com o advogado)
- Tolerância se a cobrança falhar: 3 dias de acesso mantido enquanto o Mercado Pago retenta.
- Dados: manter a região atual do projeto Supabase (confirmar no painel; preferir sa-east-1); a marca do teste (hash do e-mail) fica guardada para prevenção de fraude e só é apagada por pedido LGPD expresso; backups diários via plano pago do Supabase (o dono habilita antes da abertura); ao excluir a conta, o Faro cancela o preapproval e apaga os dados — a conta do usuário no Mercado Pago em si não é apagada pelo Faro.
- Avisos de fim do teste: dentro do app, 24h antes do fim e no último dia; sem e-mail e sem push por enquanto (o envio ainda precisa de código).
- Publicação e links: os textos entram no ar no dia da abertura; links na tela Conta e na tela de assinatura.
- Suporte (proposta): e-mail assessoriaflip@gmail.com, WhatsApp (71) 93300-8720, horário comercial (segunda a sexta, 9h às 18h), resposta em até 2 dias úteis.

## Arquivos
- `termos-de-uso.md`
- `politica-de-privacidade.md`
- `suporte-e-contato.md`
- `aviso-fim-do-teste.md`

Os textos só afirmam o que o código faz hoje (por exemplo, a exclusão de conta em `supabase/functions/excluir-conta-faro` e o cancelamento em `supabase/functions/cancelar-assinatura-faro`). Tudo que não deu para confirmar está marcado [CONFIRMAR COM O DONO] ou [CONFIRMAR COM O ADVOGADO].

## O que você precisa decidir ou preencher
1. Nome do encarregado de dados (DPO) — o e-mail já foi respondido: assessoriaflip@gmail.com.
2. Reembolso: confirmar se vale a regra dos 7 dias (22/10 + CDC art. 49) ou "sem devolução se pago" (08/12); e em quantos dias devolve depois do pedido.
3. E-mail e WhatsApp de suporte, horário e prazo de resposta (proposta: assessoriaflip@gmail.com, segunda a sexta 9h às 18h, 2 dias úteis).
4. Região do projeto Supabase (confirmar no painel; preferir sa-east-1) e backups diários (plano pago — habilitar antes da abertura).
5. Por quanto tempo guardar a marca do teste (hash do e-mail) e se o cadastro do cliente no Mercado Pago será apagado a pedido.

## Antes de cobrar
Siga a lista da constituição: termos, privacidade, suporte, exclusão de conta, aviso de fim do teste, segredos do Mercado Pago, teste real de R$ 1,00 com o dono e conferência do modo produção.
