begin;

insert into auth.users (id) values
    ('11111111-1111-1111-1111-111111111111'),
    ('22222222-2222-2222-2222-222222222222');
insert into progressive_overload.exercises
    (user_id, id, name, equipment_type, muscle, requires_weight)
values
    ('11111111-1111-1111-1111-111111111111', 'press', 'Press', 'barbell', 'chest', true);
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
set local role authenticated;

do $$
declare
    snapshot jsonb;
begin
    perform progressive_overload.ascend_start_session(
        'undo-session', '2026-01-02', '[{"id":"one","type":"single","exerciseIds":["press"]}]'
    );
    perform progressive_overload.ascend_log_set('undo-session', 'one', 'set-1', 'press', 8, 50, 1);
    perform progressive_overload.ascend_log_set('undo-session', 'one', 'set-2', 'press', 6, 55, 2);
    begin
        perform progressive_overload.ascend_undo_set('undo-session', 'set-1', 'undo-old', 3);
        raise exception 'A non-latest set was undone';
    exception when sqlstate '22023' then null;
    end;
    begin
        perform progressive_overload.ascend_undo_set('undo-session', 'set-2', 'undo-stale', 2);
        raise exception 'A stale Undo was accepted';
    exception when sqlstate '40001' then null;
    end;
    snapshot := progressive_overload.ascend_undo_set('undo-session', 'set-2', 'undo-2', 3);
    if jsonb_array_length(snapshot -> 'workouts') <> 1
        or snapshot #>> '{workouts,0,id}' <> 'set-1'
        or (snapshot #>> '{session,revision}')::integer <> 4 then
        raise exception 'Undo must remove only its target and increment the session revision';
    end if;
    if progressive_overload.ascend_undo_set('undo-session', 'set-2', 'undo-2', 3) <> snapshot then
        raise exception 'Undo retry was not idempotent';
    end if;
    begin
        perform progressive_overload.ascend_log_set('undo-session', 'one', 'set-2', 'press', 6, 55, 4);
        raise exception 'A delayed log retry resurrected an undone set';
    exception when sqlstate '22023' then null;
    end;
    perform progressive_overload.ascend_log_set('undo-session', 'one', 'set-3', 'press', 6, 55, 4);
    begin
        perform progressive_overload.ascend_undo_set('undo-session', 'set-3', 'undo-2', 5);
        raise exception 'An Undo operation ID was reused for a different target';
    exception when unique_violation then null;
    end;
    perform progressive_overload.ascend_review_session('undo-session', 5);
    begin
        perform progressive_overload.ascend_undo_set('undo-session', 'set-3', 'undo-review', 6);
        raise exception 'A reviewed session accepted Undo';
    exception when sqlstate '55000' then null;
    end;
    perform progressive_overload.ascend_finish_session('undo-session', 6);
    begin
        perform progressive_overload.ascend_undo_set('undo-session', 'set-3', 'undo-completed', 7);
        raise exception 'A completed session accepted Undo';
    exception when sqlstate '55000' then null;
    end;
    if jsonb_array_length(progressive_overload.ascend_undo_set(
        'undo-session', 'set-2', 'undo-2', 3
    ) -> 'workouts') <> 2 then
        raise exception 'An acknowledged Undo retry changed completed session data';
    end if;
end;
$$;

select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
do $$
begin
    if exists (select 1 from progressive_overload.ascend_set_undos) then
        raise exception 'Undo receipts leaked across accounts';
    end if;
    begin
        perform progressive_overload.ascend_undo_set('undo-session', 'set-1', 'other-user', 6);
        raise exception 'Another account undid the session';
    exception when sqlstate 'P0002' then null;
    end;
end;
$$;

reset role;
select set_config('request.jwt.claim.sub', '', true);
do $$
begin
    begin
        perform progressive_overload.ascend_undo_set('undo-session', 'set-1', 'no-auth', 7);
        raise exception 'An unauthenticated Undo was accepted';
    exception when sqlstate '28000' then null;
    end;
end;
$$;

rollback;
