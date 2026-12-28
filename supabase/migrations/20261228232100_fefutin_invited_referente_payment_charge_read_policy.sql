
drop policy if exists fefutin_player_charges_read on public.fefutin_player_charges;
create policy fefutin_player_charges_read
on public.fefutin_player_charges
for select to authenticated
using (
  case
    when public.fefutin_is_operator_session()
      then exists (
        select 1 from public.fefutin_active_operator_for_club(fefutin_player_charges.club_id)
      )
    else exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.approval_status = 'aprobado'
        and p.deactivated_at is null
        and (
          p.role in ('admin','directivo')
          or (p.role = 'referente' and p.club_id = fefutin_player_charges.club_id)
        )
    )
  end
);
