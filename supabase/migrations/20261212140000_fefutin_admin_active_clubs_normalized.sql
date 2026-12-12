create or replace function public.get_fefutin_active_clubs()
returns table(club_id uuid, club_name text, headquarters_address text, logo_path text, referente_user_id uuid, referente_name text, referente_email text, tournaments jsonb)
language plpgsql security definer set search_path = ''
as $function$
declare v_actor_role text;
begin
  select p.role into v_actor_role from public.profiles p
  where p.id=auth.uid() and p.approval_status='aprobado' and p.deactivated_at is null;
  if coalesce(v_actor_role,'') not in ('admin','directivo') then
    raise exception 'No tenés permisos para consultar clubes habilitados';
  end if;
  return query
  select c.id,c.name,c.headquarters_address,c.logo_path,c.referente_user_id,p.username,p.email,active.tournaments
  from public.fefutin_clubs c
  join public.profiles p on p.id=c.referente_user_id
  cross join lateral (
    select jsonb_agg(jsonb_build_object(
      'id',grouped.id,'tournament_id',grouped.tournament_id,'title',grouped.title,
      'category_label',concat_ws(' · ',grouped.turno,grouped.category_names),
      'turn_id',grouped.turn_id,'participation_request_id',grouped.participation_request_id
    ) order by grouped.title,grouped.turno,grouped.category_names) as tournaments
    from (
      select (array_agg(tcc.id order by cat.name))[1] as id,t.id as tournament_id,t.title,
        tt.id as turn_id,tt.turno,string_agg(cat.name,' · ' order by cat.name) as category_names,
        tcc.participation_request_id
      from public.fefutin_tournament_category_clubS tcc
      join public.fefutin_tournament_categories tc on tc.id=tcc.tournament_category_id
      join public.fefutin_tournament_turns tt on tt.id=tc.turn_id
      join public.tournaments t on t.id=tc.tournament_id
      join public.fefutin_categories cat on cat.id=tc.category_id
      where tcc.club_id=c.id and tcc.status='aprobado'
      group by t.id,t.title,tt.id,tt.turno,tcc.participation_request_id,
        coalesce(tcc.participation_request_id,tcc.id)
    ) grouped
  ) active
  where c.is_active=true and p.role='referente' and p.approval_status='aprobado'
    and p.deactivated_at is null and active.tournaments is not null
  order by c.name;
end;
$function$;

create or replace function public.remove_fefutin_club_tournament(p_club_tournament_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_role text;
  v_request_id uuid;
  v_updated_count integer;
begin
  select p.role into v_actor_role
  from public.profiles p
  where p.id = auth.uid()
    and p.approval_status = 'aprobado'
    and p.deactivated_at is null;

  if coalesce(v_actor_role, '') not in ('admin', 'directivo') then
    raise exception 'No tenés permisos para modificar las inscripciones de clubes';
  end if;

  select tcc.participation_request_id into v_request_id
  from public.fefutin_tournament_category_clubs tcc
  where tcc.id = p_club_tournament_id
    and tcc.status = 'aprobado'
  for update;

  if not found then
    raise exception 'No se encontró una participación aprobada para quitar';
  end if;

  if v_request_id is not null then
    update public.fefutin_tournament_category_clubs
       set status = 'desestimado'
     where participation_request_id = v_request_id
       and status in ('pendiente', 'aprobado');
    get diagnostics v_updated_count = row_count;

    update public.fefutin_turn_participation_requests
       set status = 'desestimado'
     where id = v_request_id
       and status in ('pendiente', 'aprobado');
  else
    update public.fefutin_tournament_category_clubs
       set status = 'desestimado'
     where id = p_club_tournament_id;
    get diagnostics v_updated_count = row_count;
  end if;

  if coalesce(v_updated_count, 0) = 0 then
    raise exception 'No se pudo actualizar la participación del club';
  end if;
end;
$function$;
