# Local development

## Purpose

Serve both static apps locally and run the repository's Node and Ascend browser regression tests.

## Entry Points

- `node server.js` in the repository root; optional [`dev-start.ps1`](../../dev-start.ps1) launcher; `npm test` and `npm run test:browser` in [`package.json`](../../package.json).
- [Regression tests](../../.github/workflows/tests.yml) runs both suites on pull requests.
- Main app: `http://localhost:3001/`; Ascend: `http://localhost:3001/ascend/index.html`.

## Expected Behavior

- [`server.js`](../../server.js) serves the app shell and static assets. It returns 404 for missing files and does not implement application API routes.
- The Node test runner discovers the suite in `test/` and `tests/`. Use `npm ci` to install dependencies for migration tooling or when required for tests.
- Playwright starts its own local server and runs Ascend at a 320px viewport using a synthetic account and backend responses. It does not need a Supabase project or credentials. Add focused Node cases for state and errors, and a browser case when changing a flow that crosses screens or relies on real browser behavior.

## Edge Cases & Constraints

- Use Node.js 22+ as documented in the [project README](../../README.md#local-installation). The PowerShell launcher currently opens port `3000`, while the Node server listens on `3001`; use the server's printed address.
- Running the static server doesn't provision an isolated backend. Make account edits only against an authorized test environment.

## Verification Recipe

1. Run `node server.js`, then in a second terminal run `curl.exe --fail --silent --output NUL http://localhost:3001/` and `curl.exe --fail --silent --output NUL http://localhost:3001/ascend/index.html` on Windows. Both should succeed. Stop the server you started.
2. Run `npm test`.
3. Run `npm ci`, `npx playwright install chromium`, then `npm run test:browser`. On Linux CI, use `npx playwright install --with-deps chromium` to install the system dependencies too.
