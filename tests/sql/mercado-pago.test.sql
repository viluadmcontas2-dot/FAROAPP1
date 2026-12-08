-- Mercado Pago: colunas, check de status, trial e idempotência do webhook.
-- Cada cenário isolado; nenhum dado de teste persiste.
begin;
create or replace function pg_temp.assert(c boolean, m text) returns void language plpgsql as $$
begin if c is distinct from true then raise exception 'FALHOU: %', m; end if; end $$;
do $$
declare
  u uuid := gen_random_uuid();
  v uuid := gen_random_uuid();
begin
  -- Colunas existem.
  perform pg_temp.assert(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'faro_subscriptions' and column_name = 'mp_preapproval_id'), 'coluna mp_preapproval_id existe');
  perform pg_temp.assert(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'faro_subscriptions' and column_name = 'mp_payer_email'), 'coluna mp_payer_email existe');
  perform pg_temp.assert(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'faro_subscriptions' and column_name = 'mp_status'), 'coluna mp_status existe');
  perform pg_temp.assert(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'faro_subscriptions' and column_name = 'mp_payment_method'), 'coluna mp_payment_method existe');
  -- Sem assinatura, recebe os dois dias.
  insert into auth.users (id, email, email_confirmed_at) values (u, 'mp.teste@exemplo.com', now());
  perform pg_temp.assert(public.faro_trial_days_for(u) = 2, 'sem assinatura recebe dois dias');
  -- Check aceita pending e authorized; preapproval impede novo teste.
  insert into public.faro_subscriptions (user_id, mp_preapproval_id, mp_payer_email, mp_status, status) values (u, 'pre_1', 'mp.teste@exemplo.com', 'authorized', 'authorized');
  perform pg_temp.assert(public.faro_trial_days_for(u) = 0, 'preapproval impede novo teste');
  update public.faro_subscriptions set status = 'pending', mp_status = 'pending' where user_id = u;
  perform pg_temp.assert(public.faro_trial_days_for(u) = 0, 'pending impede novo teste');
  -- Unicidade de mp_preapproval_id.
  insert into auth.users (id, email, email_confirmed_at) values (v, 'mp.outro@exemplo.com', now());
  begin
    insert into public.faro_subscriptions (user_id, mp_preapproval_id, status) values (v, 'pre_1', 'active');
    perform pg_temp.assert(false, 'mp_preapproval_id duplicado deveria falhar');
  exception when unique_violation then
    perform pg_temp.assert(true, 'mp_preapproval_id duplicado rejeitado');
  end;
  -- Check rejeita valor inválido.
  begin
    update public.faro_subscriptions set status = 'qualquer_coisa' where user_id = u;
    perform pg_temp.assert(false, 'status inválido deveria falhar');
  exception when check_violation then
    perform pg_temp.assert(true, 'status inválido rejeitado');
  end;
  -- Registro do trial do Mercado Pago (F3): a RPC existe, registra uma vez e recusa usuário inexistente.
  perform pg_temp.assert(public.faro_record_mp_trial_used(u, now() + interval '2 days') = true, 'trial MP registra na primeira vez');
  perform pg_temp.assert(public.faro_record_mp_trial_used(u, now() + interval '2 days') = false, 'trial MP não duplica');
  perform pg_temp.assert(exists (select 1 from public.faro_trials_used t where t.email_hash = public.faro_email_hash('mp.teste@exemplo.com')), 'trial MP gravado por e-mail');
  perform pg_temp.assert(public.faro_record_mp_trial_used(gen_random_uuid(), now() + interval '2 days') = false, 'trial MP sem usuário não registra');
  -- Tabela de eventos do webhook existe e é idempotente por event_id.
  perform pg_temp.assert(exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'faro_mp_webhook_events'), 'tabela faro_mp_webhook_events existe');
  insert into public.faro_mp_webhook_events (event_id, topic, preapproval_id, payload) values ('req_1', 'subscription_preapproval', 'pre_1', '{"id": "pre_1"}'::jsonb);
  begin
    insert into public.faro_mp_webhook_events (event_id, topic) values ('req_1', 'subscription_preapproval');
    perform pg_temp.assert(false, 'event_id duplicado deveria falhar');
  exception when unique_violation then
    perform pg_temp.assert(true, 'event_id duplicado rejeitado');
  end;
end $$;
-- RLS: faro_mp_webhook_events inacessível a authenticated e anon.
set role authenticated;
do $$ begin perform 1 from public.faro_mp_webhook_events; raise exception 'FALHOU: mp_webhook_events legível'; exception when insufficient_privilege then null; end $$;
reset role; set role anon;
do $$ begin perform 1 from public.faro_mp_webhook_events; raise exception 'FALHOU: anon leu mp_webhook_events'; exception when insufficient_privilege then null; end $$;
reset role;
rollback;
select 'mercado pago OK: colunas, unicidade, check, trial e idempotência do webhook' as resultado;
