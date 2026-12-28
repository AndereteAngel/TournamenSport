revoke all on function public.fefutin_is_operator_session() from public, anon;
grant execute on function public.fefutin_is_operator_session() to authenticated;
revoke all on function private.can_read_fefutin_club_document(text) from public, anon;
grant execute on function private.can_read_fefutin_club_document(text) to authenticated;
revoke all on function private.can_read_fefutin_player_dni(text) from public, anon;
grant execute on function private.can_read_fefutin_player_dni(text) to authenticated;
revoke all on function private.can_read_fefutin_player_photo(text) from public, anon;
grant execute on function private.can_read_fefutin_player_photo(text) to authenticated;