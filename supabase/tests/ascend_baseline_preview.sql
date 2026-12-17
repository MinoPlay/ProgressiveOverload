begin;

insert into auth.users (id) values
    ('88888888-8888-4888-8888-888888888888'),
    ('99999999-9999-4999-8999-999999999999');

insert into progressive_overload.exercises
    (user_id, id, name, equipment_type, muscle, requires_weight)
values
    ('88888888-8888-4888-8888-888888888888', 'push', 'Push-ups', 'bodyweight', 'chest', false),
    ('88888888-8888-4888-8888-888888888888', 'press', 'Press', 'barbell', 'chest', true),
    ('88888888-8888-4888-8888-888888888888', 'zero', 'Mixed zero weight', 'barbell', 'chest', true),
    ('88888888-8888-4888-8888-888888888888', 'same', 'Same day', 'bodyweight', 'chest', false),
    ('88888888-8888-4888-8888-888888888888', 'new', 'No history', 'bodyweight', 'legs', false),
    ('88888888-8888-4888-8888-888888888888', 'future', 'Future only', 'bodyweight', 'chest', false),
    ('88888888-8888-4888-8888-888888888888', 'unreviewed', 'Unfinished legacy day', 'bodyweight', 'chest', false),
    ('88888888-8888-4888-8888-888888888888', 'bad', 'Missing weight', 'barbell', 'chest', true),
    ('99999999-9999-4999-8999-999999999999', 'other', 'Other user', 'barbell', 'chest', true);

insert into progressive_overload.ascend_sessions
    (user_id, id, workout_date, source, status, source_fingerprint, completed_at)
values
    ('88888888-8888-4888-8888-888888888888', 'legacy:' || (current_date - 2)::text,
        current_date - 2, 'legacy', 'completed', 'test', now() - interval '2 days'),
    ('88888888-8888-4888-8888-888888888888', 'legacy:' || current_date::text,
        current_date, 'legacy', 'active', 'test', null);

insert into progressive_overload.ascend_sessions
    (user_id, id, workout_date, source, status, started_at, completed_at)
values
    ('88888888-8888-4888-8888-888888888888', 'earlier', current_date,
        'ascend', 'completed', now() - interval '2 hours', now() - interval '1 hour'),
    ('88888888-8888-4888-8888-888888888888', 'later', current_date,
        'ascend', 'completed', now(), now() + interval '1 hour'),
    ('88888888-8888-4888-8888-888888888888', 'tomorrow', current_date + 1,
        'ascend', 'completed', now(), now() + interval '1 day');

insert into progressive_overload.workouts
    (user_id, id, exercise_id, workout_date, reps, weight, sequence, session_id, source)
values
    ('88888888-8888-4888-8888-888888888888', 'legacy-push-a', 'push', current_date - 2, 60, null, 1, 'planner-a', 'planner'),
    ('88888888-8888-4888-8888-888888888888', 'legacy-push-b', 'push', current_date - 2, 41, null, 2, 'planner-b', 'planner'),
    ('88888888-8888-4888-8888-888888888888', 'legacy-press', 'press', current_date - 2, 5, 50, 3, null, null),
    ('88888888-8888-4888-8888-888888888888', 'zero-a', 'zero', current_date - 2, 8, 0, 4, null, null),
    ('88888888-8888-4888-8888-888888888888', 'zero-b', 'zero', current_date - 2, 6, 0.5, 5, null, null),
    ('88888888-8888-4888-8888-888888888888', 'zero-c', 'zero', current_date - 2, 5, 10, 6, null, null),
    ('88888888-8888-4888-8888-888888888888', 'bad', 'bad', current_date - 2, 4, null, 7, null, null),
    ('88888888-8888-4888-8888-888888888888', 'same-earlier', 'same', current_date, 20, null, 1, 'earlier', 'ascend'),
    ('88888888-8888-4888-8888-888888888888', 'same-later', 'same', current_date, 900, null, 2, 'later', 'ascend'),
    ('88888888-8888-4888-8888-888888888888', 'future', 'future', current_date + 1, 900, null, 1, 'tomorrow', 'ascend'),
    ('88888888-8888-4888-8888-888888888888', 'unreviewed', 'unreviewed', current_date, 900, null, 3, null, null);

update progressive_overload.ascend_sessions s
set source_fingerprint = progressive_overload.ascend_legacy_day_fingerprint(s.user_id, s.workout_date)
where s.user_id = '88888888-8888-4888-8888-888888888888' and s.source = 'legacy';

select set_config('request.jwt.claim.sub', '88888888-8888-4888-8888-888888888888', true);
set local role authenticated;

do $$
declare
    preview jsonb;
    snapshot jsonb;
    before_counts bigint[];
    after_counts bigint[];
begin
    select array[
        (select count(*) from progressive_overload.ascend_sessions),
        (select count(*) from progressive_overload.ascend_session_goals),
        (select count(*) from progressive_overload.ascend_xp_events),
        (select count(*) from progressive_overload.workouts)
    ] into before_counts;
    preview := progressive_overload.ascend_preview_baselines(
        array['push', 'press', 'zero', 'same', 'new', 'future', 'unreviewed'], current_date);
    if not preview @> '[{"exercise_id":"push","goal_volume":101,"metric":"reps"},
        {"exercise_id":"press","goal_volume":250,"metric":"kg-reps"},
        {"exercise_id":"zero","goal_volume":61,"metric":"kg-reps"},
        {"exercise_id":"same","goal_volume":20},
        {"exercise_id":"new","goal_volume":null,"metric":"baseline"},
        {"exercise_id":"future","goal_volume":null,"metric":"baseline"},
        {"exercise_id":"unreviewed","goal_volume":null,"metric":"baseline"}]'::jsonb then
        raise exception 'Wrong eligible baseline preview: %', preview;
    end if;
    select array[
        (select count(*) from progressive_overload.ascend_sessions),
        (select count(*) from progressive_overload.ascend_session_goals),
        (select count(*) from progressive_overload.ascend_xp_events),
        (select count(*) from progressive_overload.workouts)
    ] into after_counts;
    if before_counts is distinct from after_counts then
        raise exception 'Preview wrote session, goal, XP or workout rows';
    end if;
    if has_function_privilege('authenticated',
        'progressive_overload.ascend_previous_baseline(text,date,timestamptz,text)', 'execute') then
        raise exception 'Private selector is exposed';
    end if;
    begin
        perform progressive_overload.ascend_preview_baselines(array['other'], current_date);
        raise exception 'Another tenant exercise was previewed';
    exception when sqlstate 'P0002' then null;
    end;
    begin
        perform progressive_overload.ascend_preview_baselines(array['push', 'push'], current_date);
        raise exception 'Duplicate exercise IDs were accepted';
    exception when sqlstate '22023' then null;
    end;
    begin
        perform progressive_overload.ascend_preview_baselines(array[]::text[], current_date);
        raise exception 'Empty exercise IDs were accepted';
    exception when sqlstate '22023' then null;
    end;
    begin
        perform progressive_overload.ascend_preview_baselines(array['push'], null);
        raise exception 'A null date was accepted';
    exception when sqlstate '22023' then null;
    end;
    begin
        perform progressive_overload.ascend_preview_baselines(array['bad'], current_date);
        raise exception 'Missing weighted history was silently accepted';
    exception when sqlstate '22023' then null;
    end;
    perform set_config('request.jwt.claim.sub', '', true);
    begin
        perform progressive_overload.ascend_preview_baselines(array['push'], current_date);
        raise exception 'Unauthenticated preview was accepted';
    exception when sqlstate '28000' then null;
    end;
    perform set_config('request.jwt.claim.sub', '88888888-8888-4888-8888-888888888888', true);

    snapshot := progressive_overload.ascend_start_session('preview-session', current_date,
        '[{"id":"a","type":"single","exerciseIds":["push"]},{"id":"b","type":"single","exerciseIds":["same"]}]');
    if not snapshot -> 'goals' @> '[{"exercise_id":"push","goal_volume":101,"metric":"reps"},
        {"exercise_id":"same","goal_volume":20}]'::jsonb then
        raise exception 'Frozen goals differ from the preview: %', snapshot;
    end if;
    perform progressive_overload.ascend_log_set('preview-session', 'a', 'active-set', 'push', 999, null, 1);
    if not progressive_overload.ascend_preview_baselines(array['push'], current_date)
        @> '[{"exercise_id":"push","goal_volume":101}]'::jsonb then
        raise exception 'Active session was used as a baseline';
    end if;
    update progressive_overload.workouts set reps = 61 where id = 'legacy-push-a';
    snapshot := progressive_overload.ascend_update_session_layout('preview-session', 2,
        '[{"id":"a","type":"single","exerciseIds":["push"]},{"id":"b","type":"single","exerciseIds":["same"]},
          {"id":"c","type":"single","exerciseIds":["press"]},{"id":"d","type":"single","exerciseIds":["zero"]}]');
    if not snapshot -> 'goals' @> '[{"exercise_id":"push","goal_volume":101},
        {"exercise_id":"press","goal_volume":250},{"exercise_id":"zero","goal_volume":61}]'::jsonb then
        raise exception 'Layout edit changed a frozen goal or disagreed with the preview: %', snapshot;
    end if;
end;
$$;

rollback;
