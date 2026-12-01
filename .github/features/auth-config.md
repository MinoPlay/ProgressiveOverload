# Feature: Authentication & Configuration

## Purpose
Manages the public Supabase browser configuration and email magic-link session surfaced in the nav settings dropdown. Supabase is the only application data source.

## Key Files
- `js/config.js` — `CONFIG` constants, Supabase configuration check, and cache refresh action
- `js/supabase-auth.js` — email magic-link session handling
- `js/supabase-client.js` — configured browser client
- `index.html` — signed-out and signed-in settings states

## `CONFIG` Constants
```js
CONFIG.supabase         // { url, publishableKey, schema }
CONFIG.limits           // UI limits
CONFIG.toast            // toast timing
CONFIG.charts           // chart defaults and color palette
CONFIG.equipmentTypes   // equipment type definitions
CONFIG.defaultExercises // seed exercises for empty accounts
```

## Integration Points
- `App.initApp()` checks `isSupabaseConfigured()`, initializes `SupabaseAuth`, and opens settings when sign-in is required.
- `SupabaseAPI` scopes every query to `SupabaseAuth.getUserId()`.
- The settings dropdown calls `requestSupabaseMagicLink()` and `signOutSupabase()`.

## Rules & Constraints
- `CONFIG` is a module-level constant; do not mutate it at runtime.
- Only the public Supabase publishable key may be used in browser code.
- Supabase service-role credentials must never enter the browser bundle.

## Magic-link return URLs

Both apps send the requesting page's origin and pathname as `emailRedirectTo`. A login started at `http://localhost:3001/ascend/index.html` must return there, not to the production Site URL. Query strings and fragments are not copied.

The browser uses the hosted project in `js/config.js`; `supabase/config.toml` only configures a local Supabase stack. Supabase silently replaces a redirect URL that is not allowlisted with the Site URL, which sends local logins to GitHub Pages. In the hosted project's **Authentication → URL Configuration**, keep the Site URL as `https://minoplay.github.io/ProgressiveOverload` and allow these redirect URLs:

```text
https://minoplay.github.io/ProgressiveOverload/**
http://localhost:3001/**
http://127.0.0.1:3001/**
```

The first entry covers production, Ascend, and branch previews; the localhost entries are needed for `node server.js`.

In **Authentication → Email Templates → Magic Link**, the normal verification link uses `{{ .ConfirmationURL }}`. A customized template must preserve the requested redirect rather than hard-coding `{{ .SiteURL }}`. Do not replace verification with a direct link to the app. Request a fresh email after changing settings; previously generated links may retain the old destination. See [Supabase redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls).

## Shared browser sessions

The original app, Ascend, and updated branch previews share Supabase's existing project-specific session key on the same origin. `DeployEnv.getAuthStorage()` uses native localStorage methods captured before preview namespacing; only Supabase receives this adapter. Preferences, drafts, pending operations, and caches remain deployment-isolated. Both app shells hide account-specific views and reload once when the user ID changes, not when a token refreshes.

The unprefixed production session is canonical. Older preview-prefixed sessions are not promoted or deleted; preview-only users sign in once again. Historical preview deployments need this code merged and redeployed before they participate.

Shared authentication also means signing out or switching accounts affects other same-origin versions. Supabase's existing default sign-out scope still applies to server-side sessions. Localhost and GitHub Pages do not share browser storage; different schemes, hosts, ports, and browser profiles also have separate storage contexts. They still use the same account and backend data.

To verify manually, open both apps and multiple updated previews in one browser profile, sign in through one, and confirm the others load the same account. Verify sign-out and account switches remove stale account views without reload loops, while preview preferences and pending state remain isolated. Separately test a fresh local Ascend magic link and confirm it returns to `http://localhost:3001/ascend/index.html`. Do not record magic-link tokens.
