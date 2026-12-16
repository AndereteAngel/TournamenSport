create or replace function public.get_fefutin_my_tournament_requests(p_club_id uuid)
returns table(
  id uuid,
  tournament_id uuid,
  turn_id uuid,
  turno text,
  tournament_title text,
  category_label text,
  status text,
  created_at timestamptz,
  reviewed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_profile public.profiles%rowtype;
  v_target_club uuid;
begin
  select p.* into v_profile from public.profiles p where p.id=auth.uid();
  if not found or v_profile.role not in ('referente','directivo')
     or v_profile.approval_status<>'aprobado' or v_profile.deactivated_at is not null then
    raise exception 'No tenés permisos para consultar estas solicitudes';
  end if;

  if v_profile.role='referente' then
    if v_profile.club_id is null or (p_club_id is not null and p_club_id<>v_profile.club_id) then
      raise exception 'Solo podés consultar las solicitudes de tu propio club';
    end if;
    v_target_club := v_profile.club_id;
    if not exists(select 1 from public.fefutin_clubs c where c.id=v_target_club and c.referente_user_id=auth.uid()) then
      raise exception 'El club asociado no pertenece a tu cuenta';
    end if;
  else
    if p_club_id is null then raise exception 'Elegí un club para consultar sus solicitudes'; end if;
    if not exists(select 1 from public.fefutin_clubs c where c.id=p_club_id and c.is_active=true) then
      raise exception 'El club seleccionado no está habilitado';
    end if;
    v_target_club := p_club_id;
  end if;

  return query
  select r.id,r.tournament_id,r.turn_id,tt.turno,t.title,
    coalesce(string_agg(b.name || ' · ' || cat.name, ', ' order by b.sort_order,cat.sort_order),'Sin categorías'),
    r.status,r.requested_at,r.reviewed_at
  from public.fefutin_turn_participation_requests r
  join public.fefutin_tournament_turns tt on tt.id=r.turn_id and tt.tournament_id=r.tournament_id
  join public.tournaments t on t.id=r.tournament_id
  left join public.fefutin_tournament_category_clubs tcc on tcc.participation_request_id=r.id
  left join public.fefutin_tournament_categories tc on tc.id=tcc.tournament_category_id and tc.turn_id=r.turn_id
  left join public.fefutin_categories cat on cat.id=tc.category_id
  left join public.fefutin_branches b on b.id=cat.branch_id
  where r.club_id=v_target_club
  group by r.id,r.tournament_id,r.turn_id,tt.turno,t.title,r.status,r.requested_at,r.reviewed_at
  order by r.requested_at desc;
end;
$function$;
grant execute on function public.get_fefutin_my_tournament_requests(uuid) to authenticated;
