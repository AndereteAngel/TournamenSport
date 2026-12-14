-- Mantiene el acceso de árbitros a sus planillas sin conceder SELECT sobre fefutin_rounds.
create or replace function public.can_referee_write_normalized_match_sheet(
  p_match_id uuid,
  p_tournament_id uuid,
  p_turn_id uuid,
  p_tournament_category_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.fefutin_matches m
    join public.fefutin_rounds r on r.id = m.round_id
    join public.fefutin_tournament_categories tc on tc.id = r.tournament_category_id
    where m.id = p_match_id
      and m.status <> 'finalizado'
      and m.referee_closed_at is null
      and tc.tournament_id = p_tournament_id
      and tc.turn_id = p_turn_id
      and tc.id = p_tournament_category_id
      and public.has_fefutin_role(array['arbitro']::text[])
      and m.referee_id = auth.uid()
  );
$function$;

revoke all on function public.can_referee_write_normalized_match_sheet(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.can_referee_write_normalized_match_sheet(uuid, uuid, uuid, uuid) to authenticated;

drop policy if exists fefutin_match_sheets_normalized_insert on public.fefutin_match_sheets;
create policy fefutin_match_sheets_normalized_insert
on public.fefutin_match_sheets
for insert
to authenticated
with check (
  normalized_match_id is not null
  and estado <> all (array['cerrada','cerrado']::text[])
  and public.can_referee_write_normalized_match_sheet(
    normalized_match_id, tournament_id, turn_id, tournament_category_id
  )
);

drop policy if exists fefutin_match_sheets_normalized_update on public.fefutin_match_sheets;
create policy fefutin_match_sheets_normalized_update
on public.fefutin_match_sheets
for update
to authenticated
using (
  normalized_match_id is not null
  and estado <> all (array['cerrada','cerrado']::text[])
  and public.can_referee_write_normalized_match_sheet(
    normalized_match_id, tournament_id, turn_id, tournament_category_id
  )
)
with check (
  normalized_match_id is not null
  and estado <> all (array['cerrada','cerrado']::text[])
  and public.can_referee_write_normalized_match_sheet(
    normalized_match_id, tournament_id, turn_id, tournament_category_id
  )
);
