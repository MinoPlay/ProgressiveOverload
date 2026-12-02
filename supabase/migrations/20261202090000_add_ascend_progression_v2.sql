-- Versioned, explicitly reviewed Ascend rewards. All reward writes remain RPC-owned.
create table progressive_overload.ascend_achievement_catalog (
    achievement_key text primary key,
    name text not null,
    category text not null check (category in ('training', 'progression', 'consistency', 'strength', 'milestones', 'exploration')),
    stat text not null,
    target numeric not null check (target > 0),
    xp integer not null check (xp > 0),
    essence integer not null check (essence > 0),
    description text not null
);

insert into progressive_overload.ascend_achievement_catalog
    (achievement_key, name, category, stat, target, xp, essence, description)
select keys[tier], names[tier], 'training', 'trainingDays', targets[tier],
    rewards[tier], crystals[tier], 'Complete workouts on ' || targets[tier] || ' distinct days.'
from (values (
    array['first-workout', 'ten-training-days', 'twenty-five-training-days', 'fifty-training-days', 'hundred-training-days'],
    array['First Workout', 'Ten Training Days', 'Twenty-five Training Days', 'Fifty Training Days', 'Hundred Training Days'],
    array[1, 10, 25, 50, 100], array[100, 250, 500, 750, 1000], array[1, 3, 5, 8, 10]
)) track(keys, names, targets, rewards, crystals)
cross join generate_series(1, 5) tier;

insert into progressive_overload.ascend_achievement_catalog
    (achievement_key, name, category, stat, target, xp, essence, description)
select case when stat = 'goalMatches'
        then (array['first-goal-match', 'ten-goal-matches', 'fifty-goal-matches'])[tier]
        else stat || '-' || targets[tier]::text end,
    label || ' ' || targets[tier]::text, category, stat, targets[tier],
    (array[100, 250, 500])[tier], (array[1, 3, 5])[tier],
    requirement || ' ' || targets[tier]::text || '.'
from (values
    ('progression', 'goalMatches', array[1, 10, 50], 'Goal Matches', 'Match or exceed exercise/day baselines'),
    ('progression', 'increases', array[1, 10, 50], 'Volume Increases', 'Exceed exercise/day baselines'),
    ('consistency', 'consistentWeeks', array[1, 4, 12], 'Consistent Weeks', 'Train at least three days in consecutive ISO weeks'),
    ('strength', 'weightRecords', array[1, 10, 25], 'Weight Records', 'Beat prior exercise maximum set weight'),
    ('strength', 'repRecords', array[1, 10, 25], 'Rep Records', 'Beat prior maximum reps at the same weight or rep-only exercise'),
    ('strength', 'volumeRecords', array[1, 10, 25], 'Volume Records', 'Beat prior exercise session volume'),
    ('milestones', 'sets', array[100, 500, 1000], 'Completed Sets', 'Complete sets'),
    ('milestones', 'weightedVolume', array[10000, 100000, 1000000], 'Weighted Volume', 'Accumulate kg x reps'),
    ('milestones', 'unweightedReps', array[100, 500, 2000], 'Rep-only Reps', 'Accumulate rep-only reps'),
    ('exploration', 'exercises', array[5, 10, 20], 'Exercise Explorer', 'Perform distinct exercises'),
    ('exploration', 'muscles', array[3, 5, 8], 'Muscle Explorer', 'Train distinct supported muscle groups')
) tracks(category, stat, targets, label, requirement)
cross join generate_series(1, 3) tier;

create table progressive_overload.ascend_progression_state (
    user_id uuid primary key references auth.users(id) on delete cascade,
    rules_version text not null check (rules_version in ('v1', 'v2')),
    revision bigint not null default 1,
    equipped_title text check (equipped_title in ('training', 'progression', 'consistency', 'strength', 'milestones', 'exploration')),
    accepted_at timestamptz,
    updated_at timestamptz not null default now()
);

-- Deployment alone must not recalculate existing authoritative rewards.
insert into progressive_overload.ascend_progression_state (user_id, rules_version)
select id, 'v1' from auth.users u
where exists (select 1 from progressive_overload.ascend_sessions s where s.user_id = u.id)
    or exists (select 1 from progressive_overload.ascend_xp_events x where x.user_id = u.id);

create table progressive_overload.ascend_essence_events (
    user_id uuid not null references auth.users(id) on delete cascade,
    achievement_key text not null references progressive_overload.ascend_achievement_catalog(achievement_key),
    earned_date date not null,
    amount integer not null check (amount > 0),
    is_active boolean not null default true,
    primary key (user_id, achievement_key)
);

alter table progressive_overload.ascend_sessions
    add column completion_rewards jsonb check (completion_rewards is null or jsonb_typeof(completion_rewards) = 'object');
alter table progressive_overload.ascend_xp_events drop constraint ascend_xp_events_event_type_check;
alter table progressive_overload.ascend_xp_events add constraint ascend_xp_events_event_type_check
    check (event_type in ('training-day', 'goal-match', 'exercise-performance', 'achievement'));

alter table progressive_overload.ascend_achievement_catalog enable row level security;
alter table progressive_overload.ascend_progression_state enable row level security;
alter table progressive_overload.ascend_essence_events enable row level security;
create policy ascend_catalog_read on progressive_overload.ascend_achievement_catalog
    for select to authenticated using (true);
create policy ascend_progression_state_owner_read on progressive_overload.ascend_progression_state
    for select to authenticated using ((select auth.uid()) = user_id);
create policy ascend_essence_owner_read on progressive_overload.ascend_essence_events
    for select to authenticated using ((select auth.uid()) = user_id);
revoke all on progressive_overload.ascend_achievement_catalog,
    progressive_overload.ascend_progression_state, progressive_overload.ascend_essence_events
    from public, anon, authenticated;
grant select on progressive_overload.ascend_achievement_catalog,
    progressive_overload.ascend_progression_state, progressive_overload.ascend_essence_events to authenticated;
grant all on progressive_overload.ascend_achievement_catalog,
    progressive_overload.ascend_progression_state, progressive_overload.ascend_essence_events to service_role;

create function progressive_overload.ascend_rules_version()
returns text
language sql stable security definer set search_path = ''
as $$
    select coalesce(
        (select rules_version from progressive_overload.ascend_progression_state where user_id = auth.uid()),
        case when exists (
            select 1 from progressive_overload.ascend_sessions
            where user_id = auth.uid() and status = 'completed'
        ) then 'v1' else 'v2' end
    );
$$;

create function progressive_overload.ascend_initialize_rules()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
    insert into progressive_overload.ascend_progression_state (user_id, rules_version)
    values (new.user_id, case when exists (
        select 1 from progressive_overload.ascend_sessions s
        where s.user_id = new.user_id and s.status = 'completed'
    ) then 'v1' else 'v2' end)
    on conflict (user_id) do nothing;
    select rules_version into new.rules_version
    from progressive_overload.ascend_progression_state where user_id = new.user_id;
    if new.source = 'ascend' and new.rules_version = 'v2' then
        new.started_at := clock_timestamp();
    end if;
    return new;
end;
$$;
create trigger ascend_initialize_rules before insert on progressive_overload.ascend_sessions
for each row execute function progressive_overload.ascend_initialize_rules();

-- History writes and fingerprint-confirmed operations share the existing owner lock.
create trigger ascend_lock_workout_writes before insert or update or delete
on progressive_overload.workouts for each statement
execute function progressive_overload.ascend_lock_exercise_writes();

-- Take the owner lock before the session row lock, matching finish and migration.
alter function progressive_overload.ascend_log_set(text, text, text, text, integer, numeric, integer)
    rename to ascend_log_set_core;
create function progressive_overload.ascend_log_set(
    p_session_id text, p_group_id text, p_request_id text, p_exercise_id text,
    p_reps integer, p_weight numeric, p_revision integer
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
    if auth.uid() is null then raise exception 'Authentication required' using errcode = '28000'; end if;
    perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
    return progressive_overload.ascend_log_set_core(
        p_session_id, p_group_id, p_request_id, p_exercise_id, p_reps, p_weight, p_revision
    );
end;
$$;

create function progressive_overload.ascend_evaluate_v2(p_include_unfinalized_past boolean)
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
    with eligible_sessions as (
        select s.id, s.workout_date, s.source, s.started_at, s.completed_at
        from progressive_overload.ascend_sessions s
        where s.user_id = owner_id and s.source = 'ascend' and s.status = 'completed'
        union all
        select 'legacy:' || w.workout_date::text, w.workout_date, 'legacy', null, null
        from progressive_overload.workouts w
        where w.user_id = owner_id and w.source is distinct from 'ascend'
            and ((p_include_unfinalized_past and w.workout_date < current_date) or exists (
                select 1 from progressive_overload.ascend_sessions s
                where s.user_id = owner_id and s.source = 'legacy' and s.status = 'completed'
                    and s.workout_date = w.workout_date and s.source_fingerprint =
                        progressive_overload.ascend_legacy_day_fingerprint(owner_id, w.workout_date)
            ))
        group by w.workout_date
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
    comparisons as (
        select s.*,
            round(case when s.source = 'ascend' then s.goal_volume else previous.volume end, 6) as baseline,
            records.max_volume, records.max_weight as prior_weight,
            exists (
                select 1 from set_rows current_set
                where current_set.id = s.id and current_set.exercise_id = s.exercise_id
                    and current_set.reps > (
                        select max(prior_set.reps)
                        from set_rows prior_set
                        join exercise_sessions p on p.id = prior_set.id and p.exercise_id = prior_set.exercise_id
                        where p.exercise_id = s.exercise_id and p.requires_weight = s.requires_weight
                            and not p.invalid_weight
                            and (not s.requires_weight or round(prior_set.weight, 6) = round(current_set.weight, 6))
                            and (p.workout_date < s.workout_date or (
                                s.source = 'ascend' and p.source = 'ascend' and p.workout_date = s.workout_date
                                and p.completed_at < s.started_at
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
            select category from progress group by category having bool_and(earned_date is not null)
        ) titles), '[]'::jsonb)
    ) into result;
    return result;
end;
$$;

alter function progressive_overload.ascend_project_progression(boolean) rename to ascend_project_progression_v1;

create function progressive_overload.ascend_project_progression(p_include_unfinalized_past boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    legacy jsonb := progressive_overload.ascend_project_progression_v1(p_include_unfinalized_past);
    missing_days jsonb;
begin
    if progressive_overload.ascend_rules_version() = 'v1' then return legacy; end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'date', s.workout_date, 'fingerprint',
        progressive_overload.ascend_legacy_day_fingerprint(s.user_id, s.workout_date),
        'sets', 0, 'exercises', 0
    ) order by s.workout_date), '[]'::jsonb) into missing_days
    from progressive_overload.ascend_sessions s
    where s.user_id = auth.uid() and s.source = 'legacy' and s.status = 'completed'
        and s.source_fingerprint is distinct from
            progressive_overload.ascend_legacy_day_fingerprint(s.user_id, s.workout_date)
        and not exists (select 1 from progressive_overload.workouts w
            where w.user_id = s.user_id and w.workout_date = s.workout_date and w.source is distinct from 'ascend');
    legacy := legacy || jsonb_build_object('pendingLegacyDays', (legacy -> 'pendingLegacyDays') || missing_days);
    return legacy || progressive_overload.ascend_evaluate_v2(p_include_unfinalized_past);
end;
$$;

create function progressive_overload.ascend_rules_fingerprint()
returns text
language sql stable security definer set search_path = ''
as $$
    select md5(jsonb_build_object(
        'rules', progressive_overload.ascend_rules_version(),
        'state', (select to_jsonb(s) from progressive_overload.ascend_progression_state s where user_id = auth.uid()),
        'sessions', (select jsonb_agg(to_jsonb(s) order by id) from progressive_overload.ascend_sessions s where user_id = auth.uid()),
        'goals', (select jsonb_agg(to_jsonb(g) order by session_id, exercise_id) from progressive_overload.ascend_session_goals g where user_id = auth.uid()),
        'workouts', (select jsonb_agg(to_jsonb(w) order by id) from progressive_overload.workouts w where user_id = auth.uid()),
        'exercises', (select jsonb_agg(to_jsonb(e) order by id) from progressive_overload.exercises e where user_id = auth.uid()),
        'events', (select jsonb_agg(to_jsonb(x) order by event_key) from progressive_overload.ascend_xp_events x where user_id = auth.uid()),
        'catalog', (select jsonb_agg(to_jsonb(c) order by achievement_key) from progressive_overload.ascend_achievement_catalog c)
    )::text);
$$;

create function progressive_overload.ascend_reconcile_v2()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
    owner_id uuid := auth.uid();
    projection jsonb;
begin
    if owner_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    if progressive_overload.ascend_rules_version() <> 'v2' then
        raise exception 'v2 rules have not been accepted' using errcode = '55000';
    end if;
    if exists (
        select 1 from progressive_overload.ascend_sessions s
        where s.user_id = owner_id and s.source = 'legacy' and s.status = 'completed'
            and s.source_fingerprint is distinct from
                progressive_overload.ascend_legacy_day_fingerprint(owner_id, s.workout_date)
    ) then
        raise exception 'Review all changed finalized days before recalculating progression' using errcode = '55000';
    end if;
    projection := progressive_overload.ascend_evaluate_v2(false);
    insert into progressive_overload.ascend_xp_events
        (user_id, event_key, workout_date, event_type, amount, rules_version, source_key, details)
    select owner_id, e ->> 'event_key', (e ->> 'workout_date')::date, e ->> 'event_type',
        (e ->> 'amount')::integer, 'v2', 'reconciliation:v2', e -> 'details'
    from jsonb_array_elements(projection -> 'events') e
    on conflict (user_id, event_key) do update set
        workout_date = excluded.workout_date, event_type = excluded.event_type, amount = excluded.amount,
        rules_version = 'v2', is_active = true, source_key = excluded.source_key, details = excluded.details;
    update progressive_overload.ascend_xp_events x set is_active = false
    where x.user_id = owner_id and x.is_active and not exists (
        select 1 from jsonb_array_elements(projection -> 'events') e where e ->> 'event_key' = x.event_key
    );
    insert into progressive_overload.ascend_achievements
        (user_id, achievement_key, earned_date, rules_version, source_key)
    select owner_id, a ->> 'key', (a ->> 'earnedDate')::date, 'v2', 'reconciliation:v2'
    from jsonb_array_elements(projection -> 'achievements') a
    on conflict (user_id, achievement_key) do update set
        earned_date = excluded.earned_date, rules_version = 'v2', is_active = true, source_key = excluded.source_key;
    update progressive_overload.ascend_achievements a set is_active = false
    where a.user_id = owner_id and a.is_active and not exists (
        select 1 from jsonb_array_elements(projection -> 'achievements') e where e ->> 'key' = a.achievement_key
    );
    insert into progressive_overload.ascend_essence_events (user_id, achievement_key, earned_date, amount)
    select owner_id, a ->> 'key', (a ->> 'earnedDate')::date, (a ->> 'essence')::integer
    from jsonb_array_elements(projection -> 'achievements') a
    on conflict (user_id, achievement_key) do update set
        earned_date = excluded.earned_date, amount = excluded.amount, is_active = true;
    update progressive_overload.ascend_essence_events a set is_active = false
    where a.user_id = owner_id and a.is_active and not exists (
        select 1 from jsonb_array_elements(projection -> 'achievements') e where e ->> 'key' = a.achievement_key
    );
    update progressive_overload.ascend_progression_state
    set revision = revision + 1, updated_at = now(),
        equipped_title = case when (projection -> 'unlockedTitles') ? equipped_title then equipped_title else null end
    where user_id = owner_id;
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
    review jsonb := null;
    active_xp bigint;
    earned jsonb;
begin
    if owner_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
    -- Keep the displayed projection and its confirmation fingerprint on the same history.
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    version := progressive_overload.ascend_rules_version();
    projection := progressive_overload.ascend_project_progression(true);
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
        'achievementProgress', case when version = 'v2' then projection -> 'achievementProgress'
            else (progressive_overload.ascend_evaluate_v2(true) -> 'achievementProgress') end,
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
            group by c.category having bool_and(a.achievement_key is not null)
        ) titles), '[]'::jsonb),
        'rulesReview', review
    );
end;
$$;

create function progressive_overload.ascend_accept_progression_rules(p_fingerprint text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    owner_id uuid := auth.uid();
begin
    if owner_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    if p_fingerprint is distinct from progressive_overload.ascend_rules_fingerprint() then
        raise exception 'Progression changed after preview; refresh and review again' using errcode = '40001';
    end if;
    if exists (select 1 from progressive_overload.ascend_sessions
        where user_id = owner_id and source = 'ascend' and status in ('active', 'review')) then
        raise exception 'Finish the active session before changing progression rules' using errcode = '55000';
    end if;
    insert into progressive_overload.ascend_progression_state (user_id, rules_version, accepted_at)
    values (owner_id, 'v2', now())
    on conflict (user_id) do update set rules_version = 'v2', accepted_at = now();
    perform progressive_overload.ascend_reconcile_v2();
    return progressive_overload.ascend_preview_progression();
end;
$$;

create function progressive_overload.ascend_equip_title(p_title text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    owner_id uuid := auth.uid();
    preview jsonb;
begin
    if owner_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    preview := progressive_overload.ascend_preview_progression();
    if p_title is not null and not (preview -> 'unlockedTitles') ? p_title then
        raise exception 'Title is not unlocked' using errcode = '22023';
    end if;
    update progressive_overload.ascend_progression_state
    set equipped_title = p_title, revision = revision + 1, updated_at = now() where user_id = owner_id;
    return progressive_overload.ascend_preview_progression();
end;
$$;

-- Keep the existing confirmation validator and v1 reconciler for old clients/accounts.
alter function progressive_overload.ascend_finalize_legacy_days(jsonb) rename to ascend_finalize_legacy_days_core;
create function progressive_overload.ascend_finalize_legacy_days(p_days jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    owner_id uuid := auth.uid();
    day_value jsonb;
    target_date date;
    fingerprint text;
begin
    if owner_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    if progressive_overload.ascend_rules_version() = 'v1' then
        perform progressive_overload.ascend_finalize_legacy_days_core(p_days);
        return progressive_overload.ascend_preview_progression();
    end if;
    if jsonb_typeof(p_days) is distinct from 'array' then
        raise exception 'Legacy days must be an array' using errcode = '22023';
    end if;
    if (select count(*) from jsonb_array_elements(p_days)) <>
        (select count(distinct value ->> 'date') from jsonb_array_elements(p_days)) then
        raise exception 'Legacy day list contains duplicate dates' using errcode = '22023';
    end if;
    if exists (
        select 1 from progressive_overload.ascend_sessions s
        where s.user_id = owner_id and s.source = 'legacy' and s.status = 'completed'
            and s.source_fingerprint is distinct from
                progressive_overload.ascend_legacy_day_fingerprint(owner_id, s.workout_date)
            and not exists (select 1 from jsonb_array_elements(p_days) d where d ->> 'date' = s.workout_date::text)
    ) then
        raise exception 'Review all changed finalized days before recalculating progression' using errcode = '55000';
    end if;
    for day_value in select value from jsonb_array_elements(p_days)
    loop
        begin
            target_date := (day_value ->> 'date')::date;
        exception when others then
            raise exception 'Legacy day has an invalid date' using errcode = '22023';
        end;
        fingerprint := day_value ->> 'fingerprint';
        if target_date is null or target_date > current_date or fingerprint is null or btrim(fingerprint) = '' then
            raise exception 'Legacy day confirmation is incomplete or in the future' using errcode = '22023';
        end if;
        if fingerprint is distinct from progressive_overload.ascend_legacy_day_fingerprint(owner_id, target_date)
            or not (exists (
                select 1 from progressive_overload.workouts w
                where w.user_id = owner_id and w.workout_date = target_date and w.source is distinct from 'ascend'
            ) or exists (
                select 1 from progressive_overload.ascend_sessions s
                where s.user_id = owner_id and s.workout_date = target_date and s.source = 'legacy' and s.status = 'completed'
            )) then
            raise exception 'Workout history changed after preview; refresh and review again' using errcode = '40001';
        end if;
        insert into progressive_overload.ascend_sessions
            (user_id, id, workout_date, source, status, source_fingerprint, completed_at, rules_version)
        values (owner_id, 'legacy:' || target_date::text, target_date, 'legacy', 'completed', fingerprint, now(), 'v2')
        on conflict (user_id, id) do update set
            status = 'completed', source_fingerprint = excluded.source_fingerprint,
            completed_at = coalesce(progressive_overload.ascend_sessions.completed_at, excluded.completed_at),
            rules_version = 'v2', revision = progressive_overload.ascend_sessions.revision + 1
        where progressive_overload.ascend_sessions.source_fingerprint is distinct from excluded.source_fingerprint
            or progressive_overload.ascend_sessions.status <> 'completed';
    end loop;
    perform progressive_overload.ascend_reconcile_v2();
    return progressive_overload.ascend_preview_progression();
end;
$$;

alter function progressive_overload.ascend_finish_session(text, integer) rename to ascend_finish_session_v1;
create function progressive_overload.ascend_finish_session(p_session_id text, p_revision integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    owner_id uuid := auth.uid();
    current_session progressive_overload.ascend_sessions%rowtype;
    before_projection jsonb;
    after_projection jsonb;
    xp_lines jsonb;
    achievements jsonb;
    receipt jsonb;
begin
    if owner_id is null then raise exception 'Authentication required' using errcode = '28000'; end if;
    perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
    if progressive_overload.ascend_rules_version() = 'v1' then
        return progressive_overload.ascend_finish_session_v1(p_session_id, p_revision);
    end if;
    select * into current_session from progressive_overload.ascend_sessions
    where user_id = owner_id and id = p_session_id and source = 'ascend' for update;
    if not found then raise exception 'Session not found' using errcode = 'P0002'; end if;
    if current_session.status = 'completed' and p_revision = current_session.revision - 1 then
        return progressive_overload.ascend_get_session(p_session_id);
    end if;
    if current_session.status <> 'review' then
        raise exception 'Session must be reviewed before finishing' using errcode = '55000';
    end if;
    if p_revision is distinct from current_session.revision then
        raise exception 'Session changed; reload before finishing' using errcode = '40001';
    end if;
    before_projection := progressive_overload.ascend_evaluate_v2(false);
    update progressive_overload.ascend_sessions
    set status = 'completed', completed_at = clock_timestamp(), revision = revision + 1
    where user_id = owner_id and id = p_session_id;
    after_projection := progressive_overload.ascend_evaluate_v2(false);
    perform progressive_overload.ascend_reconcile_v2();
    select coalesce(jsonb_agg(jsonb_build_object(
        'key', e ->> 'event_key', 'label', e #>> '{details,label}',
        'amount', (e ->> 'amount')::integer - coalesce((b ->> 'amount')::integer, 0)
    ) order by e ->> 'event_key'), '[]'::jsonb) into xp_lines
    from jsonb_array_elements(after_projection -> 'events') e
    left join jsonb_array_elements(before_projection -> 'events') b
        on b ->> 'event_key' = e ->> 'event_key'
    where (e ->> 'amount')::integer > coalesce((b ->> 'amount')::integer, 0)
        and (e ->> 'event_type' = 'achievement'
            or (e ->> 'workout_date')::date = current_session.workout_date);
    select coalesce(jsonb_agg(jsonb_build_object(
        'key', a ->> 'key', 'name', c.name, 'category', c.category, 'xp', c.xp, 'essence', c.essence
    ) order by a ->> 'key'), '[]'::jsonb) into achievements
    from jsonb_array_elements(after_projection -> 'achievements') a
    join progressive_overload.ascend_achievement_catalog c on c.achievement_key = a ->> 'key'
    where not exists (select 1 from jsonb_array_elements(before_projection -> 'achievements') b
        where b ->> 'key' = a ->> 'key');
    receipt := jsonb_build_object(
        'totalXp', coalesce((select sum((l ->> 'amount')::integer) from jsonb_array_elements(xp_lines) l), 0),
        'essence', coalesce((select sum((a ->> 'essence')::integer) from jsonb_array_elements(achievements) a), 0),
        'xpLines', xp_lines, 'achievements', achievements, 'rulesVersion', 'v2'
    );
    update progressive_overload.ascend_sessions
    set completion_rewards = receipt, completion_xp_awarded = (receipt ->> 'totalXp')::integer
    where user_id = owner_id and id = p_session_id;
    return progressive_overload.ascend_get_session(p_session_id);
end;
$$;

revoke all on function progressive_overload.ascend_rules_version(),
    progressive_overload.ascend_log_set_core(text, text, text, text, integer, numeric, integer),
    progressive_overload.ascend_log_set(text, text, text, text, integer, numeric, integer),
    progressive_overload.ascend_initialize_rules(),
    progressive_overload.ascend_evaluate_v2(boolean),
    progressive_overload.ascend_project_progression_v1(boolean),
    progressive_overload.ascend_project_progression(boolean),
    progressive_overload.ascend_rules_fingerprint(),
    progressive_overload.ascend_reconcile_v2(),
    progressive_overload.ascend_finalize_legacy_days_core(jsonb),
    progressive_overload.ascend_finish_session_v1(text, integer),
    progressive_overload.ascend_preview_progression(),
    progressive_overload.ascend_accept_progression_rules(text),
    progressive_overload.ascend_equip_title(text),
    progressive_overload.ascend_finalize_legacy_days(jsonb),
    progressive_overload.ascend_finish_session(text, integer)
from public, anon, authenticated;
grant execute on function progressive_overload.ascend_preview_progression(),
    progressive_overload.ascend_log_set(text, text, text, text, integer, numeric, integer),
    progressive_overload.ascend_accept_progression_rules(text),
    progressive_overload.ascend_equip_title(text),
    progressive_overload.ascend_finalize_legacy_days(jsonb),
    progressive_overload.ascend_finish_session(text, integer)
to authenticated;
