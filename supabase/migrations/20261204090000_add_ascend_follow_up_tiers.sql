-- Follow-up achievement tiers that extend each track without changing category title requirements.
alter table progressive_overload.ascend_achievement_catalog
    add column grants_title boolean not null default true;

insert into progressive_overload.ascend_achievement_catalog
    (achievement_key, name, category, stat, target, xp, essence, description, grants_title)
select stat || '-' || targets[tier]::text, label || ' ' || targets[tier]::text, category, stat, targets[tier],
    500 + 100 * (tier - 1), 6 + 2 * (tier - 1),
    case when stat = 'trainingDays' then 'Complete workouts on ' || targets[tier]::text || ' distinct days.'
        else requirement || ' ' || targets[tier]::text || '.' end,
    false
from (values
    ('training', 'trainingDays', array[125, 150, 175, 200, 250, 300, 365], 'Training Days', null),
    ('progression', 'goalMatches', array[75, 100, 150, 200, 300, 400, 500], 'Goal Matches', 'Match or exceed exercise/day baselines'),
    ('progression', 'increases', array[75, 100, 150, 200, 300, 400, 500], 'Volume Increases', 'Exceed exercise/day baselines'),
    ('consistency', 'consistentWeeks', array[16, 20, 26, 36, 52], 'Consistent Weeks', 'Train at least three days in consecutive ISO weeks'),
    ('strength', 'weightRecords', array[35, 50, 75, 100, 150, 200], 'Weight Records', 'Beat prior exercise maximum set weight'),
    ('strength', 'repRecords', array[35, 50, 75, 100, 150, 200], 'Rep Records', 'Beat prior maximum reps at the same weight or rep-only exercise'),
    ('strength', 'volumeRecords', array[35, 50, 75, 100, 150, 200], 'Volume Records', 'Beat prior exercise session volume'),
    ('milestones', 'sets', array[1500, 2000, 3000, 4000, 5000, 7500, 10000], 'Completed Sets', 'Complete sets'),
    ('milestones', 'weightedVolume', array[1500000, 2000000, 3000000, 4000000, 5000000, 7500000, 10000000], 'Weighted Volume', 'Accumulate kg x reps'),
    ('milestones', 'unweightedReps', array[3000, 4000, 5000, 7500, 10000], 'Rep-only Reps', 'Accumulate rep-only reps'),
    ('exploration', 'exercises', array[25, 30, 35, 40, 50], 'Exercise Explorer', 'Perform distinct exercises'),
    ('exploration', 'muscles', array[9], 'Muscle Explorer', 'Train distinct supported muscle groups')
) tracks(category, stat, targets, label, requirement)
cross join lateral generate_series(1, cardinality(targets)) tier;

-- Titles stay tied to the original tiers; evaluation also reports total training volume.

create or replace function progressive_overload.ascend_evaluate_v2(p_include_unfinalized_past boolean)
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
    with legacy_days as materialized (
        select w.workout_date,
            progressive_overload.ascend_legacy_day_fingerprint(owner_id, w.workout_date) as fingerprint
        from progressive_overload.workouts w
        where w.user_id = owner_id and w.source is distinct from 'ascend'
        group by w.workout_date
    ),
    eligible_sessions as (
        select s.id, s.workout_date, s.source, s.started_at, s.completed_at
        from progressive_overload.ascend_sessions s
        where s.user_id = owner_id and s.source = 'ascend' and s.status = 'completed'
        union all
        select 'legacy:' || d.workout_date::text, d.workout_date, 'legacy', null, null
        from legacy_days d
        where (p_include_unfinalized_past and d.workout_date < current_date) or exists (
                select 1 from progressive_overload.ascend_sessions s
                where s.user_id = owner_id and s.source = 'legacy' and s.status = 'completed'
                    and s.workout_date = d.workout_date and s.source_fingerprint = d.fingerprint
            )
    ),
    set_rows as (
        select s.*, w.id as set_id, e.id as exercise_id, e.requires_weight, e.muscle, w.reps, w.weight
        from eligible_sessions s
        join progressive_overload.workouts w on w.user_id = owner_id
            and ((s.source = 'ascend' and w.source = 'ascend' and w.session_id = s.id)
                or (s.source = 'legacy' and w.source is distinct from 'ascend' and w.workout_date = s.workout_date))
        join progressive_overload.exercises e on e.user_id = owner_id and e.id = w.exercise_id
    ),
    exercise_sessions as (
        select r.id, r.workout_date, r.source, r.started_at, r.completed_at, r.exercise_id, r.requires_weight,
            round(sum(case when r.requires_weight then r.weight * r.reps else r.reps end), 6) as volume,
            bool_or(r.requires_weight and r.weight is null) as invalid_weight,
            round(max(r.weight), 6) as max_weight,
            g.goal_volume
        from set_rows r
        left join progressive_overload.ascend_session_goals g
            on g.user_id = owner_id and g.session_id = r.id and g.exercise_id = r.exercise_id
        group by r.id, r.workout_date, r.source, r.started_at, r.completed_at, r.exercise_id, r.requires_weight, g.goal_volume
    ),
    rep_performances as materialized (
        select s.id, s.workout_date, s.source, s.completed_at, s.exercise_id, s.requires_weight,
            case when s.requires_weight then round(r.weight, 6) end as weight,
            max(r.reps) as reps
        from exercise_sessions s
        join set_rows r on r.id = s.id and r.exercise_id = s.exercise_id
        where not s.invalid_weight
        group by s.id, s.workout_date, s.source, s.completed_at, s.exercise_id, s.requires_weight,
            case when s.requires_weight then round(r.weight, 6) end
    ),
    comparisons as (
        select s.*,
            round(case when s.source = 'ascend' then s.goal_volume else previous.volume end, 6) as baseline,
            records.max_volume, records.max_weight as prior_weight,
            exists (
                select 1 from rep_performances current_set
                where current_set.id = s.id and current_set.exercise_id = s.exercise_id
                    and current_set.reps > (
                        select max(prior_set.reps)
                        from rep_performances prior_set
                        where prior_set.exercise_id = s.exercise_id and prior_set.requires_weight = s.requires_weight
                            and (not s.requires_weight or prior_set.weight = current_set.weight)
                            and (prior_set.workout_date < s.workout_date or (
                                s.source = 'ascend' and prior_set.source = 'ascend' and prior_set.workout_date = s.workout_date
                                and prior_set.completed_at < s.started_at
                            ))
                    )
            ) as rep_record
        from exercise_sessions s
        left join lateral (
            select p.volume from exercise_sessions p
            where p.exercise_id = s.exercise_id and p.requires_weight = s.requires_weight
                and not p.invalid_weight and p.volume is not null
                and p.workout_date < s.workout_date
            order by p.workout_date desc, p.completed_at desc nulls first, p.id desc limit 1
        ) previous on true
        left join lateral (
            select max(p.volume) as max_volume, max(p.max_weight) as max_weight
            from exercise_sessions p
            where p.exercise_id = s.exercise_id and p.requires_weight = s.requires_weight and not p.invalid_weight
                and (p.workout_date < s.workout_date or (
                    s.source = 'ascend' and p.source = 'ascend' and p.workout_date = s.workout_date
                    and p.completed_at < s.started_at
                ))
        ) records on true
    ),
    scored as (
        select c.*, case when invalid_weight then null
            when baseline is null or baseline <= 0 then 15
            when volume < baseline then 10 when volume = baseline then 25 else 50 end as reward
        from comparisons c
    ),
    training_dates as (select distinct workout_date from scored),
    exercise_days as (
        select workout_date, exercise_id, max(reward) as amount,
            bool_or(not invalid_weight and baseline > 0 and volume >= baseline) as matched,
            bool_or(not invalid_weight and baseline > 0 and volume > baseline) as increased,
            bool_or(not invalid_weight and requires_weight and max_weight > prior_weight) as weight_record,
            bool_or(not invalid_weight and rep_record) as rep_record,
            bool_or(not invalid_weight and volume > max_volume) as volume_record
        from scored group by workout_date, exercise_id
    ),
    week_days as (
        select workout_date, date_trunc('week', workout_date)::date as week,
            row_number() over (partition by date_trunc('week', workout_date) order by workout_date) as day_number
        from training_dates
    ),
    qualifying_weeks as (
        select workout_date, week,
            week - (row_number() over (order by week))::integer * 7 as island
        from week_days where day_number = 3
    ),
    streaks as (
        select workout_date, row_number() over (partition by island order by week) as weeks
        from qualifying_weeks
    ),
    contributions as (
        select workout_date, 'trainingDays'::text as stat, 1::numeric as amount from training_dates
        union all select workout_date, 'goalMatches', 1 from exercise_days where matched
        union all select workout_date, 'increases', 1 from exercise_days where increased
        union all select workout_date, 'weightRecords', 1 from exercise_days where weight_record
        union all select workout_date, 'repRecords', 1 from exercise_days where rep_record
        union all select workout_date, 'volumeRecords', 1 from exercise_days where volume_record
        union all select workout_date, 'sets', count(*) from set_rows group by workout_date
        union all select workout_date, 'weightedVolume', sum(volume) from scored
            where requires_weight and not invalid_weight group by workout_date
        union all select workout_date, 'unweightedReps', sum(volume) from scored
            where not requires_weight group by workout_date
        union all select min(workout_date), 'exercises', 1 from scored group by exercise_id
        union all select min(workout_date), 'muscles', 1 from set_rows
            where muscle in ('chest', 'back', 'shoulders', 'legs', 'biceps', 'triceps', 'forearms', 'core', 'neck')
            group by muscle
    ),
    cumulative as (
        select workout_date, stat, sum(sum(amount)) over (partition by stat order by workout_date) as progress
        from contributions group by workout_date, stat
        union all select workout_date, 'consistentWeeks', max(weeks) over (order by workout_date) from streaks
    ),
    progress as (
        select c.*,
            coalesce((select max(p.progress) from cumulative p where p.stat = c.stat), 0) as progress,
            (select min(p.workout_date) from cumulative p where p.stat = c.stat and p.progress >= c.target) as earned_date
        from progressive_overload.ascend_achievement_catalog c
    ),
    events as (
        select 'day:' || workout_date::text as event_key, workout_date,
            'training-day'::text as event_type, 100 as amount,
            jsonb_build_object('label', 'Training day') as details
        from training_dates
        union all
        select 'exercise-day:' || workout_date::text || ':' || exercise_id,
            workout_date, 'exercise-performance', amount,
            jsonb_build_object('exerciseId', exercise_id, 'label',
                (select e.name from progressive_overload.exercises e where e.user_id = owner_id and e.id = exercise_id)
                || ': ' || case amount when 10 then 'lighter volume' when 15 then 'baseline'
                    when 25 then 'matched volume' else 'increased volume' end)
        from exercise_days where amount is not null
        union all
        select 'achievement:' || achievement_key, earned_date, 'achievement', xp,
            jsonb_build_object('achievementKey', achievement_key, 'label', name)
        from progress where earned_date is not null
    )
    select jsonb_build_object(
        'xpTotal', coalesce((select sum(amount) from events), 0),
        'projectedXp', coalesce((select sum(amount) from events), 0),
        'trainingDays', (select count(*) from training_dates),
        'goalMatches', (select count(*) from exercise_days where matched),
        'invalidWeightedSessions', (select count(*) from scored where invalid_weight),
        'events', coalesce((select jsonb_agg(to_jsonb(e) order by workout_date, event_key) from events e), '[]'::jsonb),
        'achievements', coalesce((select jsonb_agg(jsonb_build_object(
            'key', achievement_key, 'earnedDate', earned_date, 'xp', xp, 'essence', essence
        ) order by earned_date, achievement_key) from progress where earned_date is not null), '[]'::jsonb),
        'achievementProgress', coalesce((select jsonb_agg(jsonb_build_object(
            'key', achievement_key, 'progress', progress, 'target', target, 'earnedDate', earned_date
        ) order by category, stat, target) from progress), '[]'::jsonb),
        'essenceBalance', coalesce((select sum(essence) from progress where earned_date is not null), 0),
        'unlockedTitles', coalesce((select jsonb_agg(category order by category) from (
            select category from progress where grants_title group by category having bool_and(earned_date is not null)
        ) titles), '[]'::jsonb),
        'trainingVolume', round(coalesce((select sum(volume) from scored where not invalid_weight), 0))
    ) into result;
    return result;
end;
$$;

create or replace function progressive_overload.ascend_preview_progression()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    owner_id uuid := auth.uid();
    version text;
    projection jsonb;
    progress_projection jsonb;
    review jsonb := null;
    active_xp bigint;
    earned jsonb;
begin
    if owner_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
    -- Keep the displayed projection and its confirmation fingerprint on the same history.
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    version := progressive_overload.ascend_rules_version();
    projection := progressive_overload.ascend_project_progression(true);
    progress_projection := case when version = 'v2' then projection
        else progressive_overload.ascend_evaluate_v2(true) end;
    select coalesce(sum(amount), 0) into active_xp
    from progressive_overload.ascend_xp_events where user_id = owner_id and is_active;
    select coalesce(jsonb_agg(jsonb_build_object(
        'key', a.achievement_key, 'earnedDate', a.earned_date,
        'xp', case when a.rules_version = 'v2' then c.xp else 0 end,
        'essence', case when a.rules_version = 'v2' then c.essence else 0 end
    ) order by a.earned_date, a.achievement_key), '[]'::jsonb) into earned
    from progressive_overload.ascend_achievements a
    join progressive_overload.ascend_achievement_catalog c using (achievement_key)
    where a.user_id = owner_id and a.is_active;
    if version = 'v1' then
        review := progressive_overload.ascend_evaluate_v2(false);
        review := jsonb_build_object(
            'fingerprint', progressive_overload.ascend_rules_fingerprint(),
            'currentXp', active_xp, 'projectedXp', review -> 'xpTotal',
            'achievements', review -> 'achievements', 'essenceBalance', review -> 'essenceBalance',
            'unlockedTitles', review -> 'unlockedTitles'
        );
    end if;
    return projection || jsonb_build_object(
        'rulesVersion', version, 'xpTotal', active_xp, 'activeXp', active_xp,
        'catalog', (select jsonb_agg(jsonb_build_object(
            'key', achievement_key, 'name', name, 'category', category, 'stat', stat,
            'target', target, 'xp', xp, 'essence', essence, 'description', description,
            'title', category
        ) order by category, stat, target) from progressive_overload.ascend_achievement_catalog),
        'earnedAchievements', earned,
        'achievementProgress', progress_projection -> 'achievementProgress',
        'trainingVolume', progress_projection -> 'trainingVolume',
        'achievementXp', coalesce((select sum(amount) from progressive_overload.ascend_xp_events
            where user_id = owner_id and is_active and event_type = 'achievement'), 0),
        'essenceBalance', coalesce((select sum(amount) from progressive_overload.ascend_essence_events
            where user_id = owner_id and is_active), 0),
        'essenceHistory', coalesce((select jsonb_agg(jsonb_build_object(
            'key', achievement_key, 'earnedDate', earned_date, 'amount', amount
        ) order by earned_date, achievement_key) from progressive_overload.ascend_essence_events
            where user_id = owner_id and is_active), '[]'::jsonb),
        'equippedTitle', (select equipped_title from progressive_overload.ascend_progression_state where user_id = owner_id),
        'unlockedTitles', coalesce((select jsonb_agg(category order by category) from (
            select c.category from progressive_overload.ascend_achievement_catalog c
            left join progressive_overload.ascend_achievements a
                on a.user_id = owner_id and a.achievement_key = c.achievement_key and a.is_active and a.rules_version = 'v2'
            where c.grants_title
            group by c.category having bool_and(a.achievement_key is not null)
        ) titles), '[]'::jsonb),
        'rulesReview', review
    );
end;
$$;
