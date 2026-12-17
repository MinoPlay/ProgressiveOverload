create function progressive_overload.ascend_previous_baseline(
    p_exercise_id text,
    p_workout_date date,
    p_completed_before timestamptz,
    p_excluded_session_id text
)
returns table (
    baseline_date date,
    baseline_session_key text,
    baseline_volume numeric,
    invalid_weight boolean
)
language sql stable set search_path = ''
as $$
    select s.workout_date, s.id,
        sum(case when e.requires_weight
            then progressive_overload.ascend_weighted_set_volume(w.weight, w.reps)
            else w.reps end),
        bool_or(e.requires_weight and w.weight is null)
    from progressive_overload.ascend_sessions s
    join progressive_overload.workouts w
        on w.user_id = s.user_id and w.workout_date = s.workout_date
        and ((s.source = 'ascend' and w.session_id = s.id)
            or (s.source = 'legacy' and w.source is distinct from 'ascend'))
    join progressive_overload.exercises e
        on e.user_id = w.user_id and e.id = w.exercise_id
    where s.user_id = auth.uid() and e.id = p_exercise_id
        and s.status = 'completed'
        and (p_excluded_session_id is null or s.id <> p_excluded_session_id)
        and (s.workout_date < p_workout_date
            or (s.workout_date = p_workout_date and s.completed_at < p_completed_before))
    group by s.workout_date, s.completed_at, s.id
    order by s.workout_date desc, s.completed_at desc, s.id desc
    limit 1;
$$;

revoke all on function progressive_overload.ascend_previous_baseline(text, date, timestamptz, text)
    from public, anon, authenticated;

-- Keep both write paths' validation, cutoff and frozen-goal behavior unchanged.
do $$
declare
    target record;
    definition text;
    previous_query text;
begin
    for target in
        select * from (values
            ('progressive_overload.ascend_start_session(text,date,jsonb)'::regprocedure,
                'p_workout_date', 'current_session.started_at'),
            ('progressive_overload.ascend_update_session_layout(text,integer,jsonb)'::regprocedure,
                'current_session.workout_date', 'baseline_cutoff')
        ) as functions(signature, workout_date, cutoff)
    loop
        definition := pg_get_functiondef(target.signature);
        previous_query := substring(definition from
            '(?s)        select s\.workout_date, s\.id,.*?        limit 1;');
        if previous_query is null
            or position('ascend_weighted_set_volume' in previous_query) = 0
            or cardinality(string_to_array(definition, previous_query)) <> 2 then
            raise exception 'Unexpected baseline selection in %', target.signature;
        end if;
        execute replace(definition, previous_query, format(
            '        select b.baseline_date, b.baseline_session_key, b.baseline_volume, b.invalid_weight
        into baseline_date, baseline_key, baseline_volume, invalid_weight
        from progressive_overload.ascend_previous_baseline(
            exercise_row.id, %s, %s, p_session_id
        ) b;', target.workout_date, target.cutoff));
    end loop;
end;
$$;

create function progressive_overload.ascend_preview_baselines(p_exercise_ids text[], p_workout_date date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
    owner_id uuid := auth.uid();
    result jsonb;
begin
    if owner_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;
    if p_workout_date is null or p_exercise_ids is null or cardinality(p_exercise_ids) = 0
        or cardinality(p_exercise_ids) <> (select count(distinct id) from unnest(p_exercise_ids) ids(id)) then
        raise exception 'Date and distinct exercise IDs are required' using errcode = '22023';
    end if;
    if exists (
        select 1 from unnest(p_exercise_ids) ids(id)
        where not exists (
            select 1 from progressive_overload.exercises e
            where e.user_id = owner_id and e.id = ids.id
        )
    ) then
        raise exception 'Exercise not found' using errcode = 'P0002';
    end if;

    with baselines as materialized (
        select e.id as exercise_id, e.requires_weight, b.*
        from unnest(p_exercise_ids) ids(id)
        join progressive_overload.exercises e on e.user_id = owner_id and e.id = ids.id
        left join lateral progressive_overload.ascend_previous_baseline(
            e.id, p_workout_date, statement_timestamp(), null
        ) b on true
    )
    select jsonb_build_object(
        'invalid_weight', coalesce(bool_or(invalid_weight), false),
        'goals', jsonb_agg(jsonb_build_object(
            'exercise_id', exercise_id,
            'metric', case when baseline_volume is null or (requires_weight and baseline_volume = 0)
                then 'baseline' when requires_weight then 'kg-reps' else 'reps' end,
            'goal_volume', case when requires_weight and baseline_volume = 0 then null else baseline_volume end,
            'baseline_date', baseline_date,
            'baseline_session_key', baseline_session_key
        ) order by exercise_id)
    ) into result from baselines;
    if (result ->> 'invalid_weight')::boolean then
        raise exception 'Previous weighted session contains a set without weight' using errcode = '22023';
    end if;
    return result -> 'goals';
end;
$$;

revoke all on function progressive_overload.ascend_preview_baselines(text[], date)
    from public, anon, authenticated;
grant execute on function progressive_overload.ascend_preview_baselines(text[], date) to authenticated;
