-- Faro 2.0 — Mercado Pago: registro do trial usado (correção F3 da revisão).
-- O webhook do Mercado Pago grava o trial no livro faro_trials_used quando
-- aplica um preapproval autorizado com a primeira cobrança adiada, como o
-- fluxo Stripe faz ao ver 'trialing' (faro_apply_subscription_event).
-- Sem isso, apagar a conta e criar outra com o mesmo e-mail liberava um
-- segundo trial de 2 dias (viola o ADR 0010: teste vale uma vez por pessoa).
-- Tudo aditivo; só service_role executa (o webhook chama via supabaseAdmin).

create or replace function public.faro_record_mp_trial_used(p_user_id uuid, p_trial_ends_at timestamptz)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_hash text;
begin
  select public.faro_email_hash(u.email) into v_hash
  from auth.users u
  where u.id = p_user_id
    and coalesce(u.is_anonymous, false) = false;
  if v_hash is null then return false; end if;
  insert into public.faro_trials_used (email_hash, trial_started_at, trial_ends_at)
  values (v_hash, now(), coalesce(p_trial_ends_at, now() + interval '2 days'))
  on conflict (email_hash) do nothing;
  return found;
end;
$$;

revoke all on function public.faro_record_mp_trial_used(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.faro_record_mp_trial_used(uuid, timestamptz) to service_role;
