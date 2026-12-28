-- Actualiza el cargo vigente de jugadores para la campaña de verano.
-- Los cargos ya pagados conservan su concepto y monto histórico.
update public.fefutin_payment_concepts
set
  name = 'Inscripción de verano',
  amount = 15000,
  updated_at = now()
where code = 'FICHAJE_JUGADOR'
  and is_active = true;

-- Solo se ajustan cargos pendientes que todavía no fueron abonados.
update public.fefutin_player_charges
set
  concept_name = 'Inscripción de verano',
  amount = 15000,
  updated_at = now()
where concept_code = 'FICHAJE_JUGADOR'
  and status = 'pendiente';
