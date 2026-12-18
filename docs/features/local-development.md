# Local development

## Purpose

Serve both static apps locally and run the repository's automated JavaScript tests.

## Entry Points

- `node server.js` in the repository root; optional [`dev-start.ps1`](../../dev-start.ps1) launcher; `npm test` in [`package.json`](../../package.json).
- Main app: `http://localhost:3001/`; Ascend: `http://localhost:3001/ascend/index.html`.

## Expected Behavior

- [`server.js`](../../server.js) serves the app shell and static assets. It returns 404 for missing files and does not implement application API routes.
- The Node test runner discovers the suite in `test/` and `tests/`. Use `npm ci` to install dependencies for migration tooling or when required for tests.

## Edge Cases & Constraints

- Use Node.js 22+ as documented in the [project README](../../README.md#local-installation). The PowerShell launcher currently opens port `3000`, while the Node server listens on `3001`; use the server's printed address.
- Running the static server doesn't provision an isolated backend. Make account edits only against an authorized test environment.

## Verification Recipe

1. Run `node server.js`, then in a second terminal run `curl.exe --fail --silent --output NUL http://localhost:3001/` and `curl.exe --fail --silent --output NUL http://localhost:3001/ascend/index.html` on Windows. Both should succeed. Stop the server you started.
2. Run `npm test`.
