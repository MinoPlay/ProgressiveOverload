create function progressive_overload.ascend_update_session_layout(
    p_session_id text,
    p_revision integer,
    p_layout jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    current_user_id uuid := auth.uid();
    current_session progressive_overload.ascend_sessions%rowtype;
    exercise_row progressive_overload.exercises%rowtype;
    group_value jsonb;
    exercise_value jsonb;
    group_id text;
    group_type text;
    exercise_id text;
    seen_groups text[] := array[]::text[];
    baseline_date date;
    baseline_key text;
    baseline_volume numeric;
    invalid_weight boolean;
    baseline_cutoff timestamptz;
begin
    if current_user_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;
    if p_session_id is null or btrim(p_session_id) = ''
        or p_revision is null or p_revision < 1 then
        raise exception 'Session ID and revision are required' using errcode = '22023';
    end if;
    if jsonb_typeof(p_layout) is distinct from 'array'
        or jsonb_array_length(p_layout) = 0 then
        raise exception 'Session layout must contain at least one group' using errcode = '22023';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(current_user_id::text, 0));
    select * into current_session
    from progressive_overload.ascend_sessions s
    where s.user_id = current_user_id and s.id = p_session_id and s.source = 'ascend'
    for update;
    if not found then
        raise exception 'Session not found' using errcode = 'P0002';
    end if;
    if p_revision = current_session.revision - 1
        and current_session.layout = p_layout
        and current_session.status = 'active' then
        return progressive_overload.ascend_get_session(p_session_id);
    end if;
    if p_revision is distinct from current_session.revision then
        raise exception 'Session changed; reload before editing' using errcode = '40001';
    end if;
    if current_session.status not in ('active', 'review') then
        raise exception 'Only an unfinished session can be edited' using errcode = '55000';
    end if;
    if current_session.layout = p_layout then
        return progressive_overload.ascend_get_session(p_session_id);
    end if;
    baseline_cutoff := clock_timestamp();

    for group_value in select value from jsonb_array_elements(p_layout)
    loop
        group_id := group_value ->> 'id';
        group_type := group_value ->> 'type';
        if jsonb_typeof(group_value) is distinct from 'object'
            or group_id is null or btrim(group_id) = ''
            or group_id = any(seen_groups)
            or group_type not in ('single', 'superset')
            or group_type is null
            or jsonb_typeof(group_value -> 'exerciseIds') is distinct from 'array' then
            raise exception 'Invalid session group' using errcode = '22023';
        end if;
        if jsonb_array_length(group_value -> 'exerciseIds') <>
            (case group_type when 'single' then 1 else 2 end) then
            raise exception 'Invalid number of exercises in group' using errcode = '22023';
        end if;
        if group_type = 'superset'
            and group_value -> 'exerciseIds' ->> 0 = group_value -> 'exerciseIds' ->> 1 then
            raise exception 'Superset exercises must be different' using errcode = '22023';
        end if;
        seen_groups := array_append(seen_groups, group_id);
        for exercise_value in select value from jsonb_array_elements(group_value -> 'exerciseIds')
        loop
            if jsonb_typeof(exercise_value) is distinct from 'string' then
                raise exception 'Invalid exercise ID' using errcode = '22023';
            end if;
            exercise_id := exercise_value #>> '{}';
            if not exists (
                select 1 from progressive_overload.exercises e
                where e.user_id = current_user_id and e.id = exercise_id
            ) then
                raise exception 'Exercise not found' using errcode = 'P0002';
            end if;
        end loop;
    end loop;

    for exercise_row in
        select distinct e.*
        from jsonb_array_elements(p_layout) groups(group_value)
        cross join lateral jsonb_array_elements_text(groups.group_value -> 'exerciseIds') ids(id)
        join progressive_overload.exercises e
            on e.user_id = current_user_id and e.id = ids.id
    loop
        if exists (
            select 1 from progressive_overload.ascend_session_goals g
            where g.user_id = current_user_id and g.session_id = p_session_id
                and g.exercise_id = exercise_row.id
        ) then
            continue;
        end if;

        baseline_date := null;
        baseline_key := null;
        baseline_volume := null;
        invalid_weight := false;

        select s.workout_date, s.id,
            case when exercise_row.requires_weight
                then sum(w.weight * w.reps)
                else sum(w.reps)
            end,
            bool_or(exercise_row.requires_weight and w.weight is null)
        into baseline_date, baseline_key, baseline_volume, invalid_weight
        from progressive_overload.ascend_sessions s
        join progressive_overload.workouts w
            on w.user_id = s.user_id
            and w.exercise_id = exercise_row.id
            and w.workout_date = s.workout_date
            and (
                (s.source = 'ascend' and w.session_id = s.id) or
                (s.source = 'legacy' and w.source is distinct from 'ascend')
            )
        where s.user_id = current_user_id
            and s.status = 'completed'
            and s.id <> p_session_id
            and (
                s.workout_date < current_session.workout_date or
                (s.workout_date = current_session.workout_date
                    and s.completed_at < baseline_cutoff)
            )
        group by s.workout_date, s.completed_at, s.id
        order by s.workout_date desc, s.completed_at desc, s.id desc
        limit 1;

        if invalid_weight then
            raise exception 'Previous weighted session contains a set without weight' using errcode = '22023';
        end if;

        insert into progressive_overload.ascend_session_goals
            (user_id, session_id, exercise_id, metric, goal_volume, baseline_date, baseline_session_key)
        values
            (
                current_user_id, p_session_id, exercise_row.id,
                case
                    when baseline_volume is null or (exercise_row.requires_weight and baseline_volume = 0)
                        then 'baseline'
                    when exercise_row.requires_weight then 'kg-reps'
                    else 'reps'
                end,
                case when exercise_row.requires_weight and baseline_volume = 0 then null else baseline_volume end,
                baseline_date,
                baseline_key
            );
    end loop;

    update progressive_overload.ascend_sessions
    set layout = p_layout, status = 'active', revision = revision + 1
    where user_id = current_user_id and id = p_session_id;

    return progressive_overload.ascend_get_session(p_session_id);
end;
$$;

revoke all on function progressive_overload.ascend_update_session_layout(text, integer, jsonb)
    from public, anon, authenticated;
grant execute on function progressive_overload.ascend_update_session_layout(text, integer, jsonb)
    to authenticated;
