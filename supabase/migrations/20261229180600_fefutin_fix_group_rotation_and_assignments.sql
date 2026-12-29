
create or replace function public.generate_fefutin_turn_fixtures(
 p_turn_id uuid,p_start_date date default null,p_days_between integer default 7
) returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
 v_profile public.profiles%rowtype; v_turn public.fefutin_tournament_turns%rowtype;
 v_cat record; v_group_no integer; v_groups integer; v_team_ids uuid[];
 v_team_count integer; v_rotation_count integer; v_round_count integer; v_max_rounds integer:=0;
 v_round_number integer; v_pair_number integer; v_rotation integer;
 v_left_id uuid; v_right_id uuid; v_temp_id uuid; v_last_id uuid;
 v_journey_id uuid; v_round_id uuid; v_match_count integer:=0; v_category_count integer:=0;
 v_start_date date:=coalesce(p_start_date,current_date);
begin
 if public.fefutin_is_operator_session() then raise exception 'Salí del modo referente para usar permisos de directivo.'; end if;
 select * into v_profile from public.profiles where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
 if not found or v_profile.role not in ('admin','directivo') then raise exception 'Solo Admin o Directivo puede iniciar un turno.'; end if;
 if p_days_between is null or p_days_between<1 or p_days_between>60 then raise exception 'La frecuencia debe estar entre 1 y 60 días.'; end if;
 select * into v_turn from public.fefutin_tournament_turns where id=p_turn_id for update;
 if not found or v_turn.status<>'inscripcion' then raise exception 'Este turno ya no está en etapa de inscripción.'; end if;
 if exists(select 1 from public.fefutin_rounds r join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id where tc.turn_id=p_turn_id)
 then raise exception 'Este turno ya tiene jornadas generadas.'; end if;
 if not exists(select 1 from public.fefutin_tournament_categories where turn_id=p_turn_id and status='inscripcion') then raise exception 'No hay categorías abiertas.'; end if;
 if exists(select 1 from public.fefutin_tournament_categories tc where tc.turn_id=p_turn_id and tc.status='inscripcion' and tc.format not in ('league','groups'))
 then raise exception 'El formato de eliminación todavía no está habilitado para generación automática; la inscripción no se cerró.'; end if;
 if exists(
  select 1 from public.fefutin_tournament_categories tc
  left join public.fefutin_tournament_category_clubs tcc on tcc.tournament_category_id=tc.id and tcc.status='aprobado'
  where tc.turn_id=p_turn_id and tc.status='inscripcion' group by tc.id,tc.format,tc.settings
  having (tc.format='league' and count(tcc.club_id)<2)
   or (tc.format='groups' and (count(tcc.club_id)<2 or
     (select count(*) from jsonb_each_text(coalesce(tc.settings->'groupAssignments','{}'::jsonb)) a
      where exists(select 1 from public.fefutin_tournament_category_clubs x where x.tournament_category_id=tc.id and x.club_id::text=a.key and x.status='aprobado')
        and a.value ~ '^[0-9]+$'
        and case when coalesce(tc.settings->>'numGroups','') ~ '^[0-9]+$'
          then a.value::integer between 1 and tc.settings->>'numGroups'::integer else false end) <> count(tcc.club_id)))
 ) then raise exception 'Cada categoría necesita clubes suficientes y todos los clubes de grupos deben tener una asignación válida.'; end if;
 for v_cat in
  select tc.id,tc.format,tc.settings from public.fefutin_tournament_categories tc
  where tc.turn_id=p_turn_id and tc.status='inscripcion'
 loop
  if v_cat.format='league' then
   select count(*) into v_team_count from public.fefutin_tournament_category_clubs where tournament_category_id=v_cat.id and status='aprobado';
   v_round_count:=case when v_team_count%2=0 then v_team_count-1 else v_team_count end;
   v_max_rounds:=greatest(v_max_rounds,v_round_count);
  else
   v_groups:=case when coalesce(v_cat.settings->>'numGroups','') ~ '^[0-9]+$' then (v_cat.settings->>'numGroups')::integer else null end;
   if v_groups is null or v_groups<2 or v_groups>32 then raise exception 'La cantidad de grupos de una categoría no es válida.'; end if;
   for v_group_no in 1..v_groups loop
    select count(*) into v_team_count from public.fefutin_tournament_category_clubs tcc
    where tcc.tournament_category_id=v_cat.id and tcc.status='aprobado'
      and (v_cat.settings->'groupAssignments'->>tcc.club_id::text)=v_group_no::text;
    if v_team_count<2 then raise exception 'Cada grupo necesita al menos dos clubes aprobados.'; end if;
    v_round_count:=case when v_team_count%2=0 then v_team_count-1 else v_team_count end;
    v_max_rounds:=greatest(v_max_rounds,v_round_count);
   end loop;
  end if;
 end loop;
 if v_max_rounds<1 then raise exception 'No hay suficientes clubes para generar jornadas.'; end if;
 for v_round_number in 1..v_max_rounds loop
  insert into public.fefutin_turn_journeys(turn_id,journey_number,scheduled_date,status)
  values(p_turn_id,v_round_number,v_start_date+((v_round_number-1)*p_days_between),'pendiente');
 end loop;
 for v_cat in
  select tc.id,tc.format,tc.settings,cat.name category_name
  from public.fefutin_tournament_categories tc join public.fefutin_categories cat on cat.id=tc.category_id
  where tc.turn_id=p_turn_id and tc.status='inscripcion' order by cat.sort_order,cat.name
 loop
  v_groups:=case when v_cat.format='groups' then (v_cat.settings->>'numGroups')::integer else 1 end;
  for v_round_number in 1..v_max_rounds loop
   select id into v_journey_id from public.fefutin_turn_journeys where turn_id=p_turn_id and journey_number=v_round_number;
   insert into public.fefutin_rounds(tournament_category_id,turn_journey_id,round_number,name,scheduled_date,status)
   values(v_cat.id,v_journey_id,v_round_number,'Jornada '||v_round_number::text,v_start_date+((v_round_number-1)*p_days_between),'pendiente')
   returning id into v_round_id;
   for v_group_no in 1..v_groups loop
    if v_cat.format='groups' then
     select array_agg(tcc.club_id order by c.name,c.id) into v_team_ids
     from public.fefutin_tournament_category_clubs tcc join public.fefutin_clubs c on c.id=tcc.club_id
     where tcc.tournament_category_id=v_cat.id and tcc.status='aprobado'
       and (v_cat.settings->'groupAssignments'->>tcc.club_id::text)=v_group_no::text;
    else
     select array_agg(tcc.club_id order by c.name,c.id) into v_team_ids
     from public.fefutin_tournament_category_clubs tcc join public.fefutin_clubs c on c.id=tcc.club_id
     where tcc.tournament_category_id=v_cat.id and tcc.status='aprobado';
    end if;
    v_team_count:=coalesce(cardinality(v_team_ids),0);
    if v_team_count%2<>0 then v_team_ids:=array_append(v_team_ids,null::uuid); end if;
    v_rotation_count:=cardinality(v_team_ids);
    v_round_count:=v_rotation_count-1;
    if v_round_number<=v_round_count then
     -- Reconstruct the circle-method rotation for this exact round.
     for v_rotation in 1..(v_round_number-1) loop
      v_last_id:=v_team_ids[v_rotation_count];
      for v_pair_number in reverse v_rotation_count..3 loop
       v_team_ids[v_pair_number]:=v_team_ids[v_pair_number-1];
      end loop;
      v_team_ids[2]:=v_last_id;
     end loop;
     for v_pair_number in 1..(v_rotation_count/2) loop
      v_left_id:=v_team_ids[v_pair_number]; v_right_id:=v_team_ids[v_rotation_count-v_pair_number+1];
      if v_left_id is not null and v_right_id is not null then
       if (v_round_number+v_pair_number)%2=0 then v_temp_id:=v_left_id;v_left_id:=v_right_id;v_right_id:=v_temp_id;end if;
       insert into public.fefutin_matches(round_id,local_club_id,visitor_club_id,scheduled_date,venue_address,status,local_name_snapshot,visitor_name_snapshot)
       select v_round_id,v_left_id,v_right_id,v_start_date+((v_round_number-1)*p_days_between),lc.headquarters_address,'programado',lc.name,vc.name
       from public.fefutin_clubs lc cross join public.fefutin_clubs vc where lc.id=v_left_id and vc.id=v_right_id;
       v_match_count:=v_match_count+1;
      end if;
     end loop;
    end if;
   end loop;
  end loop;
  update public.fefutin_tournament_categories set status='en_curso',updated_at=now() where id=v_cat.id;
  v_category_count:=v_category_count+1;
 end loop;
 update public.fefutin_tournament_turns set status='en_curso',updated_at=now() where id=p_turn_id;
 return jsonb_build_object('turn_id',p_turn_id,'status','en_curso','categories_started',v_category_count,
 'journeys_generated',v_max_rounds,'matches_generated',v_match_count,'start_date',v_start_date,'days_between',p_days_between);
end;$function$;

create or replace function public.set_fefutin_category_group_assignments(
  p_category_id uuid,
  p_assignments jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_profile public.profiles%rowtype;
  v_category public.fefutin_tournament_categories%rowtype;
  v_num_groups integer;
  v_invalid_count integer;
  v_saved jsonb;
begin
  if public.fefutin_is_operator_session() then
    raise exception 'Salí del modo referente para configurar grupos.';
  end if;
  select p.* into v_profile from public.profiles p
  where p.id = auth.uid() and p.approval_status = 'aprobado' and p.deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then
    raise exception 'Solo Admin o Directivo aprobado puede configurar los grupos.';
  end if;
  if jsonb_typeof(coalesce(p_assignments, '{}'::jsonb)) <> 'object' then
    raise exception 'La asignación de grupos no tiene un formato válido.';
  end if;
  select tc.* into v_category from public.fefutin_tournament_categories tc
  where tc.id = p_category_id for update;
  if not found then raise exception 'No se encontró la categoría.'; end if;
  if not exists (select 1 from public.fefutin_tournament_turns tt
    where tt.id = v_category.turn_id and tt.status = 'inscripcion' and tt.fixture_state = 'inscripcion')
    or v_category.status <> 'inscripcion' then
    raise exception 'Los grupos solo se pueden modificar mientras la inscripción está abierta.';
  end if;
  if v_category.format <> 'groups' then raise exception 'Esta categoría no utiliza formato de grupos.'; end if;
  v_num_groups := nullif(v_category.settings->>'numGroups','')::integer;
  if v_num_groups is null or v_num_groups < 2 or v_num_groups > 32 then
    raise exception 'La categoría no tiene una cantidad de grupos válida.';
  end if;
  select count(*) into v_invalid_count
  from jsonb_each_text(coalesce(p_assignments, '{}'::jsonb)) a
  where a.key !~* '^[0-9a-f-]{36}$'
     or case when a.value ~ '^[0-9]+$' then a.value::integer < 1 or a.value::integer > v_num_groups else true end
     or not exists (select 1 from public.fefutin_tournament_category_clubs tcc
       where tcc.tournament_category_id = p_category_id and tcc.club_id::text = a.key and tcc.status = 'aprobado');
  if v_invalid_count > 0 then raise exception 'Hay clubes o números de grupo que no pertenecen a esta categoría.'; end if;
  -- The UI submits the complete current map; replace it so "Sin asignar" really clears a saved group.
  v_saved := coalesce(p_assignments, '{}'::jsonb);
  update public.fefutin_tournament_categories
  set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{groupAssignments}', v_saved, true), updated_at = now()
  where id = p_category_id;
  return jsonb_build_object('category_id', p_category_id, 'assignments', v_saved);
end;
$function$;
