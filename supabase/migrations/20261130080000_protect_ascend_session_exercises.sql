-- Coordinate catalog writes with session start/layout/finish's per-user lock.
create function progressive_overload.ascend_lock_exercise_writes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is not null then
        perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
    end if;
    return null;
end;
$$;

-- Take the lock before row locks, including INSERT ... ON CONFLICT DO UPDATE.
create trigger ascend_lock_exercise_writes
before update or delete on progressive_overload.exercises
for each statement execute function progressive_overload.ascend_lock_exercise_writes();

create function progressive_overload.ascend_protect_session_exercise()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'UPDATE' then
        if new.requires_weight is not distinct from old.requires_weight then
            return new;
        end if;
    end if;
    perform pg_advisory_xact_lock(hashtextextended(old.user_id::text, 0));
    if exists (
        select 1 from progressive_overload.ascend_sessions s
        where s.user_id = old.user_id and s.source = 'ascend'
            and s.status in ('active', 'review')
            and (
                exists (
                    select 1 from jsonb_array_elements(s.layout) groups(group_value)
                    where groups.group_value -> 'exerciseIds' ? old.id
                )
                or exists (
                    select 1 from progressive_overload.ascend_session_goals g
                    where g.user_id = s.user_id and g.session_id = s.id
                        and g.exercise_id = old.id
                )
            )
    ) then
        raise exception 'Finish the active session before deleting this exercise or changing its weight requirement.'
            using errcode = '55000';
    end if;
    if tg_op = 'DELETE' then return old; end if;
    return new;
end;
$$;

create trigger ascend_protect_session_exercise
before update or delete on progressive_overload.exercises
for each row execute function progressive_overload.ascend_protect_session_exercise();

-- Start validates before inserting; revalidate after acquiring the lock and
-- before its frozen goals are read, so a concurrent delete cannot slip through.
create function progressive_overload.ascend_lock_layout_exercises()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.source <> 'ascend' or new.status not in ('active', 'review') then
        return new;
    end if;
    perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
    if exists (
        select 1
        from jsonb_array_elements(new.layout) groups(group_value)
        cross join lateral jsonb_array_elements_text(groups.group_value -> 'exerciseIds') ids(id)
        where not exists (
            select 1 from progressive_overload.exercises e
            where e.user_id = new.user_id and e.id = ids.id
        )
    ) then
        raise exception 'Exercise not found' using errcode = 'P0002';
    end if;
    return new;
end;
$$;

create trigger ascend_lock_layout_exercises
before insert or update of layout on progressive_overload.ascend_sessions
for each row execute function progressive_overload.ascend_lock_layout_exercises();

revoke all on function progressive_overload.ascend_lock_exercise_writes()
    from public, anon, authenticated;
revoke all on function progressive_overload.ascend_protect_session_exercise()
    from public, anon, authenticated;
revoke all on function progressive_overload.ascend_lock_layout_exercises()
    from public, anon, authenticated;
