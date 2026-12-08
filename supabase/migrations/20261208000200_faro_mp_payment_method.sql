-- Faro 2.0 — Mercado Pago: método de pagamento do preapproval (Pix recorrente, Opção A).
-- O webhook grava o `payment_method_id` devolvido pelo GET /preapproval,
-- normalizado por mapMpPaymentMethod ("pix" | "card" | "account_money" |
-- "other"), para o app mostrar Pix x cartão e o dono conferir o método.
-- Tudo aditivo; nenhuma mudança de RLS (a coluna entra na linha que o
-- usuário já pode ler).
alter table public.faro_subscriptions add column if not exists mp_payment_method text;
create index if not exists faro_subscriptions_mp_payment_method_idx on public.faro_subscriptions(mp_payment_method);
