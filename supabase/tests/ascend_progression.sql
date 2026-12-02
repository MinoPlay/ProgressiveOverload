begin;

insert into auth.users (id) values
    ('33333333-3333-3333-3333-333333333333'),
    ('44444444-4444-4444-4444-444444444444');

-- Existing accounts retain v1 until explicitly accepting the rules review.
insert into progressive_overload.ascend_progression_state (user_id, rules_version)
values ('33333333-3333-3333-3333-333333333333', 'v1');

insert into progressive_overload.exercises
    (user_id, id, name, equipment_type, muscle, requires_weight)
values
    ('33333333-3333-3333-3333-333333333333', 'press', 'Press', 'barbell', 'chest', true),
    ('33333333-3333-3333-3333-333333333333', 'broken', 'Broken', 'barbell', 'chest', true),
    ('33333333-3333-3333-3333-333333333333', 'pull', 'Pull', 'bodyweight', 'back', false);

insert into progressive_overload.workouts
    (user_id, id, exercise_id, workout_date, reps, weight, sequence)
values
    ('33333333-3333-3333-3333-333333333333', 'day-one-press', 'press', '2026-01-01', 5, 50, 1),
    ('33333333-3333-3333-3333-333333333333', 'day-one-invalid', 'broken', '2026-01-01', 5, null, 3),
    ('33333333-3333-3333-3333-333333333333', 'day-one-pull', 'pull', '2026-01-01', 6, null, 2),
    ('33333333-3333-3333-3333-333333333333', 'day-two-press', 'press', '2026-01-02', 5, 120, 1),
    ('33333333-3333-3333-3333-333333333333', 'today-press', 'press', current_date, 5, 200, 1);

select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', true);
set local role authenticated;

do $$
declare
    preview jsonb;
    applied jsonb;
    refreshed jsonb;
    pending_days jsonb;
    changed_fingerprint text;
begin
    preview := progressive_overload.ascend_preview_progression();
    pending_days := preview -> 'pendingLegacyDays';
    if jsonb_array_length(pending_days) <> 2 then
        raise exception 'Historical preview must include both past legacy days';
    end if;
    if (preview ->> 'projectedXp')::integer <> 225 then
        raise exception 'Preview did not include projected training-day and goal-match XP';
    end if;
    if (preview ->> 'invalidWeightedSessions')::integer <> 1 then
        raise exception 'Preview did not disclose a historical weighted session with missing weight';
    end if;
    if (preview ->> 'unfinalizedTodaySets')::integer <> 1 then
        raise exception 'Today’s unfinalized legacy set was not disclosed';
    end if;

    begin
        perform progressive_overload.ascend_start_session(
            'blocked-session', current_date,
            '[{"id":"single","type":"single","exerciseIds":["press"]}]'::jsonb
        );
        raise exception 'Session started before historical review';
    exception when sqlstate '55000' then null;
    end;

    update progressive_overload.workouts set weight = 51
    where user_id = '33333333-3333-3333-3333-333333333333' and id = 'day-one-press';
    begin
        perform progressive_overload.ascend_finalize_legacy_days(pending_days);
        raise exception 'Stale historical preview was finalized';
    exception when sqlstate '40001' then null;
    end;
    preview := progressive_overload.ascend_preview_progression();
    pending_days := preview -> 'pendingLegacyDays';

    applied := progressive_overload.ascend_finalize_legacy_days(pending_days);
    if (applied ->> 'xpTotal')::integer <> 225 then
        raise exception 'Finalizing history did not apply the previewed XP';
    end if;
    if (select count(*) from progressive_overload.ascend_xp_events
        where user_id = '33333333-3333-3333-3333-333333333333' and is_active) <> 3 then
        raise exception 'Expected one daily reward per day and one exercise match';
    end if;
    if not exists (
        select 1 from progressive_overload.ascend_achievements
        where user_id = '33333333-3333-3333-3333-333333333333'
            and achievement_key = 'first-goal-match' and earned_date = '2026-01-02' and is_active
    ) then
        raise exception 'Historical goal match did not unlock on the correct day';
    end if;

    refreshed := progressive_overload.ascend_finalize_legacy_days(pending_days);
    if (refreshed ->> 'xpTotal')::integer <> 225
        or (select count(*) from progressive_overload.ascend_xp_events
            where user_id = '33333333-3333-3333-3333-333333333333' and is_active) <> 3 then
        raise exception 'Repeated finalization duplicated historical awards';
    end if;

    update progressive_overload.workouts set weight = 20
    where user_id = '33333333-3333-3333-3333-333333333333' and id = 'day-two-press';
    preview := progressive_overload.ascend_preview_progression();
    if jsonb_array_length(preview -> 'pendingLegacyDays') <> 1
        or (preview ->> 'projectedXp')::integer <> 200 then
        raise exception 'Changed legacy history was not flagged and recalculated in preview';
    end if;
    begin
        perform progressive_overload.ascend_finalize_legacy_days(
            jsonb_build_array(preview -> 'todayLegacyDay')
        );
        raise exception 'Current-day finalization recalculated an unreviewed old-app correction';
    exception when sqlstate '55000' then null;
    end;
    if (select sum(amount) from progressive_overload.ascend_xp_events
        where user_id = '33333333-3333-3333-3333-333333333333' and is_active) <> 225 then
        raise exception 'Unreviewed correction changed persisted XP';
    end if;
    changed_fingerprint := preview #>> '{pendingLegacyDays,0,fingerprint}';
    applied := progressive_overload.ascend_finalize_legacy_days(
        jsonb_build_array(jsonb_build_object('date', '2026-01-02', 'fingerprint', changed_fingerprint))
    );
    if (applied ->> 'xpTotal')::integer <> 200
        or exists (
            select 1 from progressive_overload.ascend_xp_events
            where user_id = '33333333-3333-3333-3333-333333333333'
                and event_type = 'goal-match' and is_active
        )
        or exists (
            select 1 from progressive_overload.ascend_achievements
            where user_id = '33333333-3333-3333-3333-333333333333'
                and achievement_key = 'first-goal-match' and is_active
        ) then
        raise exception 'Reviewed correction did not revoke derived XP and achievement';
    end if;

    applied := progressive_overload.ascend_finalize_legacy_days(
        jsonb_build_array(preview -> 'todayLegacyDay')
    );
    if (applied ->> 'xpTotal')::integer <> 325
        or (applied ->> 'unfinalizedTodaySets')::integer <> 0 then
        raise exception 'Explicit current-day finalization did not add its daily and goal-match XP';
    end if;
end;
$$;

select set_config('request.jwt.claim.sub', '', true);
do $$
begin
    begin
        perform progressive_overload.ascend_preview_progression();
        raise exception 'Unauthorized progression preview was accepted';
    exception when sqlstate '28000' then null;
    end;
end;
$$;

rollback;
