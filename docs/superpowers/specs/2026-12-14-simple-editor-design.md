# Simple editor: a form over docker-compose.yml

Date: 2026-12-14 · Size: project (full design)

Mockups: the "Proposal: Simple editor" page of the Relist Panel canvas
(https://claude.ai/artifact/JjHtVQqsJfTyJ28ZDB5B1P#page-simple). It has these
artboards:

1. Simple mode, web
2. Simple mode, api
3. Simple mode, worker
4. YAML mode
5. Add a service

## Intent

A Compose in this panel is no longer "any docker compose file". It carries
panel rules:

- A Service reaches other Composes only if it lists `relist-network`
  (ADR-0014).
- A build context must live under `./src`, where the Source is checked out.
- A host folder outside the Compose's directory needs an Approval
  (ADR-0032).
- Zero-downtime deploy needs a Docker `healthcheck:`.

The team is not fluent in compose, so these rules trip them up.

The user wants a **Simple mode** in the Compose Editor tab that replaces
everyday YAML editing. It is a form, one Service at a time, written in the
team's terms ("Who can reach it", "Folder in repo", "Health check").

**docker-compose.yml stays the single source.** The form reads and writes the
same file, and the user can switch between Simple and YAML at any time, even
with unsaved changes.

Simple mode is for **Admins only**. Today only an Admin writes the Compose file
(`canEditFile = isAdmin`, `ComposePage.tsx:154`; on the server, `PUT compose`
defaults to LevelAdmin in `internal/authz/routes.go`). That stays as it is.

## Goals

### Where it lives and how switching works

- In the Editor tab's card header, a `Segmented` control switches between
  **Simple** and **YAML**. Next to it stay the file name, the Modified tag,
  Discard and Preview, as today (GUIDELINES §4.6).
- **One text is the truth.** That text is the existing `draft` state
  (`ComposePage.tsx:163`).
  - On every edit, Simple mode applies the change to a `yaml` Document
    parsed from `draft`, then writes `doc.toString()` back into `draft`.
  - So Modified, Discard, Preview, Save, Deploy, the dirty banner and the
    fullscreen editor all keep working unchanged.
- **Switching to Simple** re-parses `draft`. If the YAML does not parse, or
  `services` is not a map, Simple mode refuses. It says which line is wrong,
  with a button back to YAML. Nothing is changed.
- **The file keeps its shape.** Simple mode writes with `toString()` options
  read from the file itself:
  - `indent` (2 or 4);
  - `indentSeq` (whether `-` sits under its key or level with it);
  - `lineWidth: 0`, so long strings are never folded;
  - `flowCollectionPadding`.

  Tried on sample files with yaml 2.9.1, this makes most files come back
  byte-identical. What can still change is spacing only:
  - the spaces before a `#` comment;
  - runs of blank lines, which collapse to one;
  - extra spaces inside `{ }` and `[ ]`.
- **Tidy once, with notice** (decided with the user).
  - The first Simple edit of a file that would not round-trip exactly is held
    back. A `Modal` says "Simple mode will tidy the spacing on N lines. Values
    and comments stay." It shows those lines as a before/after diff.
  - **Tidy and continue** applies the tidy plus the edit. **Cancel** leaves
    the file as it was.
  - The check runs again each time Simple mode is entered. Once a file is
    tidied, it round-trips exactly and the notice does not come back. Edits
    in YAML mode that add such spacing bring it back.
- The chosen mode is remembered per browser. Admins start in Simple the first
  time.
- Non-admins see the Editor tab as today (read-only YAML) and no switch.

### Layout (artboards 1 to 3)

- **Left: the service list.** It is an antd `Menu` in `mode="inline"`.
  - A group title reads "Services · N".
  - Each item has two lines: the name, and the state from `ServiceFacts`
    (`state` · `health`, already loaded as `servicesByCompose`), shown with
    a `Badge status` dot.
  - An item can carry a warning `Tag` such as "1 to check" (see Attention
    below).
  - Items are taller than the default 40 px. Set the `itemHeight` token, and
    reset `line-height` inside the label, because Menu sets an item's
    `line-height` to `itemHeight`.
  - Below the list is a `Button type="dashed" block`: "+ Add a service".
- **Right: one `Card` for the selected Service.**
  - Its title is the Service name, with state and zero-downtime tags.
  - Its `extra` is a "⋯" menu, which holds Delete.
  - The form uses `Form layout="vertical"`: labels above fields, help text in
    `Form.Item extra`.
- A Service that the form cannot fully show still opens. Its unknown parts
  are listed under **More** (below).

### Sections of the Service form, and the YAML each one owns

Each section reads its keys from the Service map and writes only those keys.
A value the form cannot represent is shown read-only, with "Edit in YAML",
and is never rewritten.

1. **Runs.** A `Radio.Group` (button style) offers Image or Build from
   Source.
   - **Image** owns `image:` and is a text input.
   - **Build from Source** owns `build:`. It has two fields:
     - **Folder in repo** is a `Space.Compact` with a `Space.Addon` showing
       the repo name (for example `acme/shop`, with no slash after it) and an input. The user types
       a repo-relative path. The form writes `./src/<path>`, or `./src` when
       empty. The help text says "Written as ./src/services/api".
     - **Dockerfile** is an input. Empty means `Dockerfile`.
   - Folder rules:
     - Reject `..` segments and a leading `/`.
     - Strip leading `./` and trailing `/`.
     - Read `./src`, `src`, `./src/api`, `src/api/` all as the folder they
       name.
     - If the folder value did not change, keep the original `build:` form
       exactly, whether a string or a map.
     - A context outside `./src` (such as `.`, `./docker`, a git URL or
       `${VAR}`) is shown read-only: "Builds from … outside the Source · Edit
       in YAML".
   - **No Source yet.** If the Compose has no Source, Build from Source shows
     "This Compose has no Source yet" with **Connect a repository**. That
     opens the existing Source modal (`SourceCard`).
   - **Sparse checkout.** If the Source uses sparse paths and the folder is
     not inside one, show the warning "This folder isn't checked out".
   - **Switching between Image and Build** removes the other key. If the file
     has both `image` and `build`, Runs is shown read-only ("uses both · Edit
     in YAML").
2. **Who can reach it.** Three cards in a `Radio.Group`:
   - **Only this Compose.** `relist-network` is removed from the Service's
     `networks`, and the key is dropped if that leaves it empty.
   - **Other Composes.** `relist-network` is added to the Service's
     `networks`, in the file's existing list or map form.
     - The panel adds `default`, the aliases and the top-level external
       network itself (`withSharedNetwork`, `networks.go:191`;
       `composes.go:1333`). The form writes nothing more.
     - Inside the Other Composes card it shows the readable alias
       `<service>.<compose>.<environment>.<project>.internal`
       (`readableSuffix`, `networks.go:138`), with `Typography.Text
       copyable`.
   - **The internet.**
     - It is selected when the Service has an enabled Domain. A Domain that
       is turned off does not count, because it no longer puts the Service on
       `relist-network` (ADR-0052). The form shows each
       Domain → port, with "Manage in Domains".
     - The form never writes Domains. Choosing it with no Domain opens the
       Domains tab for this Service.
     - With a Domain, the Service already joins the network, so the other
       two cards are disabled with that reason.
   - A Service with `network_mode` shows this section read-only.
3. **Environment.** This is read-only.
   - It is a `Table size="small"` showing key, value (secrets masked) and
     source.
   - The data comes from `GET …/services/{service}/effective-variables`
     (`api.effectiveVariables`).
   - Its header has an "Edit in Variables" link. The caption says it shows the
     saved file, because the endpoint reads saved state.
   - Keys written inline in `environment:` show as source "In YAML".
4. **Storage.** This owns the Service's `volumes:`. Each row is either:
   - a **Named volume** → container path, which also keeps the top-level
     `volumes:` entry in step; or
   - a **Host folder** → container path.

   "+ Add storage" adds a row. Removing the last use of a named volume asks
   whether to remove its top-level entry too.

   For a host folder that is absolute, or relative but escaping the Compose
   directory, show a warning: "may need an Approval: checked when you save"
   (see Approvals below). The long-form volume syntax is shown read-only.

   A Service with no storage says: "None. Files <service> writes inside its
   container are lost on each deploy."
5. **Health check.** This owns `healthcheck:`. A `Segmented` offers Off,
   Web address or Command.
   - **Web address:**
     - A `Space.Compact` holds the `http://localhost:` addon, a port and a
       path.
     - Below it, inline `InputNumber`s read "Every [interval] s · unhealthy
       after [retries] failures · allow [start_period] s to start".
     - It writes `test: ["CMD-SHELL", "wget -q --spider <url> || curl -fsS
       <url> > /dev/null"]`.
     - The hint says Docker runs this inside the container, so the image needs
       wget or curl.
   - **Command:** a text input written as `CMD-SHELL`, with the same timing
       fields.
   - **Off:** removes `healthcheck:`. A file with `disable: true` is shown as
     Off.
   - **Reading:**
     - A `test` this form wrote reads back as Web address.
     - Any other `CMD` or `CMD-SHELL` test reads as Command.
     - Anything else, such as `NONE` or extra keys, is read-only.
     - `timeout` and `start_interval` are kept as they are, and not shown.
   - **Required:** when `zeroDowntimeStatus` (`GET …/zero-downtime`, already
     loaded on the page) has the Service enabled, show the tag "Required:
     Zero-downtime deploy is on" and disable Off.
   - **Last check:** show "Last check: healthy" from `ServiceFacts.health`.
     `ServiceFacts` has no timestamp, so there is no "8 s ago" (the mockup
     shows one, but it is dropped).
6. **Resources.** Three fields in a row, each a `Space.Compact`:
   - **Memory limit:** an `InputNumber`, plus a `Select` for MB or GB.
     Written as `mem_limit: 512m`.
   - **CPU limit:** an `InputNumber` with a `Space.Addon` reading "cores".
     Written as `cpus: 0.5`.
   - **Time to stop:** an `InputNumber` with a `Space.Addon` reading
     "seconds". Written as `stop_grace_period: 30s`.

   Empty means the key is removed. If the file already uses
   `deploy.resources.limits`, read and write `memory` and `cpus` there
   instead. A value the units cannot show exactly (`1m30s`, `1.5g`) is
   read-only. All three keys are in the policy allowlist, so they need no
   Approval.
7. **Restart.** A `Select` offers No, Always, On failure and Unless stopped,
   and owns `restart:`.
8. **More.** A `Collapse` lists the Service keys that no section owns, such as
   `command`, `ulimits` or `depends_on`. It reads "N settings only YAML mode
   shows". "Open in YAML" switches mode and puts the cursor on that key.

### Add, delete

- **Add a service** (artboard 5). A `Modal` asks for:
  - the name, which must be unique and DNS-safe like the alias rules;
  - what it runs;
  - who can reach it;
  - whether it keeps data. "Yes, in a named volume" also asks for the
    folder inside the container (required). The volume key is the Service
    name, or `<service>-data` if that key is already taken, then
    `<service>-data-2` and so on. It is declared top-level as a bare
    `<key>:` entry. Policy checks the resolved config, where compose names
    it `<project>_<key>`. The e2e spec confirms that a fresh save has no
    violation.

  It appends a Service block in the same shape the form writes. A new Service
  gets `restart: unless-stopped`, as `insertBuildBlocks` does
  (`build-insert.ts`).
- **Delete**, from the Card's "⋯" menu, asks for confirmation. It removes the
  Service, and removes its name from other Services' `depends_on` lists, then
  says which ones changed.
- Renaming a Service is not in Simple mode.

### Approvals and attention

- **Today.** Save does not check policy. Policy is read from the saved file
  through `GET …/policy` (`ComposePolicyAlert`), and is enforced when a
  deploy is queued (409 `PolicyError`).
- **Simple mode uses that, unchanged.**
  - A violation carries only `service` and a message (`policy.Violation`,
    `policy.go:23`). Its bind and volume fields are not sent to the web.
  - So each Service's violations from the saved file are shown verbatim in a
    yellow `Alert` at the top of its Card. There is no link to a field, and
    no parsing of message text. (The mockup's "Go to Storage" link is
    dropped.)
  - The Service's menu item gets a "N to check" tag.
- **For unsaved edits**, the form shows only the local hint for host folders,
  "may need an Approval: checked when you save". It does not claim to know the
  result. The allowed bind roots (`RELIST_POLICY_BIND_ROOTS`) are server
  config that the web does not have.
- Local field errors (a bad folder, or a non-numeric value) also count toward
  "N to check".

### YAML mode shows what the form owns (artboard 4)

In YAML mode, lines owned by a Simple section get a whole-line background and
an end-of-line label (for example "Health check: Web address" or "Folder in
repo: services/api"). This uses Monaco decorations in `YamlEditor`. A host
folder that may need an Approval is highlighted in yellow.

This part can ship after the form, as its own step.

## Non-goals

- Editors (or anyone but Admins) using Simple mode, and any change to who may
  write the Compose file. If that is wanted later, it needs a server-side
  check of which fields changed. That is a separate project.
- Server or API changes. Everything the form needs already exists:
  - `services`
  - `zero-downtime`
  - `effective-variables`
  - `policy`
  - `preview`
  - Source info
- Editing Variables, Domains or the Source from the form. It links to their
  tabs or modals instead.
- Covering every compose key. Anything unowned stays in More and YAML.
- Templates or one-shot generators. ADR-0039 rejects templates because the
  panel forgets what they made. The form round-trips the same file instead.
- "Fetch now" for the Source without a deploy.

## Anti-goals (a failure even if it works)

- Simple mode changes parts of the file the user did not touch: reordering
  keys, changing quotes, re-indenting, folding lines, dropping comments, or
  dropping keys it does not know. The one exception is the spacing tidy,
  which only happens after the user confirms the notice.
- Simple mode silently drops or "fixes" a value it cannot represent. Such a
  value must stay read-only and intact.
- Simple mode hides a panel rule behind a toggle that later fails at deploy.
  For example, offering Off for a health check while zero-downtime is on.

## Approaches

- **Chosen: A, a form in the browser over the YAML Document.**
  - Simple mode parses `draft` with `yaml` 2.9's `parseDocument`. It edits
    with `setIn` and `deleteIn` and writes `toString()` back.
  - Comments, order and unknown keys survive, and mode switches are instant.
  - The server stays the authority on save and deploy, as today.
  - The cost is that a few panel rules are mirrored in TypeScript: the
    `relist-network` name, the `./src` prefix and the alias format.
- **Rejected: B, a server-side model.** A Go API would return the form as
  JSON and apply patches with `yaml.v3`.
  - It keeps the rules in one place and would suit per-field permissions
    later.
  - But it adds API surface, and needs a round trip on every mode switch
    with unsaved text.
  - `yaml.v3` re-indents and re-quotes, which breaks the first anti-goal.
  - It is about twice the work. Its main benefit, per-field permissions, is
    not needed while Simple mode is Admin-only.
- **Dropped: a form generated from the compose-spec schema.** It shows every
  key, so it is not simpler, and it knows no panel rules.

## Decided with the user

- docker-compose.yml stays the single source, and Simple and YAML switch
  freely.
- Simple mode is Admin-only.
- Approach A.
- Environment is a read-only preview, and editing happens in Variables.
- The health check is Docker's own `healthcheck:`, with Off, Web address and
  Command. It is "Required" only when Zero-downtime deploy is on.
- Simple fields for memory limit, CPU limit and time to stop.
- Simple mode may tidy spacing once per file. It always asks first and shows
  the lines it will change.
- Labels go above fields. A service list sits on the left, with one Service's
  form on the right.
- Folder in repo is typed by hand, with no dropdown and no repo scan, and is
  repo-relative. Simple mode adds `./src/`.
- Components follow antd 6.5.1:
  - `Space.Compact` and `Space.Addon` replace the deprecated `addonBefore`
    and `addonAfter`.
  - The service list is a `Menu`.
  - Colors are antd defaults (`colorPrimary #1677FF`, per `theme.ts`).

## Calls I made (check these)

- **Default mode.** Admins start in Simple, and the choice is remembered per
  browser.
- **Non-admins** get no switch. They see today's read-only YAML.
- **Web-address command.** It is `wget … || curl …` under `CMD-SHELL`, so it
  works with either tool.
- **Other Composes** writes only `relist-network`. The panel adds the rest.
- **The internet** is derived from Domains and never written by the form.
- **Image and Build** are exclusive in the form. A file with both is
  read-only there.
- **Delete** also cleans `depends_on` lists. Rename is YAML-only.
- **Approvals for unsaved edits** are a local hint only. A draft-policy
  endpoint would make it exact, but it is left out to keep approach A
  server-free.
- **Policy notes** sit at Service level, with verbatim messages and no field
  links, so the server stays unchanged.
- **"Last check"** has no age, because the server sends no timestamp.
- **Keeps data** names the volume after the Service, with a `-data` suffix on
  a clash.
- **The internet** counts enabled Domains only.
- **Environment preview** shows the saved file's view, from
  `effective-variables`, and says so.
- **The readable alias** is computed in TypeScript. A test pins it to the Go
  output (see Testing).
- **YAML-mode highlighting** may ship as a later step.

## Testing

- **Vitest unit tests** for each section's read and write, kept pure, in a
  `compose-simple` module next to `build-insert.ts`:
  - **Round trip.** Parse, then write with the detected options and no edit,
    gives byte-identical text. Use real fixtures: comments, anchors, both
    `build:` forms, list and map `networks`, `deploy.resources`, 2-space
    and 4-space files, and both `-` styles. Files with comment spacing,
    blank-line runs or padded flow maps produce exactly the tidy diff the
    notice shows.
  - **Single edit.** Each field edit changes only its own lines (assert on a
    line diff).
  - **Unrepresentable input.** Values outside the form stay intact, and the
    section reports read-only.
  - **Folder rules,** including `..`, a leading `/` and the normalizations.
  - **The alias,** checked against a fixtures table that a Go test also
    checks, so the two cannot drift.
- **Component tests** for the mode switch, and for the refusal on bad YAML.
- **One Playwright spec** in `e2e/`:
  - switch to Simple;
  - set a health check and memory limit;
  - set Other Composes;
  - save, and check the YAML;
  - deploy;
  - check Preview shows `relist-network` with the alias.

## Left to the builder

- Module and component layout. For example, one `SimpleEditor` component
  with a section component per part, and pure read/write helpers.
- How Simple edits interact with Monaco's undo stack. Discard remains the
  safety net, as today.
- Exact copy for the read-only and refusal states, following GUIDELINES.
- The order of steps. A sensible order:
  1. the read/write core and its tests
  2. the form
  3. Add and Delete
  4. Approval mapping
  5. YAML-mode decorations
