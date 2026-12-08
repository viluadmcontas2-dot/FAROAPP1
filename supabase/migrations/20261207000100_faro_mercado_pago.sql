-- Faro 2.0 — Mercado Pago: colunas e idempotência do webhook.
-- Tudo aditivo: nada aqui apaga ou altera coluna existente, e a
-- cobrança continua desligada. Tarefa 1 da troca (ADR 0011).

alter table public.faro_subscriptions
  add column if not exists mp_preapproval_id text unique,
  add column if not exists mp_payer_email text,
  add column if not exists mp_status text;

-- Estado cru do Mercado Pago fica em mp_status; o status do Faro
-- passa a aceitar os estados da assinatura MP.
alter table public.faro_subscriptions
  drop constraint if exists faro_subscriptions_status_check;
alter table public.faro_subscriptions
  add constraint faro_subscriptions_status_check
  check (status in ('inactive','trialing','active','past_due','unpaid','paused','canceled','pending','authorized'));

create index if not exists faro_subscriptions_mp_preapproval_id_idx
  on public.faro_subscriptions(mp_preapproval_id);

-- faro_trial_days_for: mesma versão atual, mais o teste do Mercado Pago.
-- Quem já tem preapproval não ganha outro teste (mesma lógica do Stripe).
create or replace function public.faro_trial_days_for(p_user_id uuid)
returns integer language plpgsql stable security definer set search_path = ''
as $$
declare
  v_email text;
  v_hash text;
  v_days integer;
begin
  select u.email into v_email from auth.users u
  where u.id = p_user_id
    and coalesce(u.is_anonymous, false) = false
    and u.email_confirmed_at is not null;
  v_hash := public.faro_email_hash(v_email);
  if v_hash is null then return 0; end if;
  if split_part(public.faro_normalize_email(v_email), '@', 2) in (
    'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com',
    'temp-mail.org', 'yopmail.com', 'trashmail.com', 'getnada.com',
    'sharklasers.com', 'dispostable.com', 'maildrop.cc', 'throwawaymail.com',
    'fakeinbox.com', 'mohmal.com', 'emailondeck.com'
  ) then return 0; end if;
  if exists (select 1 from public.faro_trials_used t where t.email_hash = v_hash) then return 0; end if;
  if exists (select 1 from public.faro_subscriptions s where s.user_id = p_user_id and s.stripe_subscription_id is not null) then return 0; end if;
  if exists (select 1 from public.faro_subscriptions s where s.user_id = p_user_id and s.mp_preapproval_id is not null) then return 0; end if;
  select trial_days into v_days from public.faro_billing_settings where id;
  return coalesce(v_days, 2);
end;
$$;

revoke all on function public.faro_trial_days_for(uuid) from public, anon, authenticated;
grant execute on function public.faro_trial_days_for(uuid) to service_role;

-- Idempotência do webhook do Mercado Pago. event_id é o x-request-id
-- do Mercado Pago. Não exposta ao cliente; só funções a utilizam.
create table if not exists public.faro_mp_webhook_events (
  event_id text primary key,
  topic text not null,
  preapproval_id text,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.faro_mp_webhook_events enable row level security;
revoke all on public.faro_mp_webhook_events from anon, authenticated;
