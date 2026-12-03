create table progressive_overload.ascend_set_undos (
    user_id uuid not null references auth.users(id) on delete cascade,
    request_id text not null check (btrim(request_id) <> ''),
    session_id text not null,
    workout_id text not null,
    primary key (user_id, request_id),
    unique (user_id, workout_id),
    foreign key (user_id, session_id)
        references progressive_overload.ascend_sessions (user_id, id) on delete cascade
);

alter table progressive_overload.ascend_set_undos enable row level security;
create policy ascend_set_undos_owner_read on progressive_overload.ascend_set_undos
    for select to authenticated using (user_id = auth.uid());
revoke all on progressive_overload.ascend_set_undos from anon, authenticated;
grant select on progressive_overload.ascend_set_undos to authenticated;

create function progressive_overload.ascend_undo_set(
    p_session_id text,
    p_workout_id text,
    p_request_id text,
    p_revision integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    owner_id uuid := auth.uid();
    current_session progressive_overload.ascend_sessions%rowtype;
    receipt progressive_overload.ascend_set_undos%rowtype;
    latest_id text;
begin
    if owner_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;
    if p_request_id is null or btrim(p_request_id) = ''
        or p_workout_id is null or btrim(p_workout_id) = '' then
        raise exception 'Undo request and workout IDs are required' using errcode = '22023';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    select * into current_session
    from progressive_overload.ascend_sessions
    where user_id = owner_id and id = p_session_id and source = 'ascend'
    for update;
    if not found then
        raise exception 'Session not found' using errcode = 'P0002';
    end if;

    select * into receipt from progressive_overload.ascend_set_undos
    where user_id = owner_id and request_id = p_request_id;
    if found then
        if receipt.session_id <> p_session_id or receipt.workout_id <> p_workout_id then
            raise exception 'Undo request ID already exists with different details' using errcode = '23505';
        end if;
        return progressive_overload.ascend_get_session(p_session_id);
    end if;
    if current_session.status <> 'active' then
        raise exception 'Only an active session can undo sets' using errcode = '55000';
    end if;
    if p_revision is distinct from current_session.revision then
        raise exception 'Session changed; reload before undoing' using errcode = '40001';
    end if;
    select id into latest_id
    from progressive_overload.workouts
    where user_id = owner_id and session_id = p_session_id and source = 'ascend'
    order by sequence desc, id desc
    limit 1;
    if latest_id is distinct from p_workout_id then
        raise exception 'Only the most recently saved set can be undone' using errcode = '22023';
    end if;

    insert into progressive_overload.ascend_set_undos (user_id, request_id, session_id, workout_id)
    values (owner_id, p_request_id, p_session_id, p_workout_id);
    delete from progressive_overload.workouts
    where user_id = owner_id and session_id = p_session_id and id = p_workout_id and source = 'ascend';
    update progressive_overload.ascend_sessions set revision = revision + 1
    where user_id = owner_id and id = p_session_id;
    return progressive_overload.ascend_get_session(p_session_id);
end;
$$;

create or replace function progressive_overload.ascend_log_set(
    p_session_id text, p_group_id text, p_request_id text, p_exercise_id text,
    p_reps integer, p_weight numeric, p_revision integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then raise exception 'Authentication required' using errcode = '28000'; end if;
    perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
    if exists (
        select 1 from progressive_overload.ascend_set_undos
        where user_id = auth.uid() and workout_id = p_request_id
    ) then
        raise exception 'This set was undone; complete it again with a new request ID' using errcode = '22023';
    end if;
    return progressive_overload.ascend_log_set_core(
        p_session_id, p_group_id, p_request_id, p_exercise_id, p_reps, p_weight, p_revision
    );
end;
$$;

revoke all on function progressive_overload.ascend_undo_set(text, text, text, integer) from public, anon;
grant execute on function progressive_overload.ascend_undo_set(text, text, text, integer) to authenticated;
