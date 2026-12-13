# The boot splash's look is a panel setting

The first-paint boot splash showed Relist-chan, the panel's anime mascot, to everyone, and held her for at least 3 s so she was seen rather than flashed. The panel is shared with teammates and clients, so its default first impression should be neutral, and a fast load should not wait for a mascot.

**Decision:** the splash has a look, `plain` or `relist-chan`, stored panel-wide in a one-row `panel_settings` table and `plain` by default. Only an admin reads or changes it, through `GET`/`PUT /api/panel-settings` and the Panel settings page; a change is audited as `panel_settings.update`. `GET /api/auth/status` reports it to a signed-in User as `bootSplash`, and the web keeps the last value it heard in `localStorage`, so the next load picks its look from the first frame. A browser that has never heard one, or that refuses storage, shows the plain look.

- **Plain:** the same cover over the mounted app, empty until 400 ms into the boot; then a spinner and what it is waiting for fade in and stay at least 500 ms. A load that is ready before 400 ms never shows a spinner. The boot's clock starts with its first splash and runs across the hand-over from `RequireAuth` to `BootGate`, so the boot after a sign-in gets its own blank window rather than counting from page load.
- **Relist-chan:** as before: she shows at once and stays at least 3 s.

Both keep the 15 s cap and the waiting label, and neither returns after first paint (GUIDELINES §8).

## Considered options

**A separate endpoint readable before sign-in.** Rejected: it adds a request to every load for a value the browser cache already answers from the first frame.

**A per-browser or per-User setting.** Rejected: whether the panel greets people with a mascot is the panel's choice, made once by an admin, not each viewer's.

**Show the plain spinner from the first frame.** Rejected: on a fast load the spinner would flash for a few hundred milliseconds, which reads worse than nothing.

## Consequences

- An admin's change reaches other people on their next load, not at once.
- On a panel set to Relist-chan, a browser's very first load shows the plain look until the status answers, then the next loads show her from the first frame. The reverse holds too: after an admin switches back to plain, a browser that cached Relist-chan shows her once, until that load's status answers.
- A status that cannot read the setting leaves `bootSplash` out rather than failing, so the setting can never lock anyone out.
