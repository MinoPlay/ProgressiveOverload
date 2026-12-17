create function progressive_overload.ascend_weighted_set_volume(p_weight numeric, p_reps integer)
returns numeric
language sql immutable strict set search_path = ''
as $$
    select case when p_weight = 0 then p_reps else p_weight * p_reps end;
$$;

revoke all on function progressive_overload.ascend_weighted_set_volume(numeric, integer)
    from public, anon, authenticated;

-- Replace only the volume terms in the existing goal and progression functions.
do $$
declare
    target record;
    definition text;
begin
    for target in
        select * from (values
            ('progressive_overload.ascend_start_session(text,date,jsonb)'::regprocedure, 'w.weight * w.reps', 'w', 1),
            ('progressive_overload.ascend_update_session_layout(text,integer,jsonb)'::regprocedure, 'w.weight * w.reps', 'w', 1),
            ('progressive_overload.ascend_finish_session_core(text,integer)'::regprocedure, 'w.reps * w.weight', 'w', 1),
            ('progressive_overload.ascend_project_progression_v1(boolean)'::regprocedure, 'w.weight * w.reps', 'w', 2),
            ('progressive_overload.ascend_evaluate_v2(boolean)'::regprocedure, 'r.weight * r.reps', 'r', 1)
        ) as functions(signature, expression, row_alias, occurrences)
    loop
        definition := pg_get_functiondef(target.signature);
        if cardinality(string_to_array(definition, target.expression)) <> target.occurrences + 1 then
            raise exception 'Unexpected volume calculation in %', target.signature;
        end if;
        execute replace(definition, target.expression,
            format('progressive_overload.ascend_weighted_set_volume(%1$s.weight, %1$s.reps)', target.row_alias));
    end loop;
end;
$$;
