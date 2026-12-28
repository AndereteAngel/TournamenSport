do $$
declare
  v_def text;
  v_old text := $old$
  UPDATE public.fefutin_player_charges
  SET player_name_snapshot=trim(coalesce(v_last_name,'')||', '||coalesce(v_first_name,'')),
      category_label_snapshot=v_category_label,
      roster_player_id=NULL,
      updated_at=now()
  WHERE roster_player_id=p_roster_player_id;
$old$;
  v_new text := $new$
  -- Al eliminar un jugador, quitar cargos pendientes que nunca entraron en un pago.
  DELETE FROM public.fefutin_player_charges ch
  WHERE ch.roster_player_id=p_roster_player_id
    AND ch.status='pendiente'
    AND NOT EXISTS (
      SELECT 1
      FROM public.fefutin_payment_items pi
      WHERE pi.charge_id=ch.id
    );

  -- Conservar el historial de cargos pagados o asociados a movimientos de pago.
  UPDATE public.fefutin_player_charges
  SET player_name_snapshot=trim(coalesce(v_last_name,'')||', '||coalesce(v_first_name,'')),
      category_label_snapshot=v_category_label,
      roster_player_id=NULL,
      updated_at=now()
  WHERE roster_player_id=p_roster_player_id;
$new$;
begin
  select pg_get_functiondef('public.delete_fefutin_player(uuid)'::regprocedure)
    into v_def;

  if position(v_old in v_def)=0 then
    raise exception 'No se encontró el bloque esperado en delete_fefutin_player';
  end if;

  execute replace(v_def,v_old,v_new);
end
$$;
