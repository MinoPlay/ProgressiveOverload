alter table progressive_overload.ascend_sessions
    add column completion_xp_awarded integer check (completion_xp_awarded >= 0);

alter function progressive_overload.ascend_finish_session(text, integer)
    rename to ascend_finish_session_core;
revoke all on function progressive_overload.ascend_finish_session_core(text, integer)
    from public, anon, authenticated;

create function progressive_overload.ascend_finish_session(p_session_id text, p_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    current_user_id uuid := auth.uid();
    current_session progressive_overload.ascend_sessions%rowtype;
    active_before text[];
    awarded integer;
    snapshot jsonb;
begin
    if current_user_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(current_user_id::text, 0));
    select * into current_session
    from progressive_overload.ascend_sessions s
    where s.user_id = current_user_id and s.id = p_session_id and s.source = 'ascend'
    for update;
    if not found then
        raise exception 'Session not found' using errcode = 'P0002';
    end if;

    select coalesce(array_agg(event_key), array[]::text[]) into active_before
    from progressive_overload.ascend_xp_events
    where user_id = current_user_id and workout_date = current_session.workout_date and is_active;

    snapshot := progressive_overload.ascend_finish_session_core(p_session_id, p_revision);
    if current_session.status <> 'completed' then
        select coalesce(sum(amount), 0)::integer into awarded
        from progressive_overload.ascend_xp_events
        where user_id = current_user_id and workout_date = current_session.workout_date
            and is_active and not (event_key = any(active_before));

        update progressive_overload.ascend_sessions
        set completion_xp_awarded = awarded
        where user_id = current_user_id and id = p_session_id;
        snapshot := progressive_overload.ascend_get_session(p_session_id);
    end if;

    return snapshot;
end;
$$;

revoke all on function progressive_overload.ascend_finish_session(text, integer)
    from public, anon, authenticated;
grant execute on function progressive_overload.ascend_finish_session(text, integer) to authenticated;
