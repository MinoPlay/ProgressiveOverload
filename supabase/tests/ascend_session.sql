begin;

insert into auth.users (id) values
    ('11111111-1111-1111-1111-111111111111'),
    ('22222222-2222-2222-2222-222222222222');

insert into progressive_overload.exercises
    (user_id, id, name, equipment_type, muscle, requires_weight)
values
    ('11111111-1111-1111-1111-111111111111', 'press', 'Press', 'barbell', 'shoulders', true),
    ('11111111-1111-1111-1111-111111111111', 'pull', 'Pull', 'bodyweight', 'back', false),
    ('11111111-1111-1111-1111-111111111111', 'row', 'Row', 'barbell', 'back', true),
    ('22222222-2222-2222-2222-222222222222', 'other', 'Other', 'barbell', 'chest', true);

insert into progressive_overload.ascend_sessions
    (user_id, id, workout_date, source, status, source_fingerprint, completed_at)
values
    ('11111111-1111-1111-1111-111111111111', 'legacy:2026-01-01', '2026-01-01', 'legacy', 'completed', 'test', '2026-01-02T00:00:00Z');

insert into progressive_overload.workouts
    (user_id, id, exercise_id, workout_date, reps, weight, sequence)
values
    ('11111111-1111-1111-1111-111111111111', 'old-1', 'press', '2026-01-01', 5, 50, 1),
    ('11111111-1111-1111-1111-111111111111', 'old-2', 'press', '2026-01-01', 5, 50, 2);

select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
set local role authenticated;

do $$
declare
    snapshot jsonb;
    saved jsonb;
    retry jsonb;
begin
    perform progressive_overload.ascend_finalize_legacy_days(
        (progressive_overload.ascend_preview_progression() -> 'pendingLegacyDays')
    );
    snapshot := progressive_overload.ascend_start_session(
        'session-a', '2026-01-02',
        '[{"id":"pair","type":"superset","exerciseIds":["press","pull"]}]'::jsonb
    );
    if (snapshot #>> '{session,id}') <> 'session-a' then
        raise exception 'Start did not return the session';
    end if;
    if not exists (
        select 1
        from jsonb_array_elements(snapshot -> 'goals') goal
        where goal ->> 'exercise_id' = 'press'
          and (goal ->> 'goal_volume')::numeric = 500
    ) then
        raise exception 'Previous volume was not frozen';
    end if;
    if not exists (
        select 1
        from jsonb_array_elements(snapshot -> 'goals') goal
        where goal ->> 'exercise_id' = 'pull'
          and goal ->> 'metric' = 'baseline'
          and goal ->> 'goal_volume' is null
    ) then
        raise exception 'First exercise must establish a baseline';
    end if;
    if progressive_overload.ascend_start_session(
        'session-a', '2026-01-02',
        '[{"id":"pair","type":"superset","exerciseIds":["press","pull"]}]'::jsonb
    ) <> snapshot then
        raise exception 'Starting the same session twice was not idempotent';
    end if;

    saved := progressive_overload.ascend_log_set('session-a', 'pair', 'set-1', 'press', 5, 50, 1);
    retry := progressive_overload.ascend_log_set('session-a', 'pair', 'set-1', 'press', 5, 50, 1);
    if saved <> retry then
        raise exception 'Retry did not return the acknowledged set';
    end if;
    if (select count(*) from progressive_overload.workouts where id = 'set-1') <> 1 then
        raise exception 'Retry created a duplicate workout';
    end if;
    if not exists (
        select 1 from progressive_overload.workouts
        where id = 'set-1' and session_id = 'session-a' and source = 'ascend'
          and superset_group_id = 'session-a:pair'
          and superset_exercises = '["press","pull"]'::jsonb
    ) then
        raise exception 'Shared workout metadata was not preserved';
    end if;

    begin
        perform progressive_overload.ascend_log_set('session-a', 'pair', 'set-1', 'press', 6, 50, 1);
        raise exception 'Changed retry payload was accepted';
    exception when sqlstate '23505' then null;
    end;

    begin
        perform progressive_overload.ascend_log_set('session-a', 'pair', 'set-2', 'pull', 6, 20, 2);
        raise exception 'Bodyweight set accepted a weight';
    exception when sqlstate '22023' then null;
    end;

    begin
        perform progressive_overload.ascend_log_set('session-a', 'pair', 'set-2', 'pull', 6, null, 1);
        raise exception 'Stale session revision was accepted';
    exception when sqlstate '40001' then null;
    end;

    perform progressive_overload.ascend_log_set('session-a', 'pair', 'set-2', 'pull', 6, null, 2);

    snapshot := progressive_overload.ascend_get_session('session-a');
    if (snapshot #>> '{session,revision}')::integer <> 3
        or jsonb_array_length(snapshot -> 'workouts') <> 2 then
        raise exception 'Session resume did not return saved sets and revision';
    end if;

    perform progressive_overload.ascend_log_set('session-a', 'pair', 'set-3', 'press', 5, 50, 3);
    snapshot := progressive_overload.ascend_review_session('session-a', 4);
    if snapshot #>> '{session,status}' <> 'review' then
        raise exception 'Session did not enter review';
    end if;
    begin
        perform progressive_overload.ascend_log_set('session-a', 'pair', 'set-4', 'pull', 6, null, 5);
        raise exception 'Review session accepted new set';
    exception when sqlstate '55000' then null;
    end;
    snapshot := progressive_overload.ascend_finish_session('session-a', 5);
    if snapshot #>> '{session,status}' <> 'completed' then
        raise exception 'Session did not finish';
    end if;
    if (select sum(amount) from progressive_overload.ascend_xp_events where is_active) <> 225 then
        raise exception 'Finishing did not award one training day and one matched goal';
    end if;
    if not exists (
        select 1 from progressive_overload.ascend_achievements
        where achievement_key = 'first-goal-match' and earned_date = '2026-01-02'
    ) then
        raise exception 'Goal match achievement was not earned on the workout date';
    end if;
    perform progressive_overload.ascend_finish_session('session-a', 5);
    if (select sum(amount) from progressive_overload.ascend_xp_events where is_active) <> 225 then
        raise exception 'Finishing twice awarded XP twice';
    end if;

    snapshot := progressive_overload.ascend_start_session(
        'session-b', '2026-01-03',
        '[{"id":"press-group","type":"single","exerciseIds":["press"]}]'::jsonb
    );
    perform progressive_overload.ascend_log_set(
        'session-b', 'press-group', 'set-b1', 'press', 1, 50, 1
    );
    snapshot := progressive_overload.ascend_update_session_layout(
        'session-b', 2,
        '[{"id":"row-group","type":"single","exerciseIds":["row"]}]'::jsonb
    );
    if snapshot #>> '{session,status}' <> 'active'
        or (snapshot #>> '{session,revision}')::integer <> 3
        or jsonb_array_length(snapshot -> 'workouts') <> 1 then
        raise exception 'Layout edit did not preserve training and saved sets';
    end if;
    if not exists (
        select 1 from jsonb_array_elements(snapshot -> 'goals') goal
        where goal ->> 'exercise_id' = 'press'
          and (goal ->> 'goal_volume')::numeric = 500
    ) or not exists (
        select 1 from jsonb_array_elements(snapshot -> 'goals') goal
        where goal ->> 'exercise_id' = 'row'
          and goal ->> 'metric' = 'baseline'
    ) then
        raise exception 'Layout edit changed a frozen goal or omitted a new baseline';
    end if;
    if progressive_overload.ascend_update_session_layout(
        'session-b', 2,
        '[{"id":"row-group","type":"single","exerciseIds":["row"]}]'::jsonb
    ) <> snapshot then
        raise exception 'Retrying a lost layout acknowledgement was not idempotent';
    end if;
    begin
        perform progressive_overload.ascend_update_session_layout(
            'session-b', 1,
            '[{"id":"press-group","type":"single","exerciseIds":["press"]}]'::jsonb
        );
        raise exception 'Stale layout revision was accepted';
    exception when sqlstate '40001' then null;
    end;
end;
$$;

select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);

do $$
begin
    if exists (select 1 from progressive_overload.ascend_sessions where id = 'session-a') then
        raise exception 'Another user can read this session';
    end if;
    begin
        perform progressive_overload.ascend_get_session('session-a');
        raise exception 'Another user could resume this session';
    exception when sqlstate 'P0002' then null;
    end;
    begin
        perform progressive_overload.ascend_log_set('session-a', 'pair', 'set-3', 'press', 5, 50, 3);
        raise exception 'Another user could log a set';
    exception when sqlstate 'P0002' then null;
    end;
    begin
        perform progressive_overload.ascend_update_session_layout(
            'session-b', 3,
            '[{"id":"other-group","type":"single","exerciseIds":["other"]}]'::jsonb
        );
        raise exception 'Another user could edit a session layout';
    exception when sqlstate 'P0002' then null;
    end;
end;
$$;

rollback;
