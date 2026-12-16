drop function public.get_fefutin_pending_requests();

create function public.get_fefutin_pending_requests()
returns table (
  id uuid,
  username text,
  email text,
  requested_role text,
  created_at timestamptz,
  club_name text,
  headquarters_address text,
  logo_path text,
  selected_tournaments jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_role text;
begin
  select p.role into v_actor_role
  from public.profiles p
  where p.id = auth.uid()
    and p.approval_status = 'aprobado'
    and p.deactivated_at is null;

  if coalesce(v_actor_role, '') not in ('admin', 'directivo') then
    raise exception 'No tenés permisos para consultar solicitudes';
  end if;

  return query
  select
    p.id,
    p.username,
    p.email,
    p.requested_role,
    coalesce(c.created_at, p.created_at),
    c.name,
    c.headquarters_address,
    c.logo_path,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'title', t.nombre,
          'category_label',
            coalesce(
              nullif(category_names.label, ''),
              case when tr.expected_category_count is not null
                then tr.expected_category_count::text || ' categorías'
                else ''
              end
            )
        )
        order by t.nombre
      )
      from public.fefutin_turn_participation_requests tr
      join public.fefutin_torneos t on t.id = tr.tournament_id
      left join lateral (
        select string_agg(distinct cat.name, ', ' order by cat.name) as label
        from public.fefutin_tournament_category_clubs tcc
        join public.fefutin_tournament_categories tc
          on tc.id = tcc.tournament_category_id
        join public.fefutin_categories cat
          on cat.id = tc.category_id
        where tcc.participation_request_id = tr.id
      ) category_names on true
      where tr.club_id = c.id
    ), '[]'::jsonb)
  from public.profiles p
  left join public.fefutin_clubs c on c.referente_user_id = p.id
  where p.approval_status = 'pendiente'
    and p.requested_role in ('directivo', 'arbitro', 'referente')
  order by coalesce(c.created_at, p.created_at) asc;
end;
$$;

revoke all on function public.get_fefutin_pending_requests() from public, anon;
grant execute on function public.get_fefutin_pending_requests() to authenticated;