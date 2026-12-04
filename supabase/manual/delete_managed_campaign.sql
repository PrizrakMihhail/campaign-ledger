begin;

create or replace function public.managed_campaign_delete(p_campaign uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform campaign_management_private.require_access(p_campaign, array['owner'], true);
  delete from public.managed_campaigns where id = p_campaign;
end;
$$;

revoke execute on function public.managed_campaign_delete(uuid) from public, anon, authenticated;
grant execute on function public.managed_campaign_delete(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
