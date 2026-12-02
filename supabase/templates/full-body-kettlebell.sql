-- Run in the Supabase SQL Editor after replacing target_user_id with the
-- intended user's UUID from Authentication > Users. This block is atomic.
-- All movements use kettlebells; weights, reps, and set counts are unspecified.
-- Existing exercises are reused by name without changing their data.
-- A duplicate template name stops the import without changing anything.
do $$
declare
    target_user_id uuid := '00000000-0000-0000-0000-000000000000';
    template_name constant text := 'Full-Body Kettlebell';
    exercise_spec record;
    existing_exercise progressive_overload.exercises%rowtype;
    exercise_id text;
    exercise_ids text[] := array[]::text[];
begin
    if target_user_id = '00000000-0000-0000-0000-000000000000'::uuid
        or not exists (select 1 from auth.users where id = target_user_id) then
        raise exception 'Set target_user_id to an existing Supabase Auth user UUID before importing';
    end if;

    if exists (
        select 1 from progressive_overload.session_templates
        where user_id = target_user_id and lower(name) = lower(template_name)
    ) then
        raise exception 'Template "%" already exists for this user; nothing was imported', template_name;
    end if;

    -- The app groups hamstrings and quads under legs; retain the finer targets
    -- and movement relationships as extra metadata on newly created exercises.
    for exercise_spec in
        select * from (values
            (1, 'Heavy Double Deadlift', 'legs', 'Hamstrings', 'Lower Body Pull (Posterior Chain)'),
            (2, 'Heavy Goblet Squat', 'legs', 'Quads', 'Lower Body Push (Anterior Chain)'),
            (3, 'Kettlebell Clean & Press', 'shoulders', 'Shoulders', 'Upper Body Vertical Push'),
            (4, 'Heavy Bent-Over Row', 'back', 'Back (Lats)', 'Upper Body Horizontal Pull (Perfect Antagonist)'),
            (5, 'Weighted Suitcase Carry', 'core', 'Core', 'Static Core / Anti-Lateral Flexion')
        ) as movements(position, name, muscle, main_targeted_muscle, functional_relationship)
        order by position
    loop
        select * into existing_exercise
        from progressive_overload.exercises
        where user_id = target_user_id and lower(name) = lower(exercise_spec.name);

        if found then
            if existing_exercise.equipment_type <> 'kettlebell'
                or not existing_exercise.requires_weight then
                raise exception 'Existing exercise "%" is not a weighted kettlebell exercise; resolve the name conflict before importing', exercise_spec.name;
            end if;
            exercise_id := existing_exercise.id;
        else
            insert into progressive_overload.exercises (
                user_id, id, name, equipment_type, muscle, requires_weight, extra_fields
            ) values (
                target_user_id, gen_random_uuid()::text, exercise_spec.name,
                'kettlebell', exercise_spec.muscle, true,
                jsonb_build_object(
                    'mainTargetedMuscle', exercise_spec.main_targeted_muscle,
                    'functionalRelationship', exercise_spec.functional_relationship
                )
            ) returning id into exercise_id;
        end if;

        exercise_ids := array_append(exercise_ids, exercise_id);
    end loop;

    insert into progressive_overload.session_templates (user_id, id, name, rows)
    values (
        target_user_id,
        gen_random_uuid()::text,
        template_name,
        jsonb_build_array(
            jsonb_build_object(
                'id', 'full-body-kettlebell-a',
                'type', 'superset',
                'label', 'A',
                'exercises', jsonb_build_array(
                    jsonb_build_object('id', 'full-body-kettlebell-a1', 'exerciseId', exercise_ids[1]),
                    jsonb_build_object('id', 'full-body-kettlebell-a2', 'exerciseId', exercise_ids[2])
                )
            ),
            jsonb_build_object(
                'id', 'full-body-kettlebell-b',
                'type', 'superset',
                'label', 'B',
                'exercises', jsonb_build_array(
                    jsonb_build_object('id', 'full-body-kettlebell-b1', 'exerciseId', exercise_ids[3]),
                    jsonb_build_object('id', 'full-body-kettlebell-b2', 'exerciseId', exercise_ids[4])
                )
            ),
            jsonb_build_object(
                'id', 'full-body-kettlebell-c',
                'type', 'single',
                'exerciseId', exercise_ids[5]
            )
        )
    );
end;
$$;
