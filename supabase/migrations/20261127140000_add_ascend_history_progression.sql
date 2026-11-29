create function progressive_overload.ascend_legacy_day_fingerprint(p_user_id uuid, p_workout_date date)
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select md5(coalesce(string_agg(to_jsonb(w)::text, E'\n' order by w.id), ''))
    from progressive_overload.workouts w
    where w.user_id = p_user_id
        and w.workout_date = p_workout_date
        and w.source is distinct from 'ascend';
$$;

create function progressive_overload.ascend_require_history_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.source = 'ascend'
        and not exists (
            select 1 from progressive_overload.ascend_sessions s
            where s.user_id = new.user_id and s.id = new.id
        )
        and exists (
            select 1
            from progressive_overload.workouts w
            where w.user_id = new.user_id
                and w.workout_date < current_date
                and w.source is distinct from 'ascend'
                and not exists (
                    select 1 from progressive_overload.ascend_sessions s
                    where s.user_id = w.user_id
                        and s.id = 'legacy:' || w.workout_date::text
                        and s.source = 'legacy'
                        and s.status = 'completed'
                        and s.source_fingerprint =
                            progressive_overload.ascend_legacy_day_fingerprint(w.user_id, w.workout_date)
                )
        ) then
        raise exception 'Review and finalize past workout history before starting a new session'
            using errcode = '55000';
    end if;
    return new;
end;
$$;

create trigger ascend_sessions_require_history_review
before insert on progressive_overload.ascend_sessions
for each row execute function progressive_overload.ascend_require_history_review();

create function progressive_overload.ascend_project_progression(p_include_unfinalized_past boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    current_user_id uuid := auth.uid();
    projection jsonb;
begin
    if current_user_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;

    with exercise_sessions as (
        select
            s.workout_date,
            s.id as session_key,
            s.started_at,
            s.completed_at,
            'ascend'::text as session_source,
            e.id as exercise_id,
            case when e.requires_weight then 'kg-reps' else 'reps' end as metric,
            sum(case when e.requires_weight then w.weight * w.reps else w.reps end) as volume,
            bool_or(e.requires_weight and w.weight is null) as has_missing_weight,
            g.goal_volume
        from progressive_overload.ascend_sessions s
        join progressive_overload.workouts w
            on w.user_id = s.user_id and w.session_id = s.id and w.source = 'ascend'
        join progressive_overload.exercises e
            on e.user_id = w.user_id and e.id = w.exercise_id
        left join progressive_overload.ascend_session_goals g
            on g.user_id = s.user_id and g.session_id = s.id and g.exercise_id = e.id
        where s.user_id = current_user_id and s.source = 'ascend' and s.status = 'completed'
        group by s.workout_date, s.id, s.started_at, s.completed_at, e.id, e.requires_weight, g.goal_volume

        union all

        select
            w.workout_date,
            'legacy:' || w.workout_date::text as session_key,
            null::timestamptz as started_at,
            null::timestamptz as completed_at,
            'legacy'::text as session_source,
            e.id as exercise_id,
            case when e.requires_weight then 'kg-reps' else 'reps' end as metric,
            sum(case when e.requires_weight then w.weight * w.reps else w.reps end) as volume,
            bool_or(e.requires_weight and w.weight is null) as has_missing_weight,
            null::numeric as goal_volume
        from progressive_overload.workouts w
        join progressive_overload.exercises e
            on e.user_id = w.user_id and e.id = w.exercise_id
        where w.user_id = current_user_id
            and w.source is distinct from 'ascend'
            and (
                (p_include_unfinalized_past and w.workout_date < current_date)
                or exists (
                    select 1
                    from progressive_overload.ascend_sessions s
                    where s.user_id = w.user_id
                        and s.id = 'legacy:' || w.workout_date::text
                        and s.source = 'legacy'
                        and s.status = 'completed'
                        and s.source_fingerprint =
                            progressive_overload.ascend_legacy_day_fingerprint(w.user_id, w.workout_date)
                )
            )
        group by w.workout_date, e.id, e.requires_weight
    ),
    scored_sessions as (
        select
            current_session.*,
            case
                when current_session.has_missing_weight then false
                when current_session.session_source = 'ascend' then
                    current_session.goal_volume is not null
                    and current_session.goal_volume > 0
                    and current_session.volume >= current_session.goal_volume
                else
                    coalesce(current_session.volume >= (
                        select previous_session.volume
                        from exercise_sessions previous_session
                        where previous_session.exercise_id = current_session.exercise_id
                            and previous_session.volume is not null
                            and not previous_session.has_missing_weight
                            and (
                                previous_session.workout_date < current_session.workout_date
                                or (
                                    current_session.session_source = 'ascend'
                                    and previous_session.session_source = 'ascend'
                                    and previous_session.workout_date = current_session.workout_date
                                    and previous_session.completed_at < current_session.started_at
                                )
                            )
                        order by
                            previous_session.workout_date desc,
                            previous_session.completed_at desc nulls first,
                            previous_session.session_key desc
                        limit 1
                    ) and (
                        select previous_session.volume
                        from exercise_sessions previous_session
                        where previous_session.exercise_id = current_session.exercise_id
                            and previous_session.volume is not null
                            and not previous_session.has_missing_weight
                            and (
                                previous_session.workout_date < current_session.workout_date
                                or (
                                    current_session.session_source = 'ascend'
                                    and previous_session.session_source = 'ascend'
                                    and previous_session.workout_date = current_session.workout_date
                                    and previous_session.completed_at < current_session.started_at
                                )
                            )
                        order by
                            previous_session.workout_date desc,
                            previous_session.completed_at desc nulls first,
                            previous_session.session_key desc
                        limit 1
                    ) > 0, false)
            end as goal_met
        from exercise_sessions current_session
    ),
    expected_events as (
        select
            'day:' || workout_date::text as event_key,
            workout_date,
            'training-day'::text as event_type,
            100 as amount,
            '{}'::jsonb as details
        from scored_sessions
        group by workout_date

        union all

        select
            'exercise-day:' || workout_date::text || ':' || exercise_id,
            workout_date,
            'goal-match'::text,
            25,
            jsonb_build_object('exerciseId', exercise_id)
        from scored_sessions
        where goal_met
        group by workout_date, exercise_id
    ),
    training_dates as (
        select workout_date, row_number() over (order by workout_date) as day_number
        from expected_events
        where event_type = 'training-day'
    ),
    match_dates as (
        select workout_date, row_number() over (order by workout_date, event_key) as match_number
        from expected_events
        where event_type = 'goal-match'
    ),
    achievements as (
        select 'first-workout'::text as achievement_key, min(workout_date) as earned_date
        from training_dates
        union all
        select 'ten-training-days', min(workout_date)
        from training_dates where day_number = 10
        union all
        select 'twenty-five-training-days', min(workout_date)
        from training_dates where day_number = 25
        union all
        select 'first-goal-match', min(workout_date)
        from match_dates
        union all
        select 'ten-goal-matches', min(workout_date)
        from match_dates where match_number = 10
    ),
    legacy_days as (
        select
            w.workout_date,
            count(*) as set_count,
            count(distinct w.exercise_id) as exercise_count,
            progressive_overload.ascend_legacy_day_fingerprint(current_user_id, w.workout_date) as fingerprint,
            exists (
                select 1 from progressive_overload.ascend_sessions s
                where s.user_id = current_user_id
                    and s.id = 'legacy:' || w.workout_date::text
                    and s.source = 'legacy'
                    and s.status = 'completed'
                    and s.source_fingerprint =
                        progressive_overload.ascend_legacy_day_fingerprint(current_user_id, w.workout_date)
            ) as is_finalized
        from progressive_overload.workouts w
        where w.user_id = current_user_id
            and w.source is distinct from 'ascend'
            and w.workout_date <= current_date
        group by w.workout_date
    )
    select jsonb_build_object(
        'xpTotal', coalesce((select sum(amount) from expected_events), 0),
        'projectedXp', coalesce((select sum(amount) from expected_events), 0),
        'trainingDays', (select count(*) from training_dates),
        'goalMatches', (select count(*) from match_dates),
        'invalidWeightedSessions', (select count(*) from scored_sessions where has_missing_weight),
        'achievements', coalesce((
            select jsonb_agg(jsonb_build_object('key', achievement_key, 'earnedDate', earned_date)
                order by earned_date, achievement_key)
            from achievements where earned_date is not null
        ), '[]'::jsonb),
        'events', coalesce((
            select jsonb_agg(jsonb_build_object(
                'event_key', event_key,
                'workout_date', workout_date,
                'event_type', event_type,
                'amount', amount,
                'details', details
            ) order by workout_date, event_key)
            from expected_events
        ), '[]'::jsonb),
        'activeXp', coalesce((
            select sum(amount) from progressive_overload.ascend_xp_events
            where user_id = current_user_id and is_active
        ), 0),
        'finalizedLegacyDays', (select count(*) from legacy_days where is_finalized),
        'pendingLegacyDays', coalesce((
            select jsonb_agg(jsonb_build_object(
                'date', workout_date,
                'fingerprint', fingerprint,
                'sets', set_count,
                'exercises', exercise_count
            ) order by workout_date)
            from legacy_days
            where not is_finalized and workout_date < current_date
        ), '[]'::jsonb),
        'unfinalizedTodaySets', coalesce((
            select count(*)
            from progressive_overload.workouts w
            where w.user_id = current_user_id
                and w.workout_date = current_date
                and w.source is distinct from 'ascend'
                and not exists (
                    select 1 from progressive_overload.ascend_sessions s
                    where s.user_id = current_user_id
                        and s.id = 'legacy:' || current_date::text
                        and s.source = 'legacy'
                        and s.status = 'completed'
                        and s.source_fingerprint =
                            progressive_overload.ascend_legacy_day_fingerprint(current_user_id, current_date)
                )
        ), 0),
        'todayLegacyDay', (
            select jsonb_build_object(
                'date', current_date,
                'fingerprint', progressive_overload.ascend_legacy_day_fingerprint(current_user_id, current_date),
                'sets', count(*)
            )
            from progressive_overload.workouts w
            where w.user_id = current_user_id
                and w.workout_date = current_date
                and w.source is distinct from 'ascend'
            having count(*) > 0
        )
    ) into projection;

    return projection;
end;
$$;

create function progressive_overload.ascend_preview_progression()
returns jsonb
language sql
security definer
set search_path = ''
as $$
    select progressive_overload.ascend_project_progression(true);
$$;

create function progressive_overload.ascend_finalize_legacy_days(p_days jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    current_user_id uuid := auth.uid();
    day_value jsonb;
    target_workout_date date;
    supplied_fingerprint text;
    expected_fingerprint text;
    projection jsonb;
begin
    if current_user_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;
    if jsonb_typeof(p_days) is distinct from 'array' then
        raise exception 'Legacy days must be an array' using errcode = '22023';
    end if;

    perform pg_advisory_xact_lock(hashtextextended(current_user_id::text, 0));

    if (select count(*) from jsonb_array_elements(p_days)) <>
        (select count(distinct value ->> 'date') from jsonb_array_elements(p_days)) then
        raise exception 'Legacy day list contains duplicate dates' using errcode = '22023';
    end if;
    if exists (
        select 1
        from progressive_overload.ascend_sessions s
        where s.user_id = current_user_id
            and s.source = 'legacy'
            and s.status = 'completed'
            and s.source_fingerprint is distinct from
                progressive_overload.ascend_legacy_day_fingerprint(s.user_id, s.workout_date)
            and not exists (
                select 1 from jsonb_array_elements(p_days) selected_day
                where selected_day ->> 'date' = s.workout_date::text
            )
    ) then
        raise exception 'Review all changed finalized days before recalculating progression'
            using errcode = '55000';
    end if;

    for day_value in select value from jsonb_array_elements(p_days)
    loop
        begin
            target_workout_date := (day_value ->> 'date')::date;
        exception when others then
            raise exception 'Legacy day has an invalid date' using errcode = '22023';
        end;
        supplied_fingerprint := day_value ->> 'fingerprint';
        if target_workout_date is null or target_workout_date > current_date
            or supplied_fingerprint is null or btrim(supplied_fingerprint) = '' then
            raise exception 'Legacy day confirmation is incomplete or in the future' using errcode = '22023';
        end if;
        expected_fingerprint :=
            progressive_overload.ascend_legacy_day_fingerprint(current_user_id, target_workout_date);
        if expected_fingerprint <> supplied_fingerprint or not exists (
            select 1 from progressive_overload.workouts w
            where w.user_id = current_user_id
                and w.workout_date = target_workout_date
                and w.source is distinct from 'ascend'
        ) then
            raise exception 'Workout history changed after preview; refresh and review again'
                using errcode = '40001';
        end if;

        insert into progressive_overload.ascend_sessions
            (user_id, id, workout_date, source, status, layout, source_fingerprint, completed_at)
        values (
            current_user_id, 'legacy:' || target_workout_date::text, target_workout_date,
            'legacy', 'completed', '[]'::jsonb, supplied_fingerprint, now()
        )
        on conflict (user_id, id) do update
            set status = 'completed',
                source_fingerprint = excluded.source_fingerprint,
                completed_at = coalesce(progressive_overload.ascend_sessions.completed_at, excluded.completed_at),
                revision = progressive_overload.ascend_sessions.revision + 1
            where progressive_overload.ascend_sessions.status <> 'completed'
                or progressive_overload.ascend_sessions.source_fingerprint is distinct from excluded.source_fingerprint;
    end loop;

    projection := progressive_overload.ascend_project_progression(false);

    insert into progressive_overload.ascend_xp_events
        (user_id, event_key, workout_date, event_type, amount, rules_version, source_key, details)
    select current_user_id,
        event ->> 'event_key',
        (event ->> 'workout_date')::date,
        event ->> 'event_type',
        (event ->> 'amount')::integer,
        'v1',
        'reconciliation:v1',
        event -> 'details'
    from jsonb_array_elements(coalesce(projection -> 'events', '[]'::jsonb)) event
    on conflict (user_id, event_key) do update
        set workout_date = excluded.workout_date,
            event_type = excluded.event_type,
            amount = excluded.amount,
            is_active = true,
            rules_version = excluded.rules_version,
            source_key = excluded.source_key,
            details = excluded.details;

    update progressive_overload.ascend_xp_events xp
    set is_active = false
    where xp.user_id = current_user_id and xp.is_active
        and not exists (
            select 1 from jsonb_array_elements(coalesce(projection -> 'events', '[]'::jsonb)) event
            where event ->> 'event_key' = xp.event_key
        );

    insert into progressive_overload.ascend_achievements
        (user_id, achievement_key, earned_date, rules_version, source_key)
    select current_user_id, achievement ->> 'key', (achievement ->> 'earnedDate')::date,
        'v1', 'reconciliation:v1'
    from jsonb_array_elements(coalesce(projection -> 'achievements', '[]'::jsonb)) achievement
    on conflict (user_id, achievement_key) do update
        set earned_date = excluded.earned_date,
            is_active = true,
            rules_version = excluded.rules_version,
            source_key = excluded.source_key;

    update progressive_overload.ascend_achievements achievement
    set is_active = false
    where achievement.user_id = current_user_id and achievement.is_active
        and not exists (
            select 1 from jsonb_array_elements(coalesce(projection -> 'achievements', '[]'::jsonb)) expected
            where expected ->> 'key' = achievement.achievement_key
        );

    return progressive_overload.ascend_project_progression(false);
end;
$$;

revoke all on function progressive_overload.ascend_legacy_day_fingerprint(uuid, date) from public, anon, authenticated;
revoke all on function progressive_overload.ascend_require_history_review() from public, anon, authenticated;
revoke all on function progressive_overload.ascend_project_progression(boolean) from public, anon, authenticated;
revoke all on function progressive_overload.ascend_preview_progression() from public, anon, authenticated;
revoke all on function progressive_overload.ascend_finalize_legacy_days(jsonb) from public, anon, authenticated;
grant execute on function progressive_overload.ascend_preview_progression() to authenticated;
grant execute on function progressive_overload.ascend_finalize_legacy_days(jsonb) to authenticated;
