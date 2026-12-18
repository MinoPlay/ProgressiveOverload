# Branch previews and Pages deployment

## Purpose

Publish the default branch and let reviewers use branch versions without replacing production or sharing browser-local preview state.

## Entry Points

- Under `/ProgressiveOverload/`: default branch at `/ProgressiveOverload/`, preview index at `/ProgressiveOverload/preview/`, and branch apps under `/ProgressiveOverload/preview/<slug>/`. Append `ascend/index.html` to either app base to open Ascend.
- [Pages workflow](../../.github/workflows/pages.yml), [`js/deploy-env.js`](../../js/deploy-env.js); reference: [preview deployments](../../.github/features/preview-deployments.md).

## Expected Behavior

- Pushes, branch deletions, and manual dispatch rebuild the site from remote branches. The branch slug is lowercased and characters outside `a-z`, `0-9`, and `-` become `-`. Deleted branches no longer appear after a successful rebuild.
- Preview local and session storage and service-worker caches are namespaced. Repository-only material, including this Feature Map, is excluded from production and preview artifacts.

## Edge Cases & Constraints

- Branches that normalize to the same slug can collide. Browser-state isolation is not database isolation; verify the preview's backend before saving test data.
- Pages must use GitHub Actions and allow deployments from preview branches.

## Verification Recipe

1. Run `npm test -- tests/deploy-env.test.mjs`.
2. For a local artifact check, extract a branch containing the map into two disposable directories. Apply the workflow's `STRIP` list to each as `extract()` does and confirm `docs/features/` is gone while `index.html` and `ascend/index.html` remain.
3. On an existing authorized preview, use a different local preference from production, reload both, and confirm neither changed the other's preference.
