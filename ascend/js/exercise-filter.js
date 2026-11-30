// Pure combined exercise catalog filtering.

/** Filter by equipment, muscle and text without modifying the source catalog. */
export function filterExercises(exercises, { equipment = '', muscle = '', query = '' } = {}) {
    const search = query.trim().toLocaleLowerCase();
    return exercises.filter(exercise =>
        (!equipment || exercise.equipmentType === equipment) &&
        (!muscle || exercise.muscle === muscle) &&
        (!search || `${exercise.name} ${exercise.muscle} ${exercise.equipmentType}`.toLocaleLowerCase().includes(search))
    ).slice().sort((a, b) => a.name.localeCompare(b.name));
}
