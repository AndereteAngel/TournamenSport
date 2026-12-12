CREATE OR REPLACE FUNCTION public.update_fefutin_draft_match(p_match_id uuid, p_local_club_id uuid, p_visitor_club_id uuid, p_sort_order integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_match public.fefutin_matches%rowtype;
  v_round public.fefutin_rounds%rowtype;
  v_turn_id uuid;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar el fixture'; end if;
  select m.* into v_match from public.fefutin_matches m where m.id=p_match_id for update;
  if not found then raise exception 'No se encontró el partido'; end if;
  select r.* into v_round from public.fefutin_rounds r where r.id=v_match.round_id;
  if v_round.status <> 'borrador' then raise exception 'El partido ya no está en edición'; end if;
  select tt.id into v_turn_id from public.fefutin_tournament_turns tt
  join public.fefutin_tournament_categories tc on tc.turn_id=tt.id
  where tc.id=v_round.tournament_category_id and tt.fixture_state='borrador';
  if v_turn_id is null then raise exception 'El fixture ya no está en edición'; end if;
  if p_local_club_id=p_visitor_club_id then raise exception 'Los clubes deben ser diferentes'; end if;
  if not exists(select 1 from public.fefutin_tournament_category_clubs where tournament_category_id=v_round.tournament_category_id and club_id=p_local_club_id and status='aprobado')
     or not exists(select 1 from public.fefutin_tournament_category_clubs where tournament_category_id=v_round.tournament_category_id and club_id=p_visitor_club_id and status='aprobado') then
    raise exception 'Los clubes deben estar aprobados en esta categoría';
  end if;
  update public.fefutin_matches
  set local_club_id=p_local_club_id,visitor_club_id=p_visitor_club_id,
      local_name_snapshot=(select name from public.fefutin_clubs where id=p_local_club_id),
      visitor_name_snapshot=(select name from public.fefutin_clubs where id=p_visitor_club_id),
      venue_address=(select headquarters_address from public.fefutin_clubs where id=p_local_club_id),
      sort_order=coalesce(p_sort_order,sort_order),updated_at=now()
  where id=p_match_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.publish_fefutin_turn_fixture(p_turn_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_matches integer;
  v_journeys integer;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'Solo Admin o Directivo puede publicar el fixture'; end if;
  select * into v_turn from public.fefutin_tournament_turns where id=p_turn_id for update;
  if not found or v_turn.fixture_state<>'borrador' then raise exception 'No hay un fixture pendiente de confirmación'; end if;
  if exists (
    select 1 from public.fefutin_tournament_categories tc
    where tc.turn_id=p_turn_id and tc.status='inscripcion'
      and (not exists(select 1 from public.fefutin_rounds r where r.tournament_category_id=tc.id and r.status='borrador')
        or not exists(select 1 from public.fefutin_matches m join public.fefutin_rounds r on r.id=m.round_id where r.tournament_category_id=tc.id and r.status='borrador'))
  ) then raise exception 'Cada categoría debe tener al menos una jornada y un partido antes de publicar'; end if;
  if exists (
    select 1 from public.fefutin_tournament_categories tc
    join public.fefutin_tournament_category_clubs tcc on tcc.tournament_category_id=tc.id and tcc.status='aprobado'
    where tc.turn_id=p_turn_id and tc.status='inscripcion'
      and not exists (
        select 1 from public.fefutin_matches m join public.fefutin_rounds r on r.id=m.round_id and r.status='borrador'
        where r.tournament_category_id=tc.id and (m.local_club_id=tcc.club_id or m.visitor_club_id=tcc.club_id)
      )
  ) then raise exception 'Todos los clubes aprobados deben tener al menos un partido'; end if;
  if exists (
    select 1
    from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
    join public.fefutin_matches m on m.round_id=r.id
    cross join lateral (values (m.local_club_id),(m.visitor_club_id)) as teams(club_id)
    where tc.turn_id=p_turn_id and r.status='borrador'
    group by r.id,teams.club_id
    having count(*)>1
  ) then raise exception 'Cada club puede jugar una sola vez por jornada y categoría'; end if;
  update public.fefutin_matches m set status='programado',updated_at=now()
  from public.fefutin_rounds r join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.round_id=r.id and tc.turn_id=p_turn_id and r.status='borrador';
  update public.fefutin_rounds r set status='pendiente',updated_at=now()
  from public.fefutin_tournament_categories tc
  where tc.id=r.tournament_category_id and tc.turn_id=p_turn_id and r.status='borrador';
  update public.fefutin_turn_journeys set status='pendiente',updated_at=now()
  where turn_id=p_turn_id and status='borrador';
  update public.fefutin_tournament_categories set status='en_curso',updated_at=now()
  where turn_id=p_turn_id and status='inscripcion';
  update public.fefutin_tournament_turns set status='en_curso',fixture_state='publicado',updated_at=now()
  where id=p_turn_id;
  select count(*)::integer into v_matches from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where tc.turn_id=p_turn_id;
  select count(*)::integer into v_journeys from public.fefutin_turn_journeys where turn_id=p_turn_id;
  return jsonb_build_object('turn_id',p_turn_id,'fixture_state','publicado','matches',v_matches,'journeys',v_journeys);
end;
$function$;