begin;

insert into auth.users (id) values
    ('77777777-7777-7777-7777-777777777777'),
    ('88888888-8888-8888-8888-888888888888');
insert into progressive_overload.ascend_progression_state (user_id, rules_version)
values
    ('77777777-7777-7777-7777-777777777777', 'v2'),
    ('88888888-8888-8888-8888-888888888888', 'v2');
insert into progressive_overload.exercises
    (user_id, id, name, equipment_type, muscle, requires_weight)
values
    ('77777777-7777-7777-7777-777777777777', 'press', 'Press', 'barbell', 'chest', true),
    ('77777777-7777-7777-7777-777777777777', 'pull', 'Pull', 'bodyweight', 'back', false),
    ('77777777-7777-7777-7777-777777777777', 'broken', 'Broken', 'barbell', 'legs', true),
    ('88888888-8888-8888-8888-888888888888', 'pull', 'Pull', 'bodyweight', 'back', false);
insert into progressive_overload.workouts
    (user_id, id, exercise_id, workout_date, reps, weight, sequence)
values
    ('77777777-7777-7777-7777-777777777777', 'a', 'press', '2026-01-01', 1, 0.1, 1),
    ('77777777-7777-7777-7777-777777777777', 'b', 'press', '2026-01-01', 1, 0.2, 2),
    ('77777777-7777-7777-7777-777777777777', 'c', 'press', '2026-01-02', 1, 0.3, 1),
    ('77777777-7777-7777-7777-777777777777', 'd', 'press', '2026-01-03', 1, 0.30000000000000004, 1),
    ('77777777-7777-7777-7777-777777777777', 'e', 'press', '2026-01-04', 1, 100, 1),
    ('77777777-7777-7777-7777-777777777777', 'f', 'press', '2026-01-05', 1, 100.001, 1),
    ('77777777-7777-7777-7777-777777777777', 'g', 'broken', '2026-01-01', 20, null, 3),
    ('77777777-7777-7777-7777-777777777777', 'h', 'pull', '2026-01-01', 10, null, 4),
    ('77777777-7777-7777-7777-777777777777', 'i', 'pull', '2026-01-02', 11, null, 2),
    ('77777777-7777-7777-7777-777777777777', 'j', 'pull', '2026-01-03', 12, null, 2);

-- Twelve qualifying weeks followed by an unfinished week must preserve the streak.
insert into progressive_overload.workouts
    (user_id, id, exercise_id, workout_date, reps, sequence)
select '88888888-8888-8888-8888-888888888888', 'week-' || week || '-' || day,
    'pull', '2025-01-06'::date + week * 7 + day, 1, 1
from generate_series(0, 11) week cross join generate_series(0, 2) day;
insert into progressive_overload.workouts
    (user_id, id, exercise_id, workout_date, reps, sequence)
values ('88888888-8888-8888-8888-888888888888', 'unfinished-week', 'pull', '2025-03-31', 1, 1);

select set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777777', true);
set local role authenticated;
do $$
declare
    preview jsonb;
begin
    preview := progressive_overload.ascend_preview_progression();
    if (preview ->> 'xpTotal')::integer <> 0 or (preview ->> 'essenceBalance')::integer <> 0
        or preview -> 'earnedAchievements' <> '[]'::jsonb then
        raise exception 'Unreviewed projected rewards became active';
    end if;
    preview := progressive_overload.ascend_finalize_legacy_days(preview -> 'pendingLegacyDays');
    if (select amount from progressive_overload.ascend_xp_events
        where event_key = 'exercise-day:2026-01-02:press') is distinct from 25
        or (select amount from progressive_overload.ascend_xp_events
            where event_key = 'exercise-day:2026-01-03:press') is distinct from 25
        or (select amount from progressive_overload.ascend_xp_events
            where event_key = 'exercise-day:2026-01-05:press') is distinct from 50 then
        raise exception 'Canonical decimal equality or strict thousandth increase failed';
    end if;
    if exists (select 1 from progressive_overload.ascend_xp_events
        where event_key = 'exercise-day:2026-01-01:broken' and is_active)
        or (preview ->> 'invalidWeightedSessions')::integer <> 1 then
        raise exception 'Invalid weighted session received a volume reward or lost warning';
    end if;
    if not exists (select 1 from jsonb_array_elements(preview -> 'achievementProgress') p
        where p ->> 'key' = 'weightRecords-1' and (p ->> 'progress')::integer = 3)
        or not exists (select 1 from jsonb_array_elements(preview -> 'achievementProgress') p
            where p ->> 'key' = 'repRecords-1' and (p ->> 'progress')::integer = 2)
        or not exists (select 1 from jsonb_array_elements(preview -> 'achievementProgress') p
            where p ->> 'key' = 'volumeRecords-1' and (p ->> 'progress')::integer = 4) then
        raise exception 'PRs must exclude first exposure, decimal noise and invalid weighted data: %',
            preview -> 'achievementProgress';
    end if;
    begin
        update progressive_overload.ascend_progression_state set rules_version = 'v1';
        raise exception 'Authenticated role directly mutated rules';
    exception when insufficient_privilege then null;
    end;
    begin
        insert into progressive_overload.ascend_essence_events
            (user_id, achievement_key, earned_date, amount)
        values ('77777777-7777-7777-7777-777777777777', 'first-workout', current_date, 1000);
        raise exception 'Authenticated role minted Essence';
    exception when insufficient_privilege then null;
    end;
end;
$$;

select set_config('request.jwt.claim.sub', '88888888-8888-8888-8888-888888888888', true);
do $$
declare
    preview jsonb;
    title_balance integer;
begin
    preview := progressive_overload.ascend_preview_progression();
    preview := progressive_overload.ascend_finalize_legacy_days(preview -> 'pendingLegacyDays');
    if not exists (select 1 from jsonb_array_elements(preview -> 'achievementProgress') p
        where p ->> 'key' = 'consistentWeeks-4' and p ->> 'earnedDate' = '2025-01-29')
        or not exists (select 1 from jsonb_array_elements(preview -> 'achievementProgress') p
            where p ->> 'key' = 'consistentWeeks-12' and (p ->> 'progress')::integer = 12
                and p ->> 'earnedDate' = '2025-03-26') then
        raise exception 'Consecutive ISO-week threshold or qualification date failed';
    end if;
    preview := progressive_overload.ascend_equip_title('consistency');
    if preview ->> 'equippedTitle' <> 'consistency' then raise exception 'Eligible title was not equipped'; end if;
    title_balance := (preview ->> 'essenceBalance')::integer;
    delete from progressive_overload.workouts where id = 'week-5-2';
    preview := progressive_overload.ascend_preview_progression();
    if preview ->> 'equippedTitle' <> 'consistency'
        or (preview ->> 'essenceBalance')::integer <> title_balance then
        raise exception 'Unreviewed deletion changed active title or Essence';
    end if;
    if not exists (select 1 from jsonb_array_elements(preview -> 'pendingLegacyDays') d
        where d ->> 'date' = '2025-02-12') then
        raise exception 'Deleted finalized day is missing from explicit correction review';
    end if;
    preview := progressive_overload.ascend_finalize_legacy_days(preview -> 'pendingLegacyDays');
    if preview -> 'equippedTitle' <> 'null'::jsonb
        or (preview ->> 'essenceBalance')::integer <> title_balance - 5
        or (preview -> 'unlockedTitles') ? 'consistency' then
        raise exception 'Confirmed broken streak did not atomically revoke final badge, Essence and title';
    end if;
    insert into progressive_overload.workouts
        (user_id, id, exercise_id, workout_date, reps, sequence)
    values ('88888888-8888-8888-8888-888888888888', 'week-5-2', 'pull', '2025-02-12', 1, 1);
    preview := progressive_overload.ascend_preview_progression();
    preview := progressive_overload.ascend_finalize_legacy_days(preview -> 'pendingLegacyDays');
    if (preview ->> 'essenceBalance')::integer <> title_balance
        or (select count(*) from progressive_overload.ascend_essence_events
            where achievement_key = 'consistentWeeks-12') <> 1 then
        raise exception 'Requalification duplicated the stable Essence entitlement';
    end if;
end;
$$;

select set_config('request.jwt.claim.sub', '', true);
do $$
begin
    begin
        perform progressive_overload.ascend_accept_progression_rules('anything');
        raise exception 'Anonymous rules acceptance succeeded';
    exception when sqlstate '28000' then null;
    end;
    begin
        perform progressive_overload.ascend_equip_title(null);
        raise exception 'Anonymous title mutation succeeded';
    exception when sqlstate '28000' then null;
    end;
end;
$$;
rollback;

begin read only;
select set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777777', true);
set local role authenticated;
do $$
begin
    perform progressive_overload.ascend_preview_progression();
end;
$$;
rollback;
