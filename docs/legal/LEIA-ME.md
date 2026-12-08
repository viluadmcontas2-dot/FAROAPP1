# Documentos legais do Faro: leia primeiro

**ATENÇÃO: tudo nesta pasta é RASCUNHO escrito por IA, não é aconselhamento jurídico.**
**Um advogado precisa revisar tudo antes da primeira cobrança de verdade.** Cobrar sem isso é risco jurídico (CDC e LGPD), como diz `docs/decisions/0006-beta-pago-desde-o-primeiro-dia.md` e a regra 4 de `governance/constitution.md`.

## Já respondido pelo dono (22/10/2026)
- Responsável: 53.362.776 Vitor Hugo de Souza da Costa (MEI), CNPJ 53.362.776/0001-18 (ativo, consultado na base pública), Camaçari/BA.
- Suporte: WhatsApp (71) 93300-8720 (único canal).
- Nome fantasia: Brasko Agency. Fatura do cartão: FAROAPP.
- Reembolso: até 7 dias depois da cobrança (valor integral).
- Endereço nos textos: o do cartão MEI (Rua Mairi, 3, Nova Abrantes, Camaçari/BA, CEP 42826-600), decisão do dono em 22/10.
- Atividade (CNAE): o dono escolheu seguir com "promoção de vendas" (7319-0/02), já no certificado. Ela não é de software/assinatura de aplicativo: ainda vale perguntar ao contador.
- Cupons: PRAGAS R$ 14,97, RATAO R$ 14,99 e FARODONO R$ 0 (teste), todos só na primeira compra. **Fora desta entrega por ADR 0011 — não estão nos textos.**

## Respondido pelo dono em 08/12/2026
- Reembolso: **regra dos 7 dias CONFIRMADA pelo dono** ("MantEM a regra dos 7 dias"). O conflito anterior (22/10 x "se for pago, nao tem devolucao") está resolvido: valem os 7 dias.
- Cancelamento: o acesso vai até o fim do mês pago — sim.
- Mudança de preço: 15 dias de aviso.
- Caminho da exclusão de conta no app (conferido no código): tela Conta > "Excluir minha conta" > confirmar "Excluir tudo agora?" (2 passos).

## Simplificação por decisão do dono (08/12/2026)
O dono pediu o básico para publicar, sem sofisticar:
- **Sem encarregado de dados (DPO):** toda menção a DPO/encarregado foi removida dos textos. Pedidos sobre dados vão pelo WhatsApp de suporte.
- **Suporte só pelo WhatsApp:** sem e-mail, horário ou prazo de resposta nos textos.
- **Sem detalhe de infra nos textos:** região do Supabase, backups e prazos de guarda não aparecem na Política de Privacidade.
- **Sem prazo fixo de tolerância:** os textos dizem só que o Mercado Pago retenta a cobrança sozinho e o acesso continua enquanto a assinatura estiver ativa.

## Decidido pela equipe (o dono delegou)
- Avisos de fim do teste: dentro do app, 24h antes do fim e no último dia; sem e-mail e sem push por enquanto (o envio ainda precisa de código).
- Publicação e links: os textos entram no ar no dia da abertura; links na tela Conta e na tela de assinatura.

## Arquivos
- `termos-de-uso.md`
- `politica-de-privacidade.md`
- `suporte-e-contato.md`
- `aviso-fim-do-teste.md`

Os textos só afirmam o que o código faz hoje (por exemplo, a exclusão de conta em `supabase/functions/excluir-conta-faro` e o cancelamento em `supabase/functions/cancelar-assinatura-faro`).

## O que falta para publicar
- Nada pendente do dono. Falta só a revisão do advogado antes da primeira cobrança (regra do projeto).

## Antes de cobrar
Siga a lista da constituição: termos, privacidade, suporte, exclusão de conta, aviso de fim do teste, segredos do Mercado Pago, teste real de R$ 1,00 com o dono e conferência do modo produção.
