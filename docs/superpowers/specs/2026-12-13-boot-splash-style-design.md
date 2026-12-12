# Boot splash style: plain by default, Relist-chan as a panel setting

Date: 2026-12-13 · Size: small change (short design)

## Intent

The first-paint splash shows Relist-chan, the anime mascot, to everyone. The
user wants the default loading to look more formal. Relist-chan becomes
something an admin turns on for the whole panel. The panel is shared with
other people, so the default should be the neutral one.

## Goals

- **Default ("plain") splash.** It is the same `BootSplash` cover, with the
  same readiness rules (`boot-readiness.ts`) and the same 15 s cap, but it
  shows only an antd `Spin` above the waiting label ("Checking sign-in",
  "Almost ready", …), with no title and no mascot (design A).
- **Plain mode shows loading only when loading is slow.** For the first
  ~400 ms the cover is an empty `colorBgLayout` surface. If the panel is ready
  before then, it appears with no spinner ever seen. Once the spinner fades
  in, it stays at least ~500 ms, so it never flashes. There is no 3 s minimum
  in plain mode.
- **Relist-chan mode keeps today's behaviour exactly.** It shows at once and
  stays at least 3 s (`BOOT_MIN_MS`), with a random look and the float and
  glow.
- **A new admin-only "Panel settings" page** sits in the sider's admin group
  next to Panel update. It has one switch, "Relist-chan loading screen", which
  is off by default. A change is audited.

## Non-goals and anti-goals

- No per-user choice, and no browser-only setting. The setting is panel-wide.
- No logo and no "Relist Panel" title on the plain splash.
- The cover stays. Plain mode must never reveal the half-loaded app
  underneath.
- No full-page loading after first paint (GUIDELINES §8 is unchanged).

## Approaches

- **Chosen: store on the server, report it with auth status, cache in the
  browser.**
  - Storage is a one-row `panel_settings` table, modelled on
    `panel_update_settings`.
  - Its value rides on `GET /api/auth/status`, the request every load already
    makes.
  - The web keeps the last-known value in `localStorage`, so the next load
    knows the style from its first frame.
  - On a fresh browser, the cover starts empty and picks its style once the
    status arrives. This is usually within the 400 ms blank window anyway.
  - Others see an admin's change on their next load.
- **Rejected: a separate pre-sign-in endpoint for the setting.** It adds a
  request to every load and gains nothing over the cache.
- **Rejected: a browser-only setting.** It would make the choice per person,
  not per panel.
- **Placement.** The user picked a new Panel settings page over a card on the
  Panel update page, because the switch has nothing to do with version
  updates.

## Decided with the user

- The setting is panel-wide.
- The plain look is design A: a spinner and a label.
- The blank window comes first in plain mode, and Relist-chan mode is
  unchanged.
- The setting has its own Panel settings page.

## Calls I made (check these)

- **Timings.** The blank window is 400 ms and the minimum spinner time is
  500 ms. They are constants next to `BOOT_MIN_MS`, set by feel, not
  measured.
- **Where the flag sits.** It is reported only in the authenticated body of
  `/api/auth/status`, as `bootSplash: 'plain' | 'relist-chan'`. Signed-out
  visitors rely on the cached value; the splash only matters to signed-in
  users anyway.
- **The setting's shape.** It is stored as a style enum, not a boolean, so a
  third style needs no migration.
- **Reading and writing it.**
  - `GET` and `PUT /api/panel-settings` are admin-only (`internal/authz`).
  - A `PUT` writes an audit event.
  - The page reads with SWR and saves on toggle, with the switch's own
    loading state and a one-line message ("Relist-chan loading screen on").
- **Reduced motion.** In plain mode, `prefers-reduced-motion` keeps the
  spinner static.
- **Docs.**
  - GUIDELINES §8's splash line is updated.
  - A short ADR records the setting.
  - CONTEXT.md gets a line if the glossary names the splash.

## Left to the builder

- The migration number, Go package placement (a small `panelsettings`
  package or alongside an existing one), and wiring into `auth.Service`.
- Tests:
  - the plain/relist-chan readiness timing, kept pure in `boot-readiness.ts`
  - the splash rendering per style
  - the settings page toggle
  - the Go handler, including authz and audit
- An e2e check: turn the switch on and reload, and Relist-chan shows.
