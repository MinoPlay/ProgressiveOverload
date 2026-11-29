create table progressive_overload.ascend_sessions (
    user_id uuid not null references auth.users(id) on delete cascade,
    id text not null check (btrim(id) <> ''),
    workout_date date not null,
    source text not null check (source in ('ascend', 'legacy')),
    status text not null default 'active'
        check (status in ('active', 'review', 'completed')),
    revision integer not null default 1 check (revision > 0),
    rules_version text not null default 'v1' check (btrim(rules_version) <> ''),
    layout jsonb not null default '[]'::jsonb
        check (jsonb_typeof(layout) = 'array'),
    source_fingerprint text,
    started_at timestamptz not null default now(),
    completed_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (user_id, id),
    check (
        (status = 'completed' and completed_at is not null) or
        (status <> 'completed' and completed_at is null)
    ),
    check (
        (source = 'ascend' and source_fingerprint is null) or
        (source = 'legacy' and source_fingerprint is not null)
    )
);

create unique index ascend_sessions_one_active_per_user
    on progressive_overload.ascend_sessions (user_id)
    where source = 'ascend' and status in ('active', 'review');

create unique index ascend_sessions_one_legacy_day
    on progressive_overload.ascend_sessions (user_id, workout_date)
    where source = 'legacy';

create index ascend_sessions_completed_chronology
    on progressive_overload.ascend_sessions (user_id, workout_date desc, completed_at desc)
    where status = 'completed';

create trigger ascend_sessions_set_updated_at
before update on progressive_overload.ascend_sessions
for each row execute function progressive_overload.set_updated_at();

create table progressive_overload.ascend_session_goals (
    user_id uuid not null,
    session_id text not null,
    exercise_id text not null,
    metric text not null check (metric in ('kg-reps', 'reps', 'baseline')),
    goal_volume numeric check (goal_volume is null or goal_volume >= 0),
    baseline_date date,
    baseline_session_key text,
    created_at timestamptz not null default now(),
    primary key (user_id, session_id, exercise_id),
    foreign key (user_id, session_id)
        references progressive_overload.ascend_sessions(user_id, id)
        on delete cascade,
    foreign key (user_id, exercise_id)
        references progressive_overload.exercises(user_id, id)
        on update cascade on delete restrict,
    check (
        (metric = 'baseline' and goal_volume is null) or
        (metric <> 'baseline' and goal_volume is not null)
    ),
    check (
        (baseline_date is null and baseline_session_key is null) or
        (baseline_date is not null and baseline_session_key is not null)
    )
);

create index ascend_session_goals_exercise_history
    on progressive_overload.ascend_session_goals (user_id, exercise_id, baseline_date desc);

create table progressive_overload.ascend_xp_events (
    user_id uuid not null references auth.users(id) on delete cascade,
    event_key text not null check (btrim(event_key) <> ''),
    workout_date date not null,
    event_type text not null check (event_type in ('training-day', 'goal-match')),
    amount integer not null check (amount >= 0),
    is_active boolean not null default true,
    rules_version text not null check (btrim(rules_version) <> ''),
    source_key text not null check (btrim(source_key) <> ''),
    details jsonb not null default '{}'::jsonb
        check (jsonb_typeof(details) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (user_id, event_key)
);

create index ascend_xp_events_active_total
    on progressive_overload.ascend_xp_events (user_id, workout_date)
    where is_active;

create trigger ascend_xp_events_set_updated_at
before update on progressive_overload.ascend_xp_events
for each row execute function progressive_overload.set_updated_at();

create table progressive_overload.ascend_achievements (
    user_id uuid not null references auth.users(id) on delete cascade,
    achievement_key text not null check (btrim(achievement_key) <> ''),
    earned_date date not null,
    is_active boolean not null default true,
    rules_version text not null check (btrim(rules_version) <> ''),
    source_key text not null check (btrim(source_key) <> ''),
    details jsonb not null default '{}'::jsonb
        check (jsonb_typeof(details) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (user_id, achievement_key)
);

create index ascend_achievements_active
    on progressive_overload.ascend_achievements (user_id, earned_date)
    where is_active;

create trigger ascend_achievements_set_updated_at
before update on progressive_overload.ascend_achievements
for each row execute function progressive_overload.set_updated_at();

alter table progressive_overload.ascend_sessions enable row level security;
alter table progressive_overload.ascend_session_goals enable row level security;
alter table progressive_overload.ascend_xp_events enable row level security;
alter table progressive_overload.ascend_achievements enable row level security;

create policy ascend_sessions_owner_read
on progressive_overload.ascend_sessions
for select to authenticated
using ((select auth.uid()) = user_id);

create policy ascend_session_goals_owner_read
on progressive_overload.ascend_session_goals
for select to authenticated
using ((select auth.uid()) = user_id);

create policy ascend_xp_events_owner_read
on progressive_overload.ascend_xp_events
for select to authenticated
using ((select auth.uid()) = user_id);

create policy ascend_achievements_owner_read
on progressive_overload.ascend_achievements
for select to authenticated
using ((select auth.uid()) = user_id);

revoke all on
    progressive_overload.ascend_sessions,
    progressive_overload.ascend_session_goals,
    progressive_overload.ascend_xp_events,
    progressive_overload.ascend_achievements
from anon, authenticated;

grant select on
    progressive_overload.ascend_sessions,
    progressive_overload.ascend_session_goals,
    progressive_overload.ascend_xp_events,
    progressive_overload.ascend_achievements
to authenticated;

grant all on
    progressive_overload.ascend_sessions,
    progressive_overload.ascend_session_goals,
    progressive_overload.ascend_xp_events,
    progressive_overload.ascend_achievements
to service_role;
