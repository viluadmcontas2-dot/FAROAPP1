# Aviso de fim do teste

> RASCUNHO. Tom: claro, sem pressão. Verbo + objeto nos botões. A mesma palavra no botão e no aviso.
> Canal: aviso dentro do app, 24h antes do fim do teste e no último dia (decisão da equipe; o dono delegou). Sem e-mail e sem push por enquanto — o envio ainda precisa de código. O Mercado Pago não emite aviso de fim de teste; o app mostra o aviso com base na data de fim do teste registrada na assinatura.
> `{data}` = dia da primeira cobrança. `{valor}` = R$ 22,99.

## 1. Um dia antes (véspera do fim)
**Título:** Amanhã o teste termina
**Texto:** Amanhã, {data}, o teste termina. Quer continuar? Confirme a assinatura no Mercado Pago hoje: a cobrança de {valor} começa amanhã. Prefere parar? Não precisa fazer nada e não paga nada.
**Botões:** [Confirmar assinatura]

## 2. No dia (dia do fim)
**Título:** Seu teste termina hoje
**Texto:** Hoje o teste termina. Para continuar usando o Faro, confirme a assinatura no Mercado Pago: {valor} por mês. Você pode cancelar quando quiser e o acesso continua até o fim do mês já pago.
**Botões:** [Confirmar assinatura]

## 3. Depois da cobrança
**Título:** Cobrança feita: {valor}
**Texto:** Sua assinatura do Faro está ativa. Próxima cobrança em {data}. Foi cobrado e se arrependeu? Você tem 7 dias para pedir o dinheiro de volta.
**Botões:** [Cancelar assinatura] [Pedir reembolso]  (o segundo abre `suporte-e-contato.md`)
[CONFIRMAR COM O DONO: a regra dos 7 dias está em revisão — ver Termos de Uso, seção 5.]

## 4. Se a cobrança falhar (extra)
**Título:** Não conseguimos cobrar
**Texto:** O pagamento de {valor} não passou. Você tem 3 dias com o acesso mantido enquanto o Mercado Pago tenta de novo. Atualize o pagamento para continuar usando o Faro.
**Botão:** [Atualizar pagamento]
[CONFIRMAR COM O ADVOGADO: a tolerância de 3 dias é uma proposta da equipe; o dono delegou a decisão e o advogado precisa confirmar.]

## Regras de texto
- Sempre dizer o valor e o dia.
- Sempre mostrar o jeito de cancelar, na mesma tela.
- Nunca usar urgência falsa nem culpa ("não perca", "última chance").
