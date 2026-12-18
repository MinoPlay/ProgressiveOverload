# Account and configuration

## Purpose

Sign in to either app by email and access the same account's training data.

## Entry Points

- `/` → Configuration (`#configNavTrigger`); `/ascend/index.html` → `#auth-view` when signed out or Insights profile when signed in.
- [`js/supabase-auth.js`](../../js/supabase-auth.js) calls Supabase Auth `signInWithOtp`, restores sessions, and signs out. Client configuration lives in [`js/config.js`](../../js/config.js) and [`js/supabase-client.js`](../../js/supabase-client.js).
- Reference: [auth configuration](../../.github/features/auth-config.md).

## Expected Behavior

- Request a magic link using an email address. A successful request tells the user to check their inbox; the link redirects to the requesting page's origin and path.
- The signed-in UI shows the account email. Signing out clears the session and leaves account data inaccessible. Progressive Overload's Configuration menu can also refresh the current deployment's app cache.

## Edge Cases & Constraints

- Blank email and provider errors are reported. Hosted delivery, provider limits, and allowed redirect URLs depend on the Supabase project configuration.
- Preview client state is isolated from production, but a preview can still use the same backend. Never put a service-role key into browser configuration.

## Verification Recipe

1. Run `npm test -- tests/supabase-auth.test.mjs tests/storage-init.test.mjs`.
2. With an authorized test mailbox and an allowlisted app URL, request and open a link, check the account and its data, then sign out. Repeat on the other app path and check that blank email produces an error without sending a request.
