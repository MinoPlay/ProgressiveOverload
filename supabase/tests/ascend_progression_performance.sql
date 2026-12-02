begin;

insert into auth.users (id) values ('99999999-9999-9999-9999-999999999999');
insert into progressive_overload.ascend_progression_state (user_id, rules_version)
values ('99999999-9999-9999-9999-999999999999', 'v1');
insert into progressive_overload.exercises
    (user_id, id, name, equipment_type, muscle, requires_weight)
select '99999999-9999-9999-9999-999999999999', 'press-' || exercise,
    'Press ' || exercise, 'barbell', 'chest', true
from generate_series(1, 8) exercise;
insert into progressive_overload.workouts
    (user_id, id, exercise_id, workout_date, reps, weight, sequence)
select '99999999-9999-9999-9999-999999999999', day || '-' || exercise || '-' || set_number,
    'press-' || exercise, '2025-01-01'::date + day, 10 + day + set_number, 10, set_number
from generate_series(0, 95) day
cross join generate_series(1, 8) exercise
cross join generate_series(1, 4) set_number;
insert into progressive_overload.ascend_sessions
    (user_id, id, workout_date, source, status, source_fingerprint, completed_at)
select '99999999-9999-9999-9999-999999999999', 'legacy:' || workout_date,
    workout_date, 'legacy', 'completed',
    progressive_overload.ascend_legacy_day_fingerprint(
        '99999999-9999-9999-9999-999999999999', workout_date), now()
from progressive_overload.workouts
where user_id = '99999999-9999-9999-9999-999999999999'
group by workout_date;

select set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', true);
set local role authenticated;
do $$
declare
    started timestamptz := clock_timestamp();
    preview jsonb;
begin
    preview := progressive_overload.ascend_preview_progression();
    if clock_timestamp() - started > interval '3 seconds' then
        raise exception 'v1 preview exceeded the request budget with 3,072 sets';
    end if;
    if preview ->> 'rulesVersion' <> 'v1'
        or preview #> '{rulesReview,projectedXp}' is null
        or not exists (select 1 from jsonb_array_elements(preview -> 'achievementProgress') p
            where p ->> 'key' = 'repRecords-1' and (p ->> 'progress')::integer = 760) then
        raise exception 'v1 history review lost exercise/day rep records';
    end if;
end;
$$;

reset role;
update progressive_overload.ascend_progression_state set rules_version = 'v2'
where user_id = '99999999-9999-9999-9999-999999999999';
set local role authenticated;
do $$
declare
    started timestamptz := clock_timestamp();
    preview jsonb;
begin
    preview := progressive_overload.ascend_preview_progression();
    if clock_timestamp() - started > interval '3 seconds' then
        raise exception 'v2 preview exceeded the request budget with 3,072 sets';
    end if;
    if preview ->> 'rulesVersion' <> 'v2' or (preview ->> 'trainingDays')::integer <> 96
        or not exists (select 1 from jsonb_array_elements(preview -> 'achievementProgress') p
            where p ->> 'key' = 'sets-100' and (p ->> 'progress')::integer = 3072)
        or not exists (select 1 from jsonb_array_elements(preview -> 'achievementProgress') p
            where p ->> 'key' = 'repRecords-1' and (p ->> 'progress')::integer = 760) then
        raise exception 'v2 history projection lost sets or exercise/day rep records';
    end if;
end;
$$;

rollback;
