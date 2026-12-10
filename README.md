# Basketball Scoreboard

NodeCG package for a home team plus any number of opponents. It ships with
neutral Home/Away placeholders and empty rosters, so team names, colours, logos
and players are all set up from the dashboard. One OBS output drives the
scorebug, the matchup splash, the flyout, the lower third and the full-screen
player splash.

## Install

Clone the repository anywhere inside your NodeCG `bundles/` directory and
restart NodeCG. The folder name does not matter; the bundle name comes from
`package.json` (`basketball-scoreboard`).

## URLs

| What | URL |
| --- | --- |
| Game-day board (iPad) | `http://<host>:9090/bundles/basketball-scoreboard/dashboard/control.html?standalone=1` |
| Library (teams, rosters, CSV, media) | `http://<host>:9090/bundles/basketball-scoreboard/dashboard/library.html?standalone=1` |
| OBS browser source | `http://127.0.0.1:9090/bundles/basketball-scoreboard/graphics/output.html` |

`output.html` stacks the same five graphics in one page: scorebug z6 (hidden
only while a full-screen splash is up), player splash z4, flyout z3, lower
third z2, matchup splash z1. Add it once
in OBS at 1920x1080. Do not add the individual graphics as separate sources —
they would double up.

The dashboard panels ("Basketball Game Day" and "Basketball Library") expose the
same two pages inside NodeCG. `?standalone=1` is only needed when opening the
page directly, outside the dashboard.

## Previews

### Dashboard — program monitor
A floating **PROGRAM OUTPUT** card sits above the bottom-right of the dock on
the game-day board. Click the **PREVIEW** button in the dock to toggle it, or
the **✕** on the card to close it. It shows a live, scaled-down `output.html`
(the exact composite OBS renders) at 320×180. The card overlays the board
instead of pushing it up, so rosters keep their full height. The open/closed
state is remembered in `localStorage` (`bb.previewOpen.v1`) and defaults to
closed. It is an `output.html` page, so opening it starts five extra graphic
iframes; the toggle is there when you want a program check, not as a permanent
cost.

### Library — Graphics tab
The Library has a **GRAPHICS** tab with two sections:

1. **Program output** — a large live monitor (up to 1100px wide, 16:9) of
   `output.html`. It lazy-loads on first open so it doesn't cost anything
   until you need it.
2. **Graphics gallery** — individual previews of every graphic, each rendered
   by the real graphic page with `?preview=1`. Off-air overlays show sample
   content; the scorebug and splashes use live data.

| Graphic | Viewport | Notes |
| --- | --- | --- |
| Scorebug | 600×224 | Cropped to the bug so it's readable |
| Matchup splash | 1920×1080 | Full frame |
| Flyout | 640×320 | Cropped to the bug's top edge |
| Lower third | 1100×260 | Cropped to the bottom-left |
| Player splash | 1920×1080 | Full frame |

#### Preview mode (`?preview=1`)
All five graphics accept `?preview=1` (e.g.
`../graphics/flyout.html?preview=1`). In preview mode they:
- Read live replicant data (team colours, names, rosters) so the sample
  always matches the current teams.
- **Never write back** to replicants — they cannot hide or alter an on-air
  graphic.
- Skip auto-hide timers.
- Show a built-in sample when the real overlay is off air:
  - Lower third: `PLAYER NAME / POSITION / STAT LINE`
  - Flyout: `FOUL / PLAYER NAME / 2ND FOUL · TEAM 4`
  - Splash / player splash: existing sample data
  - Scorebug: live scoreboard data

## Scorebug

The bug is authored at the reference image's native **3000×1000** and scaled to
**600×200** (0.20), centred 24px above the bottom of the 1920×1080 canvas. It
has two tiers: a 505px score bar split diagonally, and a 350px status bar split
into home fouls, clock (44%) and away fouls.

- Both sides are tinted from the team colour, blended toward black so white text
  stays legible. Home falls back to white, away to black.
- Logos are hidden cleanly when a team has none; the team text expands to fill
  the space instead of leaving an empty box.
- The black seam is anchored on the scorebug centre where the clock sits and
  leans right going up, matching the reference. The centre identifier space
  stays hidden.
- Fouls show the word **FOULS** with the count as a numeral beside it, scaled to
  fill the panel. When bonus is on the FOULS label swaps in place to a yellow
  **BONUS** tag.
- Five white timeout bars span each side under the team name/logo in the top
  tier — deliberately thicker than the reference — and go dark once spent. The
  slot count is set on the game-day board (1–7, default 5); bars keep their
  five-slot width when fewer are set, and compress to fit when more are.
- The game clock fills the lower tier; when the shot clock is visible the game
  clock steps aside and shrinks. The shot clock has a dashboard toggle and also
  hides itself while parked at a full 24.
- Possession shows as an arrow beside that team's score.
- **TEAM TEXT** switches between abbreviations (`HOM`) and full names
  (`HOME TEAM`), auto-shrinking to fit.
- The centre badge image and its two text lines are set in
  **Library → Branding** and update live. The badge is currently **hidden**
  (a two-digit score ran underneath it); remove the `#badge { display:none; }`
  rule in `graphics/scoreboard.html` to bring it back.

The lower third and flyout sit above the bug, so their anchors move with its
height. The lower third's name line runs wider (up to 1760px), uses a lighter
outline and open tracking so long names no longer merge together.

## Flyouts

All flyouts are hard-edged black panels with an 8px team-colour bar, Anton
titles and no border, radius or shadow. They are compact tabs seated on the
scorebug's top edge and rise from behind it: home and away are exactly half the
bug wide and sit over their own panel, centre sits over the clock. Team colours
are capped at 55% lightness so white text stays legible.

Automatic flyouts are deliberately one-line and terse; only the custom editor
shows longer text.

- **Timeout** — fired by the 30s / FULL buttons: **FULL TIMEOUT** or
  **30s TIMEOUT**, 5s.
- **Foul** — **FOUL**, or **FOULED OUT** at five, 4–4.5s.
- **RUN** — operator-pressed **N-0 RUN** for the current scoring run, 4s.
- **Custom** — operator editor (card / one-line / centre) with saved presets,
  1–10s hold.

One slot only: manual (operator) > timeout > foul-out > foul. Equal priority
replaces; a lower-priority event is dropped while something is on air.

## First run

The extension seeds **Home** and **Away** teams with empty rosters. Everything
else — opponents, players, logos, photos — is created from the Library:

1. **Teams** — rename the default teams or add your own. Tick *Home team* for
   your own team(s); opponents stay unticked.
2. **Rosters & Season** — pick a team, add players (name, number, position,
   photo), edit season totals.
3. **Media** — upload logos and transparent player cutouts, then assign them
   with the *Team logo* / *Player photo* buttons. Everything lives in the
   shared `/media` bundle, so other sports see the same files.

## Game day (iPad)

- Tap the **HOME** or **AWAY** selector to choose the active teams. Switching
  mid-game resets score, clocks, fouls and game stats after a confirmation.
- Score controls: **+1 / +2 / +3** for quick basket entries, **−** to take one
  back, or tap the big number to type an exact score.
- Tap a player row to open their stat sheet:
  - **Points** update the team score at the same time.
  - **Fouls** update team fouls. 5 personal fouls shows `OUT`.
  - **Rebounds / assists** are player-only.
  - **Full splash** and **Lower Third** fire the graphics.
- Each team column shows only the five players on court, sorted by jersey
  number, with a live `MIN` readout. **SUBSTITUTION** under the five rows opens
  the full roster split into ON COURT and BENCH. Tap the player coming off,
  then the player coming on. Players with 5 fouls can be removed but not put
  back in. **AUTO-FILL** puts the first five eligible by number on the floor;
  **SAVE STARTERS** stores the current five for the next game.
- Starting fives are also set in **Library → Rosters & Season** with the star
  toggle (max 5). New Game and a team switch load the saved five and reset the
  game minutes.
- Team fouls, bonus, timeouts and possession are on each team column. Bonus is
  fully manual and also turns on automatically when team fouls reach 5.
- Team fouls reset when you enter Q2, Q3 and Q4. They carry through overtime
  (Q4 → OT → OT2 → OT3) until a new game.
- Timeouts: **30s** and **FULL** are the normal buttons — each spends one
  timeout and fires a TIMEOUT flyout (team name + remaining count) that
  auto-hides after 5 seconds. Home timeouts slide in from the left of the
  scorebug, away timeouts from the right. **RUN** fires the current scoring run
  as a one-line flyout. The **− / + / SET** controls are corrections only; −
  and + ask for confirmation and never touch the flyout.
- Clocks: tap the big number to type a value (`930` or `9:30` both work), tap
  START/STOP to run. Shot clock resets to 24.
- **Undo** steps back through scoreboard/roster/game-log changes (40 deep).
- **New Game** zeroes scores, clocks, fouls, game minutes and every player's
  game stats but keeps rosters, starting fives and season totals.
- **Finalize** opens a checklist (default-checked for anyone with a nonzero
  stat or any minutes played). Checked players get +1 GP and their game stats
  and minutes are added to season totals; every game stat and game minute is
  then zeroed and the game is appended to the log. Only finalize home games —
  away games can be added manually in the Library game log.
- **EDIT FLYOUT** opens the flyout editor: card, one-line or centre layout,
  kicker/title/subtitle, home/away/neutral accent, hold time and saved presets.
  **SHOW** fires it and **HIDE** clears it. Manual flyouts always outrank
  automatic ones; fouls and timeouts replace each other by priority and drop
  lower-priority events while one is on air.
- **LOWER THIRD** opens the lower-third editor: name, position band, a stat-line
  dropdown (game PTS/REB/AST, season averages or totals, or Custom), hold
  seconds and a HOME/AWAY colour source. **SHOW** flies it in above the
  scorebug and pushes the scorebug down out of frame for the duration; both
  return when it hides after the hold time (default 9s) or with **HIDE**.
  Opened from a player sheet it pre-fills that player's name, position and
  stats. The **Library → Lower Thirds** tab is the same graphic with a fully
  free-text editor, so arbitrary announcements can be flown without a player.
- **SCHEDULE** in the graphics dock remains a reserved placeholder (disabled):
  a future upcoming-games list and an on-air "next game" graphic.

## Season stats and CSV

Season stats are never touched by live statkeeping. They change only when a
home game is finalized, when edited in **Rosters & Season**, or via CSV import.

Export gives `team,gender,player,number,position,games,points,rebounds,assists,ppg,rpg,apg,minutes,mpg`.
Import needs `team` plus `player` and/or `number`. Totals (`games/gp`,
`points/pts`, `rebounds/reb`, `assists/ast`, `minutes/min`) or averages (`ppg`,
`rpg`, `apg`, `mpg`) are accepted. Minutes may be decimal and are stored as
whole seconds. Teams match by name or abbreviation, players by jersey number
first and exact name second. Matched players are overwritten, so re-importing
the same file is safe; a CSV without minutes columns leaves existing season
minutes untouched.

## Splash defaults

**Library → Splash** sets the plate background, stat accent colour and hold
time used by every player splash. The default plate is
`/media/file/Basketball/Backgrounds/clean-plate.png`. Player photos should be
transparent PNG/WebP cutouts; logos can be images or looping MP4/WebM.

## Foul rules encoded

- Bonus at 5 team fouls per quarter (no 1-and-1), manually overridable.
- Team fouls reset each regulation quarter, carry through all overtimes.
- 5 personal fouls = player out.

## Operations

Extension code, replicants and schemas load at NodeCG start. After changing
`extension/`, `schemas/` or adding replicants, restart the service as root:

```bash
sudo systemctl restart nodecg.service
```

The bundle keeps **five replicants**, sized so a change only travels to the
pages that render it:

| Replicant | Holds | Main consumers |
| --- | --- | --- |
| `scoreboard` | Scores, fouls, timeouts, clocks, period, view | Scorebug, matchup splash |
| `game` | On-court five, play time, accrual anchor (dashboard only) | Game-day board, Library |
| `roster` | Teams, players, season totals, starting fives | Game-day board, Library |
| `gameLog` | Final game rows | Library |
| `overlays` | Splash config, flyout, lower third, player splash, branding | Overlays, scorebug badge |

Logos and photos are stored as `/media/file/...` URLs by the media-library
bundle, never inline base64. A score tap is therefore a few hundred bytes
instead of a few hundred kilobytes.

Clock state is `{seconds, running, startedAt}`. While a clock runs, dashboards
and graphics interpolate the display locally from `startedAt` (the game clock
shows tenths under a minute, e.g. `0:47.3`); the extension
writes only when a clock starts, stops, is set, or reaches zero. The extension
stamps `startedAt` with server time when a clock starts, so a dashboard whose
own clock is skewed cannot put the start instant in the wrong frame (which
would leave other clocks static at the start value and make STOP jump back).
Stopping is client-authoritative: the dashboard that presses STOP freezes
its displayed value into `seconds`, the extension adopts that value verbatim
(no server-side re-derivation), and player play time is credited by the
client's delta (run start value minus frozen value) so minutes always agree
with the clock the operator stopped on. Every dashboard and OBS source then
shows the same stopped time. Clients measure a one-round-trip offset
(`bb:time`, error-first ack) so a machine with a skewed clock still tracks the
server.

On upgrade from the merged `bb` layout, the extension copies the old sections
into the new replicants once at boot (tracked by `meta.splitVersion`), then
clears `bb`. The old SQLite row is left empty for rollback and is never
written again.

Dashboard and graphics files (`dashboard/`, `graphics/`) are hot-reloaded and
only need a browser refresh. `package.json` changes need the same restart as
the extension.
