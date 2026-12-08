# Retomar o Faro 2.0 na nuvem — troca para o Mercado Pago

> RECONSTRUÇÃO — 2026-12-07. O roteiro original
> (`docs/painel/retomada.md` na branch perdida, commit 39c33a0) foi
> perdido quando o PC do dono foi formatado. Reconstruído a partir da
> nota "Referência - Faro retomar na nuvem" (Drive, 26/10/2026).
> Fica neste arquivo separado para não sobrescrever o
> `docs/painel/retomada.md` geral, que sobreviveu na base f8b7998.
> O plano completo está em `specs/active/faro-2-0/mercado-pago.md`.

## Pré-requisito

A sessão na nuvem só enxerga o plano depois que a branch
`claude/faro-mercado-pago` for enviada ao GitHub. O envio (só
documentação) precisa do "sim" do dono. Sem ele, não há o que retomar.

## Primeira mensagem (colar na sessão nova)

Retome o Faro 2.0 (repo viluadmcontas2-dot/FAROAPP1, branch
claude/faro-mercado-pago). Leia docs/painel/retomada-mercado-pago.md
e execute a "Fila da sessão na nuvem", na ordem. Regras: sem push
para claude/faro-2-0-beta-pago, sem merge, sem ligar cobrança, sem
segredo no chat; use superpowers:subagent-driven-development com um
implementador por tarefa; pare e me avise nos bloqueios da lista
"Quando parar".

## Fila da sessão na nuvem

0. Conferir a base (f8b7998).
1. Linha de base dos testes.
2. PR #41.
3. Ledger do SDD.
4. Tarefa 1 — banco.
5. Tarefa 2 — funções.
6. Tarefa 3 — app.
7. Tarefa 4 — textos.
8. Revisão da branch inteira.
9. Validar a migração no banco real.
10. Publicar com a cobrança desligada.
11. Teste de R$ 1,00 e abertura.
12. PR (sessão local ou dono).

## Depois da fila (só com o dono)

Abertura = PR da `claude/faro-2-0-beta-pago` para `main`, trocar a
branch observada da Cloudflare para `main` e ligar as duas chaves
de cobrança.

Todoist (projeto Faro 2.0): o item pai "Troca do Stripe pelo Mercado
Pago" tem 5 subtarefas, uma por bloco da fila, para marcar ao fim
de cada passo (conector do Todoist na nuvem não provado).

## Quando parar

- Ligar cobrança (as duas chaves), junção ou push em
  `claude/faro-2-0-beta-pago` ou `main`, apagar branch (nunca a do app).
- Segredo no chat ou no repositório.
- Sem conector do Supabase na nuvem: entregar as tarefas 1 a 3 e
  parar antes do banco real.
- A nuvem não escreve na API do GitHub (PR e edição de tarefa saem
  pela sessão local ou pelo dono); os conectores do Supabase,
  Mercado Pago e Cloudflare não estão provados lá.
