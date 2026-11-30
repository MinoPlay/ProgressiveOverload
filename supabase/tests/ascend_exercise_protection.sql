begin;

insert into auth.users (id) values
    ('33333333-3333-3333-3333-333333333333'),
    ('44444444-4444-4444-4444-444444444444');

insert into progressive_overload.exercises
    (user_id, id, name, equipment_type, muscle, requires_weight)
values
    ('33333333-3333-3333-3333-333333333333', 'layout-only', 'Layout only', 'barbell', 'back', true),
    ('33333333-3333-3333-3333-333333333333', 'goal-only', 'Goal only', 'barbell', 'back', true),
    ('33333333-3333-3333-3333-333333333333', 'unused', 'Unused', 'barbell', 'back', true),
    ('44444444-4444-4444-4444-444444444444', 'layout-only', 'Other user', 'barbell', 'back', true);

-- A layout reference is protected even before any goal or logged set exists.
insert into progressive_overload.ascend_sessions
    (user_id, id, workout_date, source, status, layout)
values (
    '33333333-3333-3333-3333-333333333333', 'protected', '2026-01-02', 'ascend', 'review',
    '[{"id":"one","type":"single","exerciseIds":["layout-only"]}]'
);
insert into progressive_overload.ascend_session_goals
    (user_id, session_id, exercise_id, metric)
values ('33333333-3333-3333-3333-333333333333', 'protected', 'goal-only', 'baseline');

select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', true);
set local role authenticated;

do $$
declare
    exercise_id text;
begin
    foreach exercise_id in array array['layout-only', 'goal-only']
    loop
        begin
            delete from progressive_overload.exercises e where e.id = exercise_id;
            raise exception 'Unfinished exercise deletion succeeded';
        exception when sqlstate '55000' then null;
        end;
        begin
            update progressive_overload.exercises e
            set requires_weight = false, equipment_type = 'bodyweight'
            where e.id = exercise_id;
            raise exception 'Unfinished exercise metric change succeeded';
        exception when sqlstate '55000' then null;
        end;
    end loop;

    perform progressive_overload.ascend_return_to_training('protected', 1);
    begin
        update progressive_overload.exercises
        set requires_weight = false, equipment_type = 'bodyweight'
        where id = 'layout-only';
        raise exception 'Active exercise metric change succeeded';
    exception when sqlstate '55000' then null;
    end;
    begin
        delete from progressive_overload.exercises where id = 'layout-only';
        raise exception 'Active layout-only exercise deletion succeeded';
    exception when sqlstate '55000' then null;
    end;
    begin
        insert into progressive_overload.exercises
            (user_id, id, name, equipment_type, muscle, requires_weight)
        values (
            '33333333-3333-3333-3333-333333333333', 'goal-only',
            'Goal only', 'bodyweight', 'back', false
        )
        on conflict (user_id, id) do update
        set requires_weight = excluded.requires_weight,
            equipment_type = excluded.equipment_type;
        raise exception 'Upsert bypassed unfinished exercise metric protection';
    exception when sqlstate '55000' then null;
    end;

    update progressive_overload.exercises
    set name = 'Renamed', equipment_type = 'dumbbell'
    where id = 'layout-only';
    if not exists (
        select 1 from progressive_overload.exercises where id = 'layout-only'
            and name = 'Renamed' and requires_weight
    ) then
        raise exception 'Rename or same-metric equipment change failed';
    end if;

    update progressive_overload.exercises
    set requires_weight = false, equipment_type = 'bodyweight'
    where id = 'unused';
    delete from progressive_overload.exercises where id = 'unused';
end;
$$;

-- Completion releases metric/layout-only protection, but existing goal FKs remain.
reset role;
update progressive_overload.ascend_sessions
set status = 'completed', completed_at = now()
where user_id = '33333333-3333-3333-3333-333333333333' and id = 'protected';
set local role authenticated;
update progressive_overload.exercises
set requires_weight = false, equipment_type = 'bodyweight'
where id = 'layout-only';
delete from progressive_overload.exercises where id = 'layout-only';
update progressive_overload.exercises
set requires_weight = false, equipment_type = 'bodyweight'
where id = 'goal-only';

do $$
begin
    begin
        delete from progressive_overload.exercises where id = 'goal-only';
        raise exception 'Completed goal FK was bypassed';
    exception when foreign_key_violation or restrict_violation then null;
    end;
    begin
        perform progressive_overload.ascend_start_session(
            'stale-layout', '2026-01-03',
            '[{"id":"one","type":"single","exerciseIds":["layout-only"]}]'
        );
        raise exception 'Deleted exercise was accepted in a new layout';
    exception when sqlstate 'P0002' then null;
    end;
end;
$$;

reset role;
do $$
begin
    if not exists (
        select 1 from progressive_overload.exercises
        where user_id = '44444444-4444-4444-4444-444444444444' and id = 'layout-only'
            and name = 'Other user' and requires_weight
    ) then
        raise exception 'Another user exercise was changed';
    end if;
    begin
        insert into progressive_overload.ascend_sessions
            (user_id, id, workout_date, source, layout)
        values (
            '33333333-3333-3333-3333-333333333333', 'unchecked-insert', '2026-01-03', 'ascend',
            '[{"id":"one","type":"single","exerciseIds":["layout-only"]}]'
        );
        raise exception 'Insert failed to revalidate deleted layout references under its lock';
    exception when sqlstate 'P0002' then null;
    end;
end;
$$;

rollback;
