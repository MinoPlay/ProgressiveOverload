create function progressive_overload.ascend_get_session(p_session_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    current_user_id uuid := auth.uid();
    current_session progressive_overload.ascend_sessions%rowtype;
begin
    if current_user_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;

    select * into current_session
    from progressive_overload.ascend_sessions s
    where s.user_id = current_user_id and s.id = p_session_id and s.source = 'ascend';
    if not found then
        raise exception 'Session not found' using errcode = 'P0002';
    end if;

    return jsonb_build_object(
        'session', to_jsonb(current_session) - 'user_id',
        'goals', coalesce((
            select jsonb_agg(to_jsonb(g) - 'user_id' order by g.exercise_id)
            from progressive_overload.ascend_session_goals g
            where g.user_id = current_user_id and g.session_id = p_session_id
        ), '[]'::jsonb),
        'workouts', coalesce((
            select jsonb_agg(to_jsonb(w) - 'user_id' order by w.sequence, w.id)
            from progressive_overload.workouts w
            where w.user_id = current_user_id and w.session_id = p_session_id and w.source = 'ascend'
        ), '[]'::jsonb)
    );
end;
$$;

create function progressive_overload.ascend_start_session(
    p_session_id text,
    p_workout_date date,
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
begin
    if current_user_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;
    if p_session_id is null or btrim(p_session_id) = '' or p_workout_date is null then
        raise exception 'Session ID and date are required' using errcode = '22023';
    end if;
    if jsonb_typeof(p_layout) is distinct from 'array' or jsonb_array_length(p_layout) = 0 then
        raise exception 'Session layout must contain at least one group' using errcode = '22023';
    end if;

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

    insert into progressive_overload.ascend_sessions
        (user_id, id, workout_date, source, layout)
    values
        (current_user_id, p_session_id, p_workout_date, 'ascend', p_layout)
    on conflict (user_id, id) do nothing;

    select * into current_session
    from progressive_overload.ascend_sessions s
    where s.user_id = current_user_id and s.id = p_session_id
    for update;

    if current_session.source <> 'ascend'
        or current_session.workout_date <> p_workout_date
        or current_session.layout <> p_layout then
        raise exception 'Session ID already exists with different details' using errcode = '23505';
    end if;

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
                s.workout_date < p_workout_date or
                (s.workout_date = p_workout_date and s.completed_at < current_session.started_at)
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

    return progressive_overload.ascend_get_session(p_session_id);
end;
$$;

create function progressive_overload.ascend_log_set(
    p_session_id text,
    p_group_id text,
    p_request_id text,
    p_exercise_id text,
    p_reps integer,
    p_weight numeric,
    p_revision integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    current_user_id uuid := auth.uid();
    current_session progressive_overload.ascend_sessions%rowtype;
    existing_workout progressive_overload.workouts%rowtype;
    saved_workout progressive_overload.workouts%rowtype;
    group_value jsonb;
    exercise_requires_weight boolean;
    superset_id text;
    superset_exercises jsonb;
    next_sequence integer;
begin
    if current_user_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;
    if p_request_id is null or btrim(p_request_id) = '' then
        raise exception 'Set request ID is required' using errcode = '22023';
    end if;

    select * into current_session
    from progressive_overload.ascend_sessions s
    where s.user_id = current_user_id and s.id = p_session_id and s.source = 'ascend'
    for update;
    if not found then
        raise exception 'Session not found' using errcode = 'P0002';
    end if;

    select value into group_value
    from jsonb_array_elements(current_session.layout)
    where value ->> 'id' = p_group_id;
    if group_value is null or not (group_value -> 'exerciseIds' ? p_exercise_id) then
        raise exception 'Exercise is not in this session group' using errcode = '22023';
    end if;
    if group_value ->> 'type' = 'superset' then
        superset_id := p_session_id || ':' || p_group_id;
        superset_exercises := group_value -> 'exerciseIds';
    end if;

    select * into existing_workout
    from progressive_overload.workouts w
    where w.user_id = current_user_id and w.id = p_request_id;
    if found then
        if existing_workout.source is distinct from 'ascend'
            or existing_workout.session_id is distinct from p_session_id
            or existing_workout.exercise_id is distinct from p_exercise_id
            or existing_workout.reps is distinct from p_reps
            or existing_workout.weight is distinct from p_weight
            or existing_workout.superset_group_id is distinct from superset_id
            or existing_workout.superset_exercises is distinct from superset_exercises then
            raise exception 'Set request ID already exists with different details' using errcode = '23505';
        end if;
        return jsonb_build_object(
            'workout', to_jsonb(existing_workout) - 'user_id',
            'revision', current_session.revision
        );
    end if;

    if current_session.status <> 'active' then
        raise exception 'Only an active session can accept sets' using errcode = '55000';
    end if;
    if p_revision is distinct from current_session.revision then
        raise exception 'Session changed; reload before logging' using errcode = '40001';
    end if;
    select e.requires_weight into exercise_requires_weight
    from progressive_overload.exercises e
    where e.user_id = current_user_id and e.id = p_exercise_id;
    if not found then
        raise exception 'Exercise not found' using errcode = 'P0002';
    end if;
    if p_reps is null or p_reps < 1 or p_reps > 999
        or (exercise_requires_weight and (p_weight is null or p_weight < 0 or p_weight > 9999))
        or (not exercise_requires_weight and p_weight is not null) then
        raise exception 'Invalid reps or weight for this exercise' using errcode = '22023';
    end if;

    select coalesce(max(w.sequence), 0) + 1 into next_sequence
    from progressive_overload.workouts w
    where w.user_id = current_user_id and w.workout_date = current_session.workout_date;

    insert into progressive_overload.workouts
        (user_id, id, exercise_id, workout_date, reps, weight, sequence,
         session_id, superset_group_id, superset_exercises, source)
    values
        (current_user_id, p_request_id, p_exercise_id, current_session.workout_date,
         p_reps, p_weight, next_sequence, p_session_id, superset_id, superset_exercises, 'ascend')
    returning * into saved_workout;

    update progressive_overload.ascend_sessions
    set revision = revision + 1
    where user_id = current_user_id and id = p_session_id
    returning * into current_session;

    return jsonb_build_object(
        'workout', to_jsonb(saved_workout) - 'user_id',
        'revision', current_session.revision
    );
end;
$$;

create function progressive_overload.ascend_review_session(p_session_id text, p_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    current_user_id uuid := auth.uid();
    current_session progressive_overload.ascend_sessions%rowtype;
begin
    if current_user_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;
    select * into current_session
    from progressive_overload.ascend_sessions s
    where s.user_id = current_user_id and s.id = p_session_id and s.source = 'ascend'
    for update;
    if not found then
        raise exception 'Session not found' using errcode = 'P0002';
    end if;
    if current_session.status = 'review' and p_revision = current_session.revision - 1 then
        return progressive_overload.ascend_get_session(p_session_id);
    end if;
    if current_session.status <> 'active' then
        raise exception 'Only an active session can be reviewed' using errcode = '55000';
    end if;
    if p_revision is distinct from current_session.revision then
        raise exception 'Session changed; reload before review' using errcode = '40001';
    end if;
    update progressive_overload.ascend_sessions
    set status = 'review', revision = revision + 1
    where user_id = current_user_id and id = p_session_id;
    return progressive_overload.ascend_get_session(p_session_id);
end;
$$;

create function progressive_overload.ascend_return_to_training(p_session_id text, p_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    current_user_id uuid := auth.uid();
    current_session progressive_overload.ascend_sessions%rowtype;
begin
    if current_user_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;
    select * into current_session
    from progressive_overload.ascend_sessions s
    where s.user_id = current_user_id and s.id = p_session_id and s.source = 'ascend'
    for update;
    if not found then
        raise exception 'Session not found' using errcode = 'P0002';
    end if;
    if current_session.status = 'active' and p_revision = current_session.revision - 1 then
        return progressive_overload.ascend_get_session(p_session_id);
    end if;
    if current_session.status <> 'review' then
        raise exception 'Only a session in review can return to training' using errcode = '55000';
    end if;
    if p_revision is distinct from current_session.revision then
        raise exception 'Session changed; reload before returning' using errcode = '40001';
    end if;
    update progressive_overload.ascend_sessions
    set status = 'active', revision = revision + 1
    where user_id = current_user_id and id = p_session_id;
    return progressive_overload.ascend_get_session(p_session_id);
end;
$$;

create function progressive_overload.ascend_finish_session(p_session_id text, p_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    current_user_id uuid := auth.uid();
    current_session progressive_overload.ascend_sessions%rowtype;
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
    if current_session.status = 'completed' and p_revision = current_session.revision - 1 then
        return progressive_overload.ascend_get_session(p_session_id);
    end if;
    if current_session.status <> 'review' then
        raise exception 'Session must be reviewed before finishing' using errcode = '55000';
    end if;
    if p_revision is distinct from current_session.revision then
        raise exception 'Session changed; reload before finishing' using errcode = '40001';
    end if;

    update progressive_overload.ascend_sessions
    set status = 'completed', completed_at = now(), revision = revision + 1
    where user_id = current_user_id and id = p_session_id;

    if exists (
        select 1 from progressive_overload.workouts w
        where w.user_id = current_user_id and w.session_id = p_session_id and w.source = 'ascend'
    ) then
        insert into progressive_overload.ascend_xp_events
            (user_id, event_key, workout_date, event_type, amount, rules_version, source_key)
        values
            (current_user_id, 'day:' || current_session.workout_date::text,
             current_session.workout_date, 'training-day', 100, 'v1', p_session_id)
        on conflict (user_id, event_key) do update
            set is_active = true, amount = excluded.amount, rules_version = excluded.rules_version;

        insert into progressive_overload.ascend_xp_events
            (user_id, event_key, workout_date, event_type, amount, rules_version, source_key, details)
        select current_user_id,
            'exercise-day:' || current_session.workout_date::text || ':' || g.exercise_id,
            current_session.workout_date, 'goal-match', 25, 'v1', p_session_id,
            jsonb_build_object('exerciseId', g.exercise_id)
        from progressive_overload.ascend_session_goals g
        join progressive_overload.workouts w
            on w.user_id = g.user_id and w.session_id = g.session_id
            and w.exercise_id = g.exercise_id and w.source = 'ascend'
        where g.user_id = current_user_id and g.session_id = p_session_id
            and g.goal_volume is not null
        group by g.exercise_id, g.metric, g.goal_volume
        having sum(case when g.metric = 'reps' then w.reps else w.reps * w.weight end) >= g.goal_volume
        on conflict (user_id, event_key) do update
            set is_active = true, amount = excluded.amount, rules_version = excluded.rules_version;

        insert into progressive_overload.ascend_achievements
            (user_id, achievement_key, earned_date, rules_version, source_key)
        select current_user_id, milestones.achievement_key, milestones.earned_date, 'v1', p_session_id
        from (
            select 'first-workout' as achievement_key, min(workout_date) as earned_date
            from progressive_overload.ascend_xp_events
            where user_id = current_user_id and is_active and event_type = 'training-day'
            union all
            select 'first-goal-match', min(workout_date)
            from progressive_overload.ascend_xp_events
            where user_id = current_user_id and is_active and event_type = 'goal-match'
            union all
            select 'ten-training-days', max(workout_date)
            from (
                select workout_date from progressive_overload.ascend_xp_events
                where user_id = current_user_id and is_active and event_type = 'training-day'
                order by workout_date, event_key limit 10
            ) first_ten_days
            having count(*) = 10
            union all
            select 'twenty-five-training-days', max(workout_date)
            from (
                select workout_date from progressive_overload.ascend_xp_events
                where user_id = current_user_id and is_active and event_type = 'training-day'
                order by workout_date, event_key limit 25
            ) first_twenty_five_days
            having count(*) = 25
            union all
            select 'ten-goal-matches', max(workout_date)
            from (
                select workout_date from progressive_overload.ascend_xp_events
                where user_id = current_user_id and is_active and event_type = 'goal-match'
                order by workout_date, event_key limit 10
            ) first_ten_matches
            having count(*) = 10
        ) milestones
        where milestones.earned_date is not null
        on conflict (user_id, achievement_key) do update
            set earned_date = excluded.earned_date, is_active = true, rules_version = excluded.rules_version;
    end if;

    return progressive_overload.ascend_get_session(p_session_id);
end;
$$;

revoke all on function progressive_overload.ascend_get_session(text) from public, anon, authenticated;
revoke all on function progressive_overload.ascend_start_session(text, date, jsonb) from public, anon, authenticated;
revoke all on function progressive_overload.ascend_log_set(text, text, text, text, integer, numeric, integer) from public, anon, authenticated;
revoke all on function progressive_overload.ascend_review_session(text, integer) from public, anon, authenticated;
revoke all on function progressive_overload.ascend_return_to_training(text, integer) from public, anon, authenticated;
revoke all on function progressive_overload.ascend_finish_session(text, integer) from public, anon, authenticated;
grant execute on function progressive_overload.ascend_get_session(text) to authenticated;
grant execute on function progressive_overload.ascend_start_session(text, date, jsonb) to authenticated;
grant execute on function progressive_overload.ascend_log_set(text, text, text, text, integer, numeric, integer) to authenticated;
grant execute on function progressive_overload.ascend_review_session(text, integer) to authenticated;
grant execute on function progressive_overload.ascend_return_to_training(text, integer) to authenticated;
grant execute on function progressive_overload.ascend_finish_session(text, integer) to authenticated;
