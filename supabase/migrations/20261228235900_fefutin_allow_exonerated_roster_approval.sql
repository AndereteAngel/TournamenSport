-- Allow a player released without charge to complete roster approval.
-- Keep the payment guard for all other unpaid charge states.
create or replace function public.guard_fefutin_roster_approval_payment()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_charge_status text;
  v_exception_exists boolean;
begin
  if old.approval_status='pendiente' and new.approval_status='aprobado' then
    select ch.status into v_charge_status
    from public.fefutin_player_charges ch
    where ch.roster_player_id=new.id;

    select exists (
      select 1
      from public.fefutin_payment_exceptions ex
      join public.fefutin_player_charges ch on ch.id=ex.charge_id
      where ch.roster_player_id=new.id
    ) into v_exception_exists;

    if v_charge_status not in ('pagado','exonerado')
       and not coalesce(v_exception_exists,false) then
      new.approval_status := 'pendiente';
    end if;
  end if;

  return new;
end;
$function$;
