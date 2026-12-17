begin;

insert into auth.users (id) values
    ('55555555-5555-5555-5555-555555555555'),
    ('66666666-6666-6666-6666-666666666666');

insert into progressive_overload.exercises
    (user_id, id, name, equipment_type, muscle, requires_weight)
values
    ('55555555-5555-5555-5555-555555555555', 'press', 'Press', 'barbell', 'chest', true),
    ('55555555-5555-5555-5555-555555555555', 'zero', 'Zero baseline', 'barbell', 'chest', true),
    ('55555555-5555-5555-5555-555555555555', 'pull', 'Pull', 'bodyweight', 'back', false),
    ('55555555-5555-5555-5555-555555555555', 'broken', 'Broken', 'barbell', 'legs', true);

select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', true);
set local role authenticated;

do $$
declare
    preview jsonb;
    receipt jsonb;
    snapshot jsonb;
    first_receipt jsonb;
begin
    preview := progressive_overload.ascend_preview_progression();
    if preview ->> 'rulesVersion' is distinct from 'v2' or jsonb_array_length(preview -> 'catalog') <> 107 then
        raise exception 'Fresh account must preview v2 and the full catalog';
    end if;
    if exists (select 1 from progressive_overload.ascend_progression_state) then
        raise exception 'Preview must not initialize persisted state';
    end if;
    snapshot := progressive_overload.ascend_start_session('first', '2026-01-05',
        '[{"id":"a","type":"single","exerciseIds":["press"]}]');
    perform progressive_overload.ascend_log_set('first', 'a', 'first-set', 'press', 10, 10, 1);
    snapshot := progressive_overload.ascend_review_session('first', 2);
    snapshot := progressive_overload.ascend_finish_session('first', 3);
    receipt := snapshot #> '{session,completion_rewards}';
    if (receipt ->> 'totalXp')::integer <> 215 or (receipt ->> 'essence')::integer <> 1
        or (snapshot #>> '{session,completion_xp_awarded}')::integer <> 215
        or receipt #>> '{achievements,0,category}' is distinct from 'training' then
        raise exception 'First completion must award day, baseline and first achievement: %', snapshot;
    end if;
    first_receipt := receipt;
    snapshot := progressive_overload.ascend_finish_session('first', 3);
    if snapshot #> '{session,completion_rewards}' <> first_receipt then
        raise exception 'Retry changed immutable completion receipt';
    end if;

    snapshot := progressive_overload.ascend_start_session('lighter', '2026-01-06',
        '[{"id":"a","type":"single","exerciseIds":["press"]}]');
    perform progressive_overload.ascend_log_set('lighter', 'a', 'lighter-set', 'press', 5, 10, 1);
    perform progressive_overload.ascend_review_session('lighter', 2);
    snapshot := progressive_overload.ascend_finish_session('lighter', 3);
    if (snapshot #>> '{session,completion_rewards,totalXp}')::integer <> 110 then
        raise exception 'Lighter workout must earn 100 + 10';
    end if;

    snapshot := progressive_overload.ascend_start_session('matched', '2026-01-06',
        '[{"id":"a","type":"single","exerciseIds":["press"]}]');
    perform progressive_overload.ascend_log_set('matched', 'a', 'matched-set', 'press', 5, 10, 1);
    perform progressive_overload.ascend_review_session('matched', 2);
    snapshot := progressive_overload.ascend_finish_session('matched', 3);
    receipt := snapshot #> '{session,completion_rewards}';
    if not exists (select 1 from jsonb_array_elements(receipt -> 'xpLines') line
        where line ->> 'key' = 'exercise-day:2026-01-06:press' and (line ->> 'amount')::integer = 15)
        or (receipt ->> 'totalXp')::integer <> 115 then
        raise exception 'Same-day upgrade must award delta 15 plus first goal match: %', receipt;
    end if;

    perform progressive_overload.ascend_start_session('higher', '2026-01-06',
        '[{"id":"a","type":"single","exerciseIds":["press"]}]');
    perform progressive_overload.ascend_log_set('higher', 'a', 'higher-set', 'press', 6, 10, 1);
    perform progressive_overload.ascend_review_session('higher', 2);
    snapshot := progressive_overload.ascend_finish_session('higher', 3);
    receipt := snapshot #> '{session,completion_rewards}';
    if not exists (select 1 from jsonb_array_elements(receipt -> 'xpLines') line
        where line ->> 'key' = 'exercise-day:2026-01-06:press' and (line ->> 'amount')::integer = 25) then
        raise exception 'Higher same-day workout must upgrade 25 to 50: %', receipt;
    end if;
    preview := progressive_overload.ascend_preview_progression();
    if (preview ->> 'essenceBalance')::integer < 3
        or jsonb_array_length(preview -> 'earnedAchievements') < 3 then
        raise exception 'Achievements and Essence must be persisted';
    end if;
    if (preview ->> 'trainingVolume')::numeric <> 260 then
        raise exception 'Training volume must total all completed kg x reps: %', preview -> 'trainingVolume';
    end if;
    perform progressive_overload.ascend_start_session('lower-repeat', '2026-01-06',
        '[{"id":"a","type":"single","exerciseIds":["press"]}]');
    perform progressive_overload.ascend_log_set('lower-repeat', 'a', 'lower-repeat-set', 'press', 1, 10, 1);
    perform progressive_overload.ascend_review_session('lower-repeat', 2);
    snapshot := progressive_overload.ascend_finish_session('lower-repeat', 3);
    if (snapshot #>> '{session,completion_rewards,totalXp}')::integer <> 0
        or (select amount from progressive_overload.ascend_xp_events
            where event_key = 'exercise-day:2026-01-06:press') <> 50 then
        raise exception 'Lighter same-day repeat downgraded or duplicated the daily best';
    end if;
    perform progressive_overload.ascend_start_session('empty', '2026-01-07',
        '[{"id":"a","type":"single","exerciseIds":["press"]}]');
    perform progressive_overload.ascend_review_session('empty', 1);
    snapshot := progressive_overload.ascend_finish_session('empty', 2);
    if (snapshot #>> '{session,completion_rewards,totalXp}')::integer <> 0
        or snapshot #> '{session,completion_rewards,xpLines}' <> '[]'::jsonb then
        raise exception 'Empty completion must not receive rewards';
    end if;
    perform progressive_overload.ascend_start_session('zero', '2026-01-08',
        '[{"id":"a","type":"single","exerciseIds":["zero"]}]');
    perform progressive_overload.ascend_log_set('zero', 'a', 'zero-set', 'zero', 10, 0, 1);
    perform progressive_overload.ascend_review_session('zero', 2);
    perform progressive_overload.ascend_finish_session('zero', 3);
    snapshot := progressive_overload.ascend_start_session('after-zero', '2026-01-09',
        '[{"id":"a","type":"single","exerciseIds":["zero"]}]');
    if (snapshot #>> '{goals,0,goal_volume}')::numeric is distinct from 10 then
        raise exception 'A completed 0 kg set must set the next volume goal to its rep count';
    end if;
    perform progressive_overload.ascend_log_set('after-zero', 'a', 'after-zero-set', 'zero', 10, 0, 1);
    perform progressive_overload.ascend_review_session('after-zero', 2);
    snapshot := progressive_overload.ascend_finish_session('after-zero', 3);
    if not exists (select 1 from jsonb_array_elements(snapshot #> '{session,completion_rewards,xpLines}') l
        where l ->> 'key' = 'exercise-day:2026-01-09:zero' and (l ->> 'amount')::integer = 25) then
        raise exception 'Repeating a 0 kg set at the same reps must match the volume goal';
    end if;
    begin
        perform progressive_overload.ascend_equip_title('training');
        raise exception 'Locked title was equipped';
    exception when sqlstate '22023' then null;
    end;
    perform progressive_overload.ascend_equip_title(null);
end;
$$;

reset role;

-- A finalized v1 account must explicitly accept a fresh finalized-history review.
insert into progressive_overload.ascend_progression_state (user_id, rules_version)
values ('66666666-6666-6666-6666-666666666666', 'v1');
insert into progressive_overload.exercises
    (user_id, id, name, equipment_type, muscle, requires_weight)
values ('66666666-6666-6666-6666-666666666666', 'pull', 'Pull', 'bodyweight', 'back', false);
insert into progressive_overload.workouts
    (user_id, id, exercise_id, workout_date, reps, sequence)
values
    ('66666666-6666-6666-6666-666666666666', 'one', 'pull', '2026-02-02', 10, 1),
    ('66666666-6666-6666-6666-666666666666', 'two', 'pull', '2026-02-03', 10, 1),
    ('66666666-6666-6666-6666-666666666666', 'three', 'pull', '2026-02-04', 11, 1);
select set_config('request.jwt.claim.sub', '66666666-6666-6666-6666-666666666666', true);
set local role authenticated;

do $$
declare
    preview jsonb;
    fingerprint text;
    total integer;
    projected integer;
begin
    preview := progressive_overload.ascend_preview_progression();
    if (preview #>> '{rulesReview,projectedXp}')::integer <> 0 then
        raise exception 'Rules migration must exclude unreviewed legacy history';
    end if;
    preview := progressive_overload.ascend_finalize_legacy_days(preview -> 'pendingLegacyDays');
    if (preview ->> 'xpTotal')::integer <> 350 or preview ->> 'rulesVersion' <> 'v1' then
        raise exception 'v1 rules must remain active until acceptance';
    end if;
    fingerprint := preview #>> '{rulesReview,fingerprint}';
    begin
        update progressive_overload.exercises set muscle = 'core' where id = 'pull';
        perform progressive_overload.ascend_accept_progression_rules(fingerprint);
        raise exception 'Metadata-stale rules review was accepted';
    exception when sqlstate '40001' then null;
    end;
    update progressive_overload.workouts set reps = 12 where id = 'three';
    begin
        perform progressive_overload.ascend_accept_progression_rules(fingerprint);
        raise exception 'Stale rules review was accepted';
    exception when sqlstate '40001' then null;
    end;
    preview := progressive_overload.ascend_preview_progression();
    begin
        perform progressive_overload.ascend_accept_progression_rules(preview #>> '{rulesReview,fingerprint}');
        raise exception 'Changed finalized legacy history was silently migrated';
    exception when sqlstate '55000' then null;
    end;
    preview := progressive_overload.ascend_finalize_legacy_days(preview -> 'pendingLegacyDays');
    perform progressive_overload.ascend_start_session('migration-blocker', '2026-02-05',
        '[{"id":"a","type":"single","exerciseIds":["pull"]}]');
    preview := progressive_overload.ascend_preview_progression();
    begin
        perform progressive_overload.ascend_accept_progression_rules(preview #>> '{rulesReview,fingerprint}');
        raise exception 'Rules changed during an active session';
    exception when sqlstate '55000' then null;
    end;
    perform progressive_overload.ascend_review_session('migration-blocker', 1);
    preview := progressive_overload.ascend_preview_progression();
    begin
        perform progressive_overload.ascend_accept_progression_rules(preview #>> '{rulesReview,fingerprint}');
        raise exception 'Rules changed during a reviewing session';
    exception when sqlstate '55000' then null;
    end;
    perform progressive_overload.ascend_finish_session('migration-blocker', 2);
    preview := progressive_overload.ascend_preview_progression();
    projected := (preview #>> '{rulesReview,projectedXp}')::integer;
    preview := progressive_overload.ascend_accept_progression_rules(preview #>> '{rulesReview,fingerprint}');
    if preview ->> 'rulesVersion' <> 'v2' or preview -> 'rulesReview' <> 'null'::jsonb
        or (preview ->> 'xpTotal')::integer <> projected then
        raise exception 'Acceptance did not atomically activate v2';
    end if;
    if not exists (select 1 from jsonb_array_elements(preview -> 'achievementProgress') p
        where p ->> 'key' = 'consistentWeeks-1' and (p ->> 'progress')::integer = 1
            and p ->> 'earnedDate' = '2026-02-04') then
        raise exception 'ISO week must qualify on its third training day';
    end if;
    perform progressive_overload.ascend_start_session('history-blocker', '2026-02-06',
        '[{"id":"a","type":"single","exerciseIds":["pull"]}]');
    perform progressive_overload.ascend_review_session('history-blocker', 1);
    begin
        update progressive_overload.workouts set reps = 1 where id = 'three';
        perform progressive_overload.ascend_finish_session('history-blocker', 2);
        raise exception 'Completion reconciled an unreviewed finalized correction';
    exception when sqlstate '55000' then null;
    end;
    perform progressive_overload.ascend_finish_session('history-blocker', 2);
    total := (preview ->> 'xpTotal')::integer;
    update progressive_overload.workouts set reps = 1 where id = 'three';
    preview := progressive_overload.ascend_preview_progression();
    if (preview ->> 'xpTotal')::integer <> total then
        raise exception 'Read-only preview altered active rewards after unreviewed correction';
    end if;
    preview := progressive_overload.ascend_finalize_legacy_days(preview -> 'pendingLegacyDays');
    if (preview ->> 'xpTotal')::integer >= total then
        raise exception 'Confirmed correction did not revoke entitlements';
    end if;
    update progressive_overload.workouts set reps = 12 where id = 'three';
    preview := progressive_overload.ascend_preview_progression();
    preview := progressive_overload.ascend_finalize_legacy_days(preview -> 'pendingLegacyDays');
    if (preview ->> 'xpTotal')::integer <> total then
        raise exception 'Requalification duplicated or lost stable entitlements';
    end if;
    if exists (select 1 from progressive_overload.ascend_progression_state
        where user_id = '55555555-5555-5555-5555-555555555555') then
        raise exception 'Rules state leaked across owners';
    end if;
    begin
        perform progressive_overload.ascend_evaluate_v2(false);
        raise exception 'Authenticated role executed internal evaluator';
    exception when insufficient_privilege then null;
    end;
end;
$$;

rollback;
