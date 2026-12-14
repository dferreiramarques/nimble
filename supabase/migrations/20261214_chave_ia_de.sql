-- chave_ia_de: a edge function extrair-pitch lê a chave de IA de uma conta (Vault).
-- Só a service role a executa; utilizadores (anon, authenticated) não.
create or replace function public.chave_ia_de(p_conta uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select ds.decrypted_secret
  from public.chaves_ia c
  join vault.decrypted_secrets ds on ds.id = c.segredo
  where c.conta = p_conta
$$;

revoke all on function public.chave_ia_de(uuid) from public, anon, authenticated;
grant execute on function public.chave_ia_de(uuid) to service_role;
