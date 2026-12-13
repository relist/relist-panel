# Boot Splash Style Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the first-paint splash a plain spinner by default. It appears
only when loading takes more than 400 ms. Relist-chan becomes a panel-wide
setting that admins turn on from a new Panel settings page.

**Architecture:**
- A one-row `panel_settings` table, owned by a new `internal/panelsettings`
  package, serves admin-only `GET`/`PUT /api/panel-settings`.
- `GET /api/auth/status` also reports the value as `bootSplash`.
- The web caches the last value in `localStorage`, so the splash knows its
  look from the first frame.
- `BootSplash` and `BootGate` take a `look`:
  - `relist-chan` behaves exactly as today.
  - `plain` shows an empty cover until 400 ms of page time, then fades in an
    antd `Spin` and the label, and keeps that up for at least 500 ms.

**Tech Stack:**
- Server: Go with `net/http` ServeMux, SQLite with goose migrations.
- Web: React and antd 6, SWR, Vitest with Testing Library.
- e2e: Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-boot-splash-style-design.md`

## Global Constraints

- The style values are exactly `plain` and `relist-chan`. The default is
  `plain`. The JSON field is `bootSplash` everywhere: the API, the status
  body and the TS types.
- The TS type is `BootSplashLook = 'plain' | 'relist-chan'`. The React prop is
  `look`, never `style`.
- The timings are `PLAIN_REVEAL_MS = 400` and `PLAIN_MIN_VISIBLE_MS = 500`,
  both in `web/src/app/boot-readiness.ts`. `BOOT_MIN_MS` (3000) and
  `BOOT_CAP_MS` (15000) are unchanged.
- Relist-chan mode must behave byte-for-byte as today. Existing `BootGate`
  and `BootSplash` tests stay green with `look="relist-chan"`.
- Both looks keep `role="status"` and `aria-label="Loading"` on the cover from
  its first frame, including the blank window. They keep the app under it
  `inert`.
- The routes are admin-only and are not in `authz.Routes`. The audit action
  is `panel_settings.update`.
- The UI copy is:
  - Page title: "Panel settings".
  - Card title: "Loading screen".
  - Switch label: "Relist-chan loading screen".
  - Success messages: "Relist-chan loading screen on" and "Relist-chan
    loading screen off".
- Before touching `web/`, read Ant Design's `llms.txt` and the Switch and Spin
  docs (AGENTS.md), and check props against the installed `antd`.
- Commits use Conventional Commits with no scope, and end with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **The setting can't be read during the status call.** Sign-in must still
   work, with `bootSplash` left out of the body. A cosmetic setting must never
   lock people out. (Task 2)
2. **`localStorage` holds a stale or garbage value**, such as `"anime"` or `""`.
   The splash falls back to `plain`. (Task 3)
3. **`localStorage` throws**, for example when storage is disabled. Reading
   gives `null` and writing is a no-op, with no crash at first paint.
   (Task 3)
4. **The panel is ready just after the reveal**, at about 450 ms. The splash
   must stay until 900 ms rather than flash. Ready at 399 ms, it leaves
   without ever showing the spinner. (Task 3, pure; Task 4, gate)
5. **`RequireAuth` hands the splash to `BootGate` at about 300 ms in plain
   mode.** The 400 ms window counts from page load, not from either mount, so
   the hand-over must not restart it. (Task 4)

---

### Task 1: Panel settings store and admin API (server)

**Files:**
- Create: `internal/migrations/00059_panel_settings.sql`
- Create: `internal/panelsettings/store.go`
- Create: `internal/panelsettings/http.go`
- Test: `internal/panelsettings/store_test.go`
- Test: `internal/panelsettings/http_test.go`
- Modify: `internal/authz/routescan_test.go` (`adminOnly`)
- Modify: `internal/authz/actions.go`
- Modify: `internal/httpapi/httpapi.go`

**Interfaces:**
- Produces:
  - `type BootSplash string`, with consts `BootSplashPlain = "plain"` and
    `BootSplashRelistChan = "relist-chan"`
  - `var ErrInvalidBootSplash`
  - `NewStore(db *sql.DB) *Store`
  - `(*Store) BootSplash(ctx context.Context) (BootSplash, error)`
  - `(*Store) SetBootSplash(ctx context.Context, v BootSplash) error`, which
    returns `ErrInvalidBootSplash` for any other value
  - `New(db *sql.DB) *Service`
  - `(*Service) Store() *Store`
  - `(*Service) RegisterRoutes(mux *http.ServeMux)`
- The HTTP shape is `{"bootSplash":"plain"}` for both the GET response and
  the PUT body and response.

- [ ] **Step 1: Write failing tests**

  Follow `internal/accesslog/http_test.go`, with
  `database.OpenAndMigrate(t.TempDir()/panel.db)`.

  - `TestBootSplashDefaultsToPlain`: a fresh DB gives `BootSplashPlain`.
  - `TestSetBootSplashRoundTrips`: after setting `relist-chan`, a read gives
    `relist-chan`.
  - `TestSetBootSplashRejectsUnknown`: `SetBootSplash(ctx, "anime")` returns
    an error for which `errors.Is(err, ErrInvalidBootSplash)` holds, and the
    stored value stays `plain`.
  - `TestGetPanelSettings`: `GET /api/panel-settings` returns 200 with
    `{"bootSplash":"plain"}`.
  - `TestPutPanelSettings`: a PUT of `{"bootSplash":"relist-chan"}` returns
    200 with the same body, and a following GET says `relist-chan`.
  - `TestPutPanelSettingsRejects`: each of these gives 400 and leaves the
    value unchanged:
    - `{"bootSplash":"anime"}`
    - `{}`
    - `not json`
    - `{"bootSplash":"plain","x":1}`, because the decoder uses
      `DisallowUnknownFields`

- [ ] **Step 2: Run and see them fail**

  Run: `go test ./internal/panelsettings/...`

  Expected: FAIL (the package does not exist).

- [ ] **Step 3: Implement the migration and the package**

  The migration follows `00029_access_log_settings.sql`:
  - table `panel_settings` with `id INTEGER PRIMARY KEY CHECK (id = 1)`
  - `boot_splash TEXT NOT NULL DEFAULT 'plain' CHECK (boot_splash IN ('plain','relist-chan'))`
  - `INSERT INTO panel_settings (id) VALUES (1)`
  - a goose Down that drops the table

  The handlers follow `accesslog`'s `getSettings`/`putSettings`, with a
  `4<<10` `MaxBytesReader`.

  Add a package doc comment that names ADR-0054.

- [ ] **Step 4: Register the routes as admin-only and audited**

  - Add `"GET /api/panel-settings"` and `"PUT /api/panel-settings"` to
    `adminOnly` in `routescan_test.go`, next to the panel-update entries.
  - Add `"PUT /api/panel-settings": "panel_settings.update"` to `Actions`,
    next to `panel_update.settings_update`.
  - In `httpapi.go`, construct `panelsettings.New(db)` once and call
    `RegisterRoutes(mux)` on it. Keep the value for Task 2.

- [ ] **Step 5: Run the tests and see them pass**

  Run: `go test ./internal/panelsettings/... ./internal/authz/... ./internal/httpapi/...`

  Expected: PASS. `TestEveryRouteIsClassified` and
  `TestEveryChangeHasAnAction` included.

- [ ] **Step 6: Commit**

  Commit as `feat: store the boot splash style as a panel setting`.

### Task 2: Auth status reports the style (server)

**Files:**
- Modify: `internal/auth/auth.go`
- Modify: `internal/httpapi/httpapi.go`
- Test: `internal/auth/boot_splash_test.go`

**Interfaces:**
- Consumes: `(*panelsettings.Store) BootSplash` from Task 1.
- Produces:
  - `(*auth.Service) WithBootSplash(fn func(context.Context) (string, error)) *auth.Service`
  - When the caller is authenticated and `fn` is non-nil and succeeds, the
    status body has `"bootSplash": "<value>"`.
  - Otherwise the key is absent.

- [ ] **Step 1: Write failing tests**

  Set up the service the way `version_test.go` and `user_context_test.go` do.

  - `TestStatusReportsBootSplashWhenSignedIn`: with
    `WithBootSplash(func(...) { return "relist-chan", nil })`, the signed-in
    status body has `bootSplash == "relist-chan"`.
  - `TestStatusOmitsBootSplashWhenSignedOut`: the key is absent for a
    signed-out caller.
  - `TestStatusSurvivesBootSplashError`: the fn returns an error. The status
    is 200, `authenticated == true`, and the `bootSplash` key is absent.
    (Review Focus 1)

- [ ] **Step 2: Run and see them fail**

  Run: `go test ./internal/auth/ -run BootSplash`

  Expected: FAIL (`WithBootSplash` is undefined).

- [ ] **Step 3: Implement**

  - Add a `bootSplash` field and its `With…` setter, in the same style as
    `WithApprover`.
  - In `status`, inside the `if authenticated` block, call the fn.
  - On error, run `log.Printf("auth: boot splash: %v", err)` and leave the key
    out.

- [ ] **Step 4: Wire it up**

  In `httpapi.go`, call:

  ```go
  authService.WithBootSplash(func(ctx context.Context) (string, error) {
      v, err := panelSettings.Store().BootSplash(ctx)
      return string(v), err
  })
  ```

- [ ] **Step 5: Run the tests and see them pass**

  Run: `go test ./internal/auth/... ./internal/httpapi/...`

  Expected: PASS.

- [ ] **Step 6: Commit**

  Commit as `feat: report the boot splash style in auth status`.

### Task 3: Look plumbing and plain timing (web, pure parts)

**Files:**
- Modify: `web/src/data/api.ts`
- Modify: `web/src/data/store.tsx`
- Create: `web/src/app/boot-look.ts`
- Modify: `web/src/app/boot-readiness.ts`
- Test: `web/src/app/boot-look.test.ts`
- Test: `web/src/app/boot-readiness.test.ts`

**Interfaces:**
- Produces, in `api.ts`:
  - `export type BootSplashLook = 'plain' | 'relist-chan'`
  - `AuthStatus.bootSplash?: BootSplashLook`
  - `export type PanelSettings = { bootSplash: BootSplashLook }`
  - `api.panelSettings(): Promise<PanelSettings>`, which is
    `GET /api/panel-settings`
  - `api.savePanelSettings(s: PanelSettings): Promise<PanelSettings>`, which
    is a `PUT` to the same path
- Produces, in `store.tsx`: `AuthState.bootSplash?: BootSplashLook`, set by
  both `setAuth` calls that read a status (`loadAuthStatus` and `signIn`).
- Produces, in `boot-look.ts`:
  - `BOOT_LOOK_KEY = 'relist.bootSplash'`
  - `readCachedBootLook(): BootSplashLook | null`
  - `cacheBootLook(look: BootSplashLook): void`
  - `useBootLook(): BootSplashLook`. It returns
    `auth.bootSplash ?? readCachedBootLook() ?? 'plain'`, and caches
    `auth.bootSplash` in an effect whenever it is present.
- Produces, in `boot-readiness.ts`:
  - `PLAIN_REVEAL_MS = 400`
  - `PLAIN_MIN_VISIBLE_MS = 500`
  - `plainLeaveDelay(pageMs: number): number`, the time until a plain splash
    may leave, measured on the page clock (`performance.now()`)

- [ ] **Step 1: Write failing tests**

  `boot-readiness.test.ts`, `describe('plainLeaveDelay')`:

  ```ts
  expect(plainLeaveDelay(0)).toBe(0);
  expect(plainLeaveDelay(399)).toBe(0);    // never revealed: leave at once
  expect(plainLeaveDelay(400)).toBe(500);  // just revealed: stay the minimum
  expect(plainLeaveDelay(450)).toBe(450);  // Review Focus 4
  expect(plainLeaveDelay(900)).toBe(0);
  expect(plainLeaveDelay(5000)).toBe(0);
  ```

  `boot-look.test.ts` (jsdom):
  - `cacheBootLook('relist-chan')` followed by `readCachedBootLook()` gives
    `'relist-chan'`.
  - With nothing stored, the read gives `null`.
  - The stored values `'anime'` and `''` read as `null`. (Review Focus 2)
  - When `Storage.prototype.getItem` and `setItem` are spied to throw, the
    read gives `null` and `cacheBootLook` does not throw. (Review Focus 3)

- [ ] **Step 2: Run and see them fail**

  Run: `pnpm --dir web test src/app/boot-readiness.test.ts src/app/boot-look.test.ts`

  Expected: FAIL.

- [ ] **Step 3: Implement**

  - `plainLeaveDelay` is
    `pageMs < PLAIN_REVEAL_MS ? 0 : Math.max(0, PLAIN_REVEAL_MS + PLAIN_MIN_VISIBLE_MS - pageMs)`.
  - Wrap the `localStorage` access in try/catch.
  - Add the api methods and types, and the store field.

- [ ] **Step 4: Run the tests and see them pass**

  Run: `pnpm --dir web test src/app && pnpm --dir web typecheck`

  Expected: PASS.

- [ ] **Step 5: Commit**

  Commit as `feat: carry the boot splash look to the web`.

### Task 4: Plain splash and gate timing (web)

**Files:**
- Modify: `web/src/app/BootSplash.tsx`
- Modify: `web/src/app/BootSplash.css`
- Modify: `web/src/app/BootGate.tsx`
- Modify: `web/src/app/RequireAuth.tsx`
- Create: `web/src/app/BootSplash.test.tsx`
- Test: `web/src/app/BootGate.test.tsx`

**Interfaces:**
- Consumes: from Task 3, `BootSplashLook`, `useBootLook`,
  `plainLeaveDelay`, `PLAIN_REVEAL_MS` and `PLAIN_MIN_VISIBLE_MS`.
- Produces:
  - `BootSplash({ label, look, leaving?, fadeMs? })`
  - `BootGate({ lockSettled, look, children })`

  `look` is required on both, so the compiler finds every caller.
  `RequireAuth` reads `useBootLook()` once and passes it to both.

- [ ] **Step 1: Write failing tests**

  Drive time with `vi.useFakeTimers()`. If the installed Vitest does not fake
  `performance.now` by default, pass
  `toFake: ['setTimeout', 'clearTimeout', 'performance']`.

  `BootSplash.test.tsx`:
  - With `look="relist-chan"`, the splash renders the mascot `img`.
  - With `look="plain"`:
    - It renders no `img`.
    - It renders an antd spinner (`.ant-spin`) and the label text.
    - It still has `role="status"` and the name `Loading`.
  - At page time 100, the plain content's
    `--rp-boot-reveal-delay` is `300ms`.
  - At page time 1000, it is `0ms`.

  `BootGate.test.tsx`:
  - Change every existing case to `look="relist-chan"`, unchanged otherwise.
  - Add `describe('plain')`:
    - **Ready immediately:** the gate leaves without waiting `BOOT_MIN_MS`.
      After `BOOT_FADE_MS`, the splash is gone.
    - **Ready at 450 ms page time:** the splash is still present at 899 ms
      and gone after 900 ms plus `BOOT_FADE_MS`. (Review Focus 4)
    - **The cap still applies:** a hold that never releases goes at
      `BOOT_CAP_MS`.
    - **Hand-over keeps the page clock:** render `<BootSplash look="plain">`
      at 300 ms, then swap in `<BootGate look="plain">`. The gate's content
      reveal delay is `100ms`, not `400ms`. (Review Focus 5)

- [ ] **Step 2: Run and see them fail**

  Run: `pnpm --dir web test src/app/BootSplash.test.tsx src/app/BootGate.test.tsx`

  Expected: FAIL.

- [ ] **Step 3: Implement**

  **`BootSplash`, plain look.** Same cover and root attributes, with these
  children:

  ```
  <div className="rp-boot__plain"> <Spin /> <Typography.Text type="secondary">{label}</Typography.Text> </div>
  ```

  - There are no dots.
  - `--rp-boot-reveal-delay` is
    `Math.max(0, PLAIN_REVEAL_MS - performance.now())`, taken once in
    `useState`.

  **`BootSplash`, relist-chan look.** Unchanged; keep the per-load mascot pick
  at module level.

  **CSS.**
  - `.rp-boot__plain` is a column with `gap: 12px` and `opacity: 0`, using
    `animation: rp-boot-reveal 150ms ease-out forwards` with
    `animation-delay: var(--rp-boot-reveal-delay)`.
  - Under `prefers-reduced-motion`, keep the delay but set the duration to
    `1ms`, and stop `.rp-boot__plain .ant-spin-dot`'s animation.

  **`BootGate`.**
  - For `relist-chan`, `minShown` stays the existing `BOOT_MIN_MS` timer.
  - For `plain`, when `bootWaitingOn` would otherwise be ready, compute
    `plainLeaveDelay(performance.now())`. If it is 0, leave. Otherwise,
    schedule a re-check after that delay; while waiting, the label is
    `ALMOST_READY`.

- [ ] **Step 4: Run the tests and see them pass**

  Run: `pnpm --dir web test src/app && pnpm --dir web typecheck`

  Expected: PASS, the `RequireAuth` tests included.

- [ ] **Step 5: Commit**

  Commit as `feat: plain boot splash that shows only when loading is slow`.

### Task 5: Panel settings page (web)

**Files:**
- Create: `web/src/pages/PanelSettingsPage.tsx`
- Test: `web/src/pages/PanelSettingsPage.test.tsx`
- Modify: `web/src/app/paths.ts`, adding `panelSettings: '/panel-settings'`
  and `{ path: 'panel-settings' }` in `routePaths` after `panel-update`
- Modify: `web/src/app/routes.tsx`, adding the `'panel-settings'` element
- Modify: `web/src/app/AppShell.tsx` to add:
  - the "Panel" group item `{ key: 'panel-settings', icon: <SettingOutlined />, label: 'Panel settings' }`,
    after Panel update
  - the `onMenuClick` entry
  - the selected-key mapping
  - the breadcrumb, "Overview › Panel settings"
- Test: `web/src/app/AppShell.test.tsx`

**Interfaces:**
- Consumes:
  - from Task 3, `api.panelSettings`, `api.savePanelSettings`,
    `PanelSettings` and `cacheBootLook`
  - `PageHeader` from `components/primitives`
- Produces: `export function PanelSettingsPage()`.

- [ ] **Step 1: Write failing tests**

  Mock `api` the way `PanelUpdatePage.test.tsx` does, wrapped in
  `<SWRConfig value={{ provider: () => new Map() }}>` and `<App>`.

  - **Loading:** while `panelSettings` is pending, a skeleton shows.
  - **Loaded:** the switch named "Relist-chan loading screen" is unchecked
    for `plain` and checked for `relist-chan`.
  - **Turning it on:**
    - `savePanelSettings` is called with `{ bootSplash: 'relist-chan' }`.
    - The switch shows loading while the call is pending.
    - On success, the message "Relist-chan loading screen on" appears, the
      switch is checked, and `localStorage['relist.bootSplash']` is
      `'relist-chan'`.
  - **Save fails** (an `ApiError`):
    - An error `Alert` shows on the page.
    - The switch returns to its previous state.
    - The cache is unchanged.
  - **Load fails:** an error `Alert` shows with a `Retry` button, and
    clicking it calls `panelSettings` again.

  In `AppShell.test.tsx`, an admin sees a "Panel settings" link with
  `href="/panel-settings"`. Mirror the existing `/panel-update` assertion.

- [ ] **Step 2: Run and see them fail**

  Run: `pnpm --dir web test src/pages/PanelSettingsPage.test.tsx src/app/AppShell.test.tsx`

  Expected: FAIL.

- [ ] **Step 3: Implement**

  The page is:
  - `PageHeader` with the title "Panel settings" and the description
    "Settings that apply to everyone who uses this panel."
  - One `Card`, titled "Loading screen", holding a `Switch`.
  - A `Typography.Text` with `type="secondary"`: "Show Relist-chan while the
    panel loads, instead of a plain spinner. Everyone sees the change on
    their next load."

  Behaviour:
  - Read with `useSWR('panel-settings', api.panelSettings)`.
  - On toggle, call `savePanelSettings`, then `mutate`, then
    `cacheBootLook`, then `message.success`, from `App.useApp()`.
  - Members already get the shell's 403, because `memberMay` excludes this
    pattern. Leave `memberMay` alone.

- [ ] **Step 4: Run the tests and see them pass**

  Run: `pnpm --dir web test && pnpm --dir web typecheck`

  Expected: PASS.

- [ ] **Step 5: Commit**

  Commit as `feat: add the Panel settings page with the Relist-chan switch`.

### Task 6: Docs and e2e

**Files:**
- Create: `docs/adr/0054-boot-splash-style-is-a-panel-setting.md`
- Modify: `docs/GUIDELINES.md` (§8, the boot splash bullet)
- Create: `e2e/tests/panel-settings.spec.ts`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the ADR**

  Use the shape of `0052-domains-can-be-turned-off.md`: the context, a
  `**Decision:**` paragraph, and "Considered options". The options are the
  pre-sign-in endpoint and the browser-only setting, both rejected for the
  reasons in the spec.

  In §8, the bullet says:
  - The splash is plain by default.
  - It is blank for 400 ms and then shows the spinner for at least 500 ms.
  - The Relist-chan look is a panel setting, with its 3 s minimum.
  - The cap stays 15 s.

- [ ] **Step 2: Write the e2e spec**

  Reuse `signIn` and `holdProjects` as in `boot-splash.spec.ts`; copy them
  into the new file.

  - `test('the splash is plain by default and shows only once loading is slow')`:
    - Sign in, hold `/api/projects`, and reload.
    - The splash is visible, with no `img`.
    - `.ant-spin` becomes visible and the splash contains
      "Loading projects".
    - Release the hold; the splash goes.
  - `test('an admin turns on Relist-chan from Panel settings')`:
    - Open the Panel settings menu item and turn on the switch.
    - Expect the message "Relist-chan loading screen on".
    - Hold the projects and reload; the splash shows an `img`.
    - Release the hold, then turn the switch back off in `finally`, so the
      sandbox is left plain.

- [ ] **Step 3: Run the e2e specs**

  Run: `task e2e -- panel-settings boot-splash`

  Expected: every test passes. The existing `boot-splash` specs still pass
  under the plain default.

- [ ] **Step 4: Run the full checks**

  Run: `pnpm --dir web test && pnpm --dir web typecheck && go test ./...`

  Expected: PASS.

- [ ] **Step 5: Commit**

  Commit as `docs: record the boot splash setting and cover it in e2e`.
