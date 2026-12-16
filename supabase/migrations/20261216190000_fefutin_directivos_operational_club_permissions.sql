do $migration$
declare v_def text;
begin
  select pg_get_functiondef('public.save_fefutin_permanent_roster(uuid,jsonb)'::regprocedure) into v_def;
  v_def := replace(v_def, 'v_profile.role <> ''referente''', 'v_profile.role not in (''referente'', ''directivo'')');
  v_def := replace(v_def, 'or v_profile.club_id is null then', 'or (v_profile.role = ''referente'' and v_profile.club_id is null) then');
  v_def := replace(v_def, 'and cr.club_id = v_profile.club_id', 'and (v_profile.role = ''directivo'' or cr.club_id = v_profile.club_id)');
  v_def := replace(v_def, 'and c.referente_user_id = auth.uid()', 'and (v_profile.role = ''directivo'' or c.referente_user_id = auth.uid())');
  if position('v_profile.role not in (''referente'', ''directivo'')' in v_def) = 0
     or position('v_profile.role = ''directivo'' or cr.club_id' in v_def) = 0 then
    raise exception 'No se pudo adaptar save_fefutin_permanent_roster de forma segura';
  end if;
  execute v_def;

  select pg_get_functiondef('public.save_fefutin_permanent_roster_with_dni(uuid,jsonb,text,text,text)'::regprocedure) into v_def;
  v_def := replace(v_def, 'v_profile.role <> ''referente''', 'v_profile.role not in (''referente'', ''directivo'')');
  v_def := replace(v_def, 'or v_profile.club_id is null then', 'or (v_profile.role = ''referente'' and v_profile.club_id is null) then');
  if position('v_profile.role not in (''referente'', ''directivo'')' in v_def) = 0 then
    raise exception 'No se pudo adaptar save_fefutin_permanent_roster_with_dni';
  end if;
  execute v_def;

  select pg_get_functiondef('public.submit_fefutin_club_registration(text,text,text,text,text,text,jsonb)'::regprocedure) into v_def;
  v_def := replace(v_def, 'v_profile.role <> ''referente''', 'v_profile.role not in (''referente'', ''directivo'')');
  v_def := replace(v_def, 'if v_profile.club_id is not null then', 'if v_profile.role = ''referente'' and v_profile.club_id is not null then');
  v_def := replace(v_def, 'where id = v_user_id;', 'where id = v_user_id and v_profile.role = ''referente'';');
  if position('v_profile.role not in (''referente'', ''directivo'')' in v_def) = 0
     or position('where id = v_user_id and v_profile.role = ''referente''' in v_def) = 0 then
    raise exception 'No se pudo adaptar submit_fefutin_club_registration';
  end if;
  execute v_def;

  select pg_get_functiondef('public.get_fefutin_active_clubs()'::regprocedure) into v_def;
  v_def := replace(v_def, 'and p.role = ''referente''', 'and p.role in (''referente'', ''directivo'')');
  if position('p.role in (''referente'', ''directivo'')' in v_def) = 0 then
    raise exception 'No se pudo adaptar get_fefutin_active_clubs';
  end if;
  execute v_def;
end
$migration$;

create or replace function public.create_fefutin_permanent_roster(p_category_label text, p_club_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_profile public.profiles%rowtype;
  v_roster_id uuid;
  v_category text := trim(coalesce(p_category_label, ''));
begin
  select p.* into v_profile from public.profiles p where p.id = auth.uid();
  if not found or v_profile.role not in ('admin', 'directivo')
     or v_profile.approval_status <> 'aprobado' or v_profile.deactivated_at is not null then
    raise exception 'Solo un directivo habilitado puede crear categorías para un club';
  end if;
  if p_club_id is null then raise exception 'Elegí el club en el que querés crear la categoría'; end if;
  if char_length(v_category) < 2 or char_length(v_category) > 80 then
    raise exception 'Ingresá un nombre de categoría válido';
  end if;
  if not exists (select 1 from public.fefutin_clubs c where c.id=p_club_id and c.is_active=true) then
    raise exception 'El club seleccionado todavía no está habilitado';
  end if;
  insert into public.fefutin_club_rosters (club_id, category_label)
  values (p_club_id, v_category)
  on conflict (club_id, category_label) do update set category_label=excluded.category_label
  returning id into v_roster_id;
  return v_roster_id;
end;
$function$;

create or replace function public.submit_fefutin_club_tournament_request(p_tournament_id uuid,p_turn_id uuid,p_club_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_club public.fefutin_clubs%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_request public.fefutin_turn_participation_requests%rowtype;
  v_request_id uuid;
  v_category_count integer := 0;
  v_inserted_count integer := 0;
begin
  if v_user_id is null then raise exception 'Tenés que iniciar sesión para solicitar una participación'; end if;
  select p.* into v_profile from public.profiles p where p.id=v_user_id for update;
  if not found or v_profile.role not in ('referente','directivo')
     or v_profile.approval_status <> 'aprobado' or v_profile.deactivated_at is not null then
    raise exception 'Solo un referente o directivo habilitado puede solicitar participación';
  end if;
  if v_profile.role='referente' then
    if v_profile.club_id is null or (p_club_id is not null and p_club_id<>v_profile.club_id) then
      raise exception 'Solo podés solicitar participación para tu propio club';
    end if;
    select c.* into v_club from public.fefutin_clubs c
    where c.id=v_profile.club_id and c.referente_user_id=v_user_id and c.is_active=true for update;
  else
    if p_club_id is null then raise exception 'Elegí el club para el que querés solicitar participación'; end if;
    select c.* into v_club from public.fefutin_clubs c where c.id=p_club_id and c.is_active=true for update;
  end if;
  if not found then raise exception 'El club seleccionado todavía no está habilitado'; end if;
  select tt.* into v_turn from public.fefutin_tournament_turns tt
  where tt.id=p_turn_id and tt.tournament_id=p_tournament_id for update;
  if not found then raise exception 'El turno seleccionado no pertenece a ese torneo'; end if;
  if v_turn.status <> 'inscripcion' then raise exception 'Las inscripciones de este turno están cerradas'; end if;
  select count(*)::integer into v_category_count from public.fefutin_tournament_categories tc
  where tc.turn_id=v_turn.id and tc.tournament_id=p_tournament_id and tc.status='inscripcion';
  if v_category_count=0 then raise exception 'Este turno no tiene categorías disponibles para inscripción'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_club.id::text || ':' || v_turn.id::text,0));
  select r.* into v_request from public.fefutin_turn_participation_requests r
  where r.club_id=v_club.id and r.turn_id=v_turn.id for update;
  if found then
    if v_request.status in ('pendiente','aprobado') then
      raise exception 'Tu club ya tiene una solicitud pendiente o una participación aprobada en este día';
    end if;
    update public.fefutin_turn_participation_requests
    set tournament_id=p_tournament_id, requested_by=v_user_id, status='pendiente',
        expected_category_count=v_category_count, requested_at=now(), reviewed_by=null, reviewed_at=null
    where id=v_request.id returning id into v_request_id;
  else
    insert into public.fefutin_turn_participation_requests
      (tournament_id,turn_id,club_id,requested_by,status,expected_category_count,requested_at,reviewed_by,reviewed_at)
    values (p_tournament_id,v_turn.id,v_club.id,v_user_id,'pendiente',v_category_count,now(),null,null)
    returning id into v_request_id;
  end if;
  if exists (
    select 1 from public.fefutin_tournament_category_clubs tcc
    join public.fefutin_tournament_categories tc on tc.id=tcc.tournament_category_id
    where tc.turn_id=v_turn.id and tc.tournament_id=p_tournament_id and tc.status='inscripcion'
      and tcc.club_id=v_club.id and tcc.status in ('pendiente','aprobado')
      and (tcc.participation_request_id is null or tcc.participation_request_id<>v_request_id)
  ) then raise exception 'Ya existe una participación pendiente o aprobada en alguna categoría de este día'; end if;
  with inserted_rows as (
    insert into public.fefutin_tournament_category_clubs
      (tournament_category_id,club_id,status,requested_by,requested_at,reviewed_by,reviewed_at,participation_request_id)
    select tc.id,v_club.id,'pendiente',v_user_id,now(),null,null,v_request_id
    from public.fefutin_tournament_categories tc
    where tc.turn_id=v_turn.id and tc.tournament_id=p_tournament_id and tc.status='inscripcion'
    on conflict (tournament_category_id,club_id) do update
      set status='pendiente',requested_by=excluded.requested_by,requested_at=excluded.requested_at,
          reviewed_by=null,reviewed_at=null,participation_request_id=excluded.participation_request_id
      where public.fefutin_tournament_category_clubs.status in ('desestimado','retirado')
        and (public.fefutin_tournament_category_clubs.participation_request_id is null
             or public.fefutin_tournament_category_clubs.participation_request_id=v_request_id)
    returning id
  )
  select count(*)::integer into v_inserted_count from inserted_rows;
  if v_inserted_count<>v_category_count then
    raise exception 'No se pudo vincular la solicitud con todas las categorías abiertas del día';
  end if;
  return v_request_id;
end;
$function$;

grant execute on function public.create_fefutin_permanent_roster(text,uuid) to authenticated;
grant execute on function public.submit_fefutin_club_tournament_request(uuid,uuid,uuid) to authenticated;
