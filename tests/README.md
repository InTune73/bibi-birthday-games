# Game regression checks

Run `npm run lint`, `npm run typecheck`, and `npm run build` (or the Sites build helper).

The API suite uses a disposable local room and tests both games, team sessions,
host permissions, hidden answers, round transitions, scoring, configuration,
concurrent joins, and rejection recovery over a reused HTTP connection.
It refuses non-loopback targets. Do not point a local proxy at production.

Apply the two SQL migrations under `drizzle/` to a fresh local D1 preview as
described in the root README. Start the built Worker with a test-only host key:

```powershell
npm start -- --port 8787 --var BIBI_HOST_KEY:local-regression-only-0123456789abcdef
```

Then, in another shell:

```powershell
$env:TEST_HOST_KEY = 'local-regression-only-0123456789abcdef'
npm run test:api
```

`TEST_BASE_URL` optionally selects a different local origin. The suite leaves its
room closed for inspection and exits nonzero if any scenario fails.

## Browser checks

- Sign in, create/switch rooms, show and enlarge team QR codes.
- Join a team from its link, answer a Bibi question, refresh, lock, score and reveal.
- Start/clear the host countdown; changing phases or rounds resets it.
- Edit content while polling continues; confirm unsaved text survives and saving persists.
- Check both games and the team page at a 390 px viewport width.
- In Sound check, test a supported YouTube recording and its failure recovery.
  Owners may disable embedding; the game cannot override that restriction.
- Select a local audio file, save a valid cutoff, preview its automatic stop,
  refresh to restore it, and start a song round. A failed player must not open answers.
- Check the TV popup in a browser that supports separate windows and a second display.

Five Bibi answers intentionally remain unconfirmed. Verify they cannot be prepared
until the host supplies the real answers. Song timings need rehearsal on the actual
party laptop and speakers; changing recordings can change the correct cutoffs.
