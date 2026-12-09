-- FEFUTIN: reemplaza los turnos por días de competencia sin perder relaciones.
begin;
alter table public.tournaments drop constraint if exists tournaments_fefutin_turno_check;
alter table public.fefutin_tournament_turns drop constraint if exists fefutin_tournament_turns_turno_check;
update public.fefutin_tournament_turns set turno = lower(trim(turno));
update public.fefutin_tournament_turns set turno = 'entre semana' where turno = 'semanal';
update public.tournaments set fefutin_turno = case when lower(trim(fefutin_turno)) = 'semanal' then 'entre semana' else lower(trim(fefutin_turno)) end where fefutin_turno is not null;
update public.tournaments set game = replace(game, 'Semanal', 'entre semana') where game ilike '%Semanal%';
alter table public.tournaments add constraint tournaments_fefutin_turno_check check (fefutin_turno is null or fefutin_turno in ('lunes','martes','miércoles','jueves','viernes','sábado','domingo','entre semana','fin de semana'));
alter table public.fefutin_tournament_turns add constraint fefutin_tournament_turns_turno_check check (turno in ('lunes','martes','miércoles','jueves','viernes','sábado','domingo','entre semana','fin de semana'));
comment on table public.fefutin_tournament_turns is 'Días de competencia dentro de cada torneo de rama FEFUTIN. Se conserva el nombre físico por compatibilidad de relaciones históricas.';
comment on column public.fefutin_tournament_turns.turno is 'Día de competencia: lunes, martes, miércoles, jueves, viernes, sábado, domingo, entre semana o fin de semana.';
do $migration$
declare v_definition text; v_original text;
begin
 select pg_get_functiondef('public.configure_fefutin_branch_tournament(uuid,text,text[],text[],text,jsonb)'::regprocedure) into v_definition;
 v_original := v_definition;
 v_definition := replace(v_definition,'where trim(requested.value) not in (''Semanal'', ''Fin de semana'')','where lower(trim(requested.value)) not in (''lunes'', ''martes'', ''miércoles'', ''jueves'', ''viernes'', ''sábado'', ''domingo'', ''entre semana'', ''fin de semana'')');
 v_definition := replace(v_definition,'select distinct trim(value)' || E'\n    from unnest(p_turnos)','select distinct lower(trim(value))' || E'\n    from unnest(p_turnos)');
 v_definition := replace(v_definition,'order by trim(value)' || E'\n  loop','order by lower(trim(value))' || E'\n  loop');
 v_definition := replace(v_definition,'Los turnos permitidos son Semanal y Fin de semana','Los días permitidos son lunes, martes, miércoles, jueves, viernes, sábado, domingo, entre semana y fin de semana');
 if v_definition = v_original or position('''lunes''' in v_definition) = 0 or position('lower(trim(value))' in v_definition) = 0 then raise exception 'No se pudo adaptar configure_fefutin_branch_tournament a días'; end if;
 execute v_definition;
end;
$migration$;
create or replace function public.create_fefutin_tournament_day(p_tournament_id uuid, p_day text)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
 v_profile public.profiles%rowtype; v_tournament public.tournaments%rowtype;
 v_day text := lower(trim(coalesce(p_day, ''))); v_day_id uuid; v_category_count integer := 0;
begin
 select p.* into v_profile from public.profiles p where p.id = auth.uid() and p.deactivated_at is null;
 if not found or v_profile.role not in ('admin','directivo') or v_profile.approval_status <> 'aprobado' then raise exception 'Solo Admin o Directivo aprobado puede agregar días de competencia'; end if;
 if v_day not in ('lunes','martes','miércoles','jueves','viernes','sábado','domingo','entre semana','fin de semana') then raise exception 'El día seleccionado no es válido'; end if;
 select t.* into v_tournament from public.tournaments t where t.id = p_tournament_id and t.fefutin_branch_id is not null for update;
 if not found then raise exception 'No se encontró el torneo FEFUTIN seleccionado'; end if;
 if exists (select 1 from public.fefutin_tournament_turns tt where tt.tournament_id = p_tournament_id and tt.turno = v_day) then raise exception 'Ese día ya está configurado en esta rama'; end if;
 insert into public.fefutin_tournament_turns(tournament_id,turno,status) values(p_tournament_id,v_day,'inscripcion') returning id into v_day_id;
 if exists(select 1 from public.fefutin_tournament_categories tc join public.fefutin_tournament_turns sd on sd.id=tc.turn_id where sd.tournament_id=p_tournament_id) then
  insert into public.fefutin_tournament_categories(tournament_id,turn_id,category_id,format,status,settings)
  select p_tournament_id,v_day_id,src.category_id,src.format,'inscripcion',src.settings
  from (select distinct on(tc.category_id) tc.category_id,tc.format,tc.settings from public.fefutin_tournament_categories tc join public.fefutin_tournament_turns sd on sd.id=tc.turn_id where sd.tournament_id=p_tournament_id and sd.id<>v_day_id order by tc.category_id,sd.created_at,sd.id) src;
 else
  insert into public.fefutin_tournament_categories(tournament_id,turn_id,category_id,format,status,settings)
  select p_tournament_id,v_day_id,c.id,'league','inscripcion','{}'::jsonb from public.fefutin_categories c where c.branch_id=v_tournament.fefutin_branch_id and c.active=true order by c.sort_order,c.name;
 end if;
 get diagnostics v_category_count = row_count;
 if v_category_count=0 then raise exception 'La rama no tiene categorías activas para copiar al nuevo día'; end if;
 return jsonb_build_object('tournament_id',p_tournament_id,'day_id',v_day_id,'day',v_day,'category_count',v_category_count,'status','inscripcion');
end;
$function$;
revoke all on function public.create_fefutin_tournament_day(uuid,text) from public,anon;
grant execute on function public.create_fefutin_tournament_day(uuid,text) to authenticated;
commit;