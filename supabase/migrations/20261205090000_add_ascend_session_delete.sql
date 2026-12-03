-- Discard an unfinished Ascend session together with the sets logged in it.
create function progressive_overload.ascend_delete_session(p_session_id text, p_revision integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    owner_id uuid := auth.uid();
    current_session progressive_overload.ascend_sessions%rowtype;
begin
    if owner_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    select * into current_session
    from progressive_overload.ascend_sessions
    where user_id = owner_id and id = p_session_id and source = 'ascend'
    for update;
    if not found then
        return;
    end if;
    if current_session.status not in ('active', 'review') then
        raise exception 'Only an unfinished session can be deleted' using errcode = '55000';
    end if;
    if p_revision is distinct from current_session.revision then
        raise exception 'Session changed; reload before deleting' using errcode = '40001';
    end if;

    delete from progressive_overload.workouts
    where user_id = owner_id and session_id = p_session_id and source = 'ascend';
    delete from progressive_overload.ascend_sessions
    where user_id = owner_id and id = p_session_id;
end;
$$;

revoke all on function progressive_overload.ascend_delete_session(text, integer) from public, anon;
grant execute on function progressive_overload.ascend_delete_session(text, integer) to authenticated;
