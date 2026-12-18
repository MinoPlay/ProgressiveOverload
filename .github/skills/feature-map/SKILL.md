---
name: feature-map
description: Maintain the ProgressiveOverload and Ascend Feature Map. Use before adding, changing, or removing user-facing behavior, screens, routes, Supabase APIs, operator commands, or background workflows, and when auditing the map.
---

# Maintain the Feature Map

1. Open the [feature index](../../../docs/features/README.md) before editing. Read the relevant feature docs and follow any links to specialized skills or technical references. For an unmapped feature, inspect the nearest entries and their source before deciding where it belongs.
2. In the same change, update the affected feature docs and reconcile the index whenever a feature, route, endpoint, command, workflow, or expected behavior changes. Review the index even if its rows still describe the change accurately. Add a row and a kebab-case document for a new feature, and update or remove obsolete rows and links for renamed or retired features. Leave unrelated entries alone.
3. Give each feature doc **Purpose**, **Entry Points**, **Expected Behavior**, **Edge Cases & Constraints**, and **Verification Recipe**. Use current code and tests as evidence for exact entry points and observable behavior. Keep the index to active features and link to existing technical references instead of duplicating them.
4. Run each affected feature's verification recipe after making changes. Validate changed links and report any manual or environment-dependent checks you couldn't run. Use local fixtures or an authorized test environment; don't dispatch live jobs or modify production data just to verify the map.
