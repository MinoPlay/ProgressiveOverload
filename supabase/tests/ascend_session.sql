begin;

insert into auth.users (id) values
    ('11111111-1111-1111-1111-111111111111'),
    ('22222222-2222-2222-2222-222222222222');

-- Exercise the backwards-compatible session and immutable v1 receipt path.
insert into progressive_overload.ascend_progression_state (user_id, rules_version)
values ('11111111-1111-1111-1111-111111111111', 'v1');

insert into progressive_overload.exercises
    (user_id, id, name, equipment_type, muscle, requires_weight)
values
    ('11111111-1111-1111-1111-111111111111', 'press', 'Press', 'barbell', 'shoulders', true),
    ('11111111-1111-1111-1111-111111111111', 'pull', 'Pull', 'bodyweight', 'back', false),
    ('11111111-1111-1111-1111-111111111111', 'row', 'Row', 'barbell', 'back', true),
    ('11111111-1111-1111-1111-111111111111', 'curl', 'Curl', 'barbell', 'biceps', true),
    ('22222222-2222-2222-2222-222222222222', 'other', 'Other', 'barbell', 'chest', true);

insert into progressive_overload.ascend_sessions
    (user_id, id, workout_date, source, status, source_fingerprint, completed_at)
values
    ('11111111-1111-1111-1111-111111111111', 'legacy:2026-01-01', '2026-01-01', 'legacy', 'completed', 'test', '2026-01-02T00:00:00Z');

insert into progressive_overload.ascend_sessions
    (user_id, id, workout_date, source, status, revision, completed_at)
values
    ('11111111-1111-1111-1111-111111111111', 'older-session', '2025-12-31', 'ascend', 'completed', 2, '2025-12-31T12:00:00Z');

insert into progressive_overload.ascend_xp_events
    (user_id, event_key, workout_date, event_type, amount, is_active, rules_version, source_key)
values
    ('11111111-1111-1111-1111-111111111111', 'day:2026-01-04', '2026-01-04', 'training-day', 100, false, 'v1', 'reconciliation:v1'),
    ('11111111-1111-1111-1111-111111111111', 'exercise-day:2026-01-04:press', '2026-01-04', 'goal-match', 25, false, 'v1', 'reconciliation:v1');

insert into progressive_overload.workouts
    (user_id, id, exercise_id, workout_date, reps, weight, sequence)
values
    ('11111111-1111-1111-1111-111111111111', 'old-1', 'press', '2026-01-01', 5, 50, 1),
    ('11111111-1111-1111-1111-111111111111', 'old-2', 'press', '2026-01-01', 5, 50, 2),
    ('11111111-1111-1111-1111-111111111111', 'old-3', 'curl', '2026-01-01', 10, 10, 3);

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
    snapshot := progressive_overload.ascend_finish_session('older-session', 1);
    if snapshot #> '{session,completion_xp_awarded}' is distinct from 'null'::jsonb then
        raise exception 'An older completion must retain an unknown receipt on retry';
    end if;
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
    begin
        perform progressive_overload.ascend_finish_session_core('session-a', 5);
        raise exception 'A caller could bypass completion receipt recording';
    exception when insufficient_privilege then null;
    end;
    begin
        perform progressive_overload.ascend_finish_session('session-a', 4);
        raise exception 'A stale finish revision was accepted';
    exception when sqlstate '40001' then null;
    end;
    snapshot := progressive_overload.ascend_finish_session('session-a', 5);
    if snapshot #>> '{session,status}' <> 'completed' then
        raise exception 'Session did not finish';
    end if;
    if (snapshot #>> '{session,completion_xp_awarded}')::integer is distinct from 125 then
        raise exception 'Completion receipt did not record the new day and goal awards';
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
    retry := progressive_overload.ascend_finish_session('session-a', 5);
    if retry #>> '{session,completion_xp_awarded}' is distinct from '125' then
        raise exception 'Retry did not preserve the original completion receipt';
    end if;
    if (select sum(amount) from progressive_overload.ascend_xp_events where is_active) <> 225 then
        raise exception 'Finishing twice awarded XP twice';
    end if;

    perform progressive_overload.ascend_start_session(
        'session-same-day', '2026-01-02',
        '[{"id":"press-group","type":"single","exerciseIds":["press"]}]'::jsonb
    );
    perform progressive_overload.ascend_log_set('session-same-day', 'press-group', 'same-1', 'press', 5, 50, 1);
    perform progressive_overload.ascend_log_set('session-same-day', 'press-group', 'same-2', 'press', 5, 50, 2);
    perform progressive_overload.ascend_review_session('session-same-day', 3);
    snapshot := progressive_overload.ascend_finish_session('session-same-day', 4);
    if (snapshot #>> '{session,completion_xp_awarded}')::integer is distinct from 0 then
        raise exception 'A fully capped same-day session must receive a zero receipt';
    end if;

    perform progressive_overload.ascend_start_session(
        'session-new-goal', '2026-01-02',
        '[{"id":"curl-group","type":"single","exerciseIds":["curl"]}]'::jsonb
    );
    perform progressive_overload.ascend_log_set('session-new-goal', 'curl-group', 'curl-1', 'curl', 10, 10, 1);
    perform progressive_overload.ascend_review_session('session-new-goal', 2);
    snapshot := progressive_overload.ascend_finish_session('session-new-goal', 3);
    if (snapshot #>> '{session,completion_xp_awarded}')::integer is distinct from 25 then
        raise exception 'A new same-day goal must be credited without a second day award';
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

    perform progressive_overload.ascend_review_session('session-b', 3);
    snapshot := progressive_overload.ascend_finish_session('session-b', 4);
    if (snapshot #>> '{session,completion_xp_awarded}')::integer is distinct from 100 then
        raise exception 'An unmatched session must receive only the training day award';
    end if;

    perform progressive_overload.ascend_start_session(
        'session-reactivated', '2026-01-04',
        '[{"id":"press-group","type":"single","exerciseIds":["press"]}]'::jsonb
    );
    perform progressive_overload.ascend_log_set('session-reactivated', 'press-group', 'reactivated-1', 'press', 1, 50, 1);
    perform progressive_overload.ascend_review_session('session-reactivated', 2);
    snapshot := progressive_overload.ascend_finish_session('session-reactivated', 3);
    if (snapshot #>> '{session,completion_xp_awarded}')::integer is distinct from 125 then
        raise exception 'Reactivated day and goal awards must count toward this completion';
    end if;
    if not exists (
        select 1 from progressive_overload.ascend_xp_events
        where event_key = 'day:2026-01-04' and is_active and source_key = 'reconciliation:v1'
    ) then
        raise exception 'The reactivated event must preserve its existing reconciliation source';
    end if;
    retry := progressive_overload.ascend_finish_session('session-reactivated', 3);
    if retry #>> '{session,completion_xp_awarded}' is distinct from '125' then
        raise exception 'Retry changed the reactivated awards receipt';
    end if;

    perform progressive_overload.ascend_start_session(
        'session-empty', '2026-01-05',
        '[{"id":"press-group","type":"single","exerciseIds":["press"]}]'::jsonb
    );
    perform progressive_overload.ascend_review_session('session-empty', 1);
    snapshot := progressive_overload.ascend_finish_session('session-empty', 2);
    if (snapshot #>> '{session,completion_xp_awarded}')::integer is distinct from 0 then
        raise exception 'An empty session must receive a zero receipt';
    end if;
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
        perform progressive_overload.ascend_finish_session('session-a', 5);
        raise exception 'Another user could retrieve a completion receipt';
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
