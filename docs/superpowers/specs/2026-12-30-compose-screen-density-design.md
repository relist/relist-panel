# Compose screen: less space, clearer settings

Date: 2026-12-30 · Size: project (full design)

Mockups: the "Compose screen: less space, clearer settings" page of the Relist
Panel canvas, which is private to its owner.

| Artboard | Shows |
| --- | --- |
| `ComposeTightEditor` | Editor tab, Simple mode, `web` selected, all Services running |
| `ComposeTightDown` | The same screen when a Service has stopped |
| `ComposeTightVariables` | Variables tab with no Variable Set |
| `ComposeTightSet` | One Variable Set and the Services it goes to |
| `ComposeTightDomain`, `ComposeTightDomainMore` | Add a Domain, folded and open |
| `ComposeToday…` | The three screens as they are today, to compare |

Where a mockup and this document differ, this document wins. Everything marked
**(my call)** was not drawn or discussed. The full list is at the end.

## Intent

The user operates the panel and asked to improve the design one screen at a
time, starting with the Compose screen. They named three problems:

1. too much empty space;
2. it looks cluttered all the same;
3. the settings are hard to understand.

Measured today at 1440×900, signed in as an Admin, Simple mode, Service `web`:

- the page is about 1,800 px tall, two screens;
- the content starts at y = 241;
- there are 7 cards and 42 controls;
- the word "running" is on the screen 11 times;
- the Add domain form has 10 fields and does not fit in 1,000 px.

Space and clutter have one cause. Each small group of facts has its own card,
with its own border, title and padding, and several cards repeat each other. The
settings are hard because labels use Compose and Traefik terms ("Unless
stopped", "Strip Path", "Certificate Provider") with no word on what happens.

**What success looks like:** everything about one ordinary Service fits on one
1440×900 screen, each fact is there once, and a person who does not know the
Compose file format can say what each setting does from its row alone.

## Goals

### 1. Header, on every tab

- The eight tabs stay, in the same order: Editor, Variables, Domains,
  Deployments, Logs, Terminal, Monitor, Volumes. Editor stays the landing tab.
  URLs do not change.
- Title row and tab bar become one block on the card background, right under the
  app bar, with one hairline at the bottom. Content starts at about 160 px.
- **Left:** Compose name (20px), status tag, vulnerability badges and report
  button as today, "Deployed 3 minutes ago". The "Project / Environment" line is
  dropped, because the breadcrumb has it. "Last edited" moves into the tooltip
  of "Deployed …", and is shown in its place when the Compose was never deployed
  (my call).
- **Right:** `⋮`, then the Deploy split button. Its labels and rules stay: Build
  & Deploy, Approve & Deploy, Waiting for approval, the running Deployment, and
  the three options in its menu.
- **Unsaved edits show in one place.** Today there is a header tag, a Modified
  mark, a yellow banner and two Discard buttons. Now, while the draft differs
  from the saved file, the header shows an `Unsaved changes` tag, **Discard** and
  **Save**, and Deploy reads **Save & Deploy**, or **Save, Build & Deploy** when a
  Source is connected. Today that one reads "Build & Deploy" and saves without
  saying so (my call). With no edits, none of these is there. The banner and the
  Modified mark go.
  - Discard asks once with a `Popconfirm`: "Discard your changes?" (my call).
  - While there are unsaved edits, the header block sticks to the top on
    screens from 992 px, so Save is always in reach (my call).
- **`⋮` menu:** Restart containers, Stop containers, *Names on the server*,
  Delete Compose. *Names on the server* opens a small modal with what the Deploy
  identity card holds today: folder on disk, docker compose project name,
  internal hostname, and the note that these never change. Every role can open
  it. The label is my call.
- **Alerts** (failed action, Compose policy, Source not loaded, Viewer note)
  stay on every tab, now between the header block and the content. The note
  "Only an admin changes docker-compose.yml" moves next to the file's name in the
  Editor tab, since it is only about that file (my call).

### 2. Editor tab: one sheet in place of seven cards

One white sheet with two columns.

**Left column, 208 px, tinted:**

- "4 Services" and an icon button that reads the status again. Its tooltip says
  when it was last read.
- One 36 px row per Service, in file order: state dot, name, and state text only
  when the state is not the normal one. The dot has a text label for screen
  readers. The "2 to check" tag stays (Compose policy notes plus invalid fields).
- "+ Add a Service" (Admins).
- Under a divider, **Source**: what the Source card says today, in a narrow
  form.
  - None: "No Source connected" and "Connect a repository".
  - Git: repository, branch, the built commit and when, the `New commits` tag,
    the "No SSH key" and "Connection failed" warnings, "Configure".
  - Zip: file name, size, "Not built yet" when so, "Upload new zip",
    "Configure".
  - "View deployments" and the tags naming the built Services are dropped: the
    tab is next to it, and each Service's Runs row says how it is built.

**What the old right column held, and where it goes:**

| Card today | Now |
| --- | --- |
| Services | The left column |
| Status: state and health per Service | The dots, and the head of the selected Service |
| Status: image | The Runs row |
| Status: published ports, vulnerability counts | The head of the selected Service, only when there are any (my call) |
| Status: "Checked 3 minutes ago" | Tooltip of the refresh button |
| Status: "Deploy now" when nothing runs | The Deploy button in the header |
| Deploy identity | `⋮` → Names on the server |
| Environment | The Variables row and the Variables tab |
| Source | The left column |
| Source: "Build args & secrets" | The Runs row when the Service builds from Source, and the guide text in YAML mode (my call) |
| Environment: "Reference as `${KEY}`" | The footer of the Variables table (my call) |

**Right column, the head (48 px):** Service name, state in words ("Running,
healthy"), the `Zero-downtime` tag when on; then `Simple | YAML`, Preview, full
screen, and `⋮` with Delete Service, still disabled with its reason when another
Service needs this one. A Service is always selected, in both modes and for
every role. The head and the strips under it are the same in both modes, apart
from Delete Service.

**Strips under the head,** one line each, only when needed:

- the Compose policy's notes for this Service, as today, in warning colour;
- when the Service has stopped with an error or keeps restarting, a red strip:
  "Its last log line: FATAL: LEDGER_URL is not set" and **Open logs**. See
  section 6.

**Setting rows.** Label at the left (160 px), control at the right (680 px at
most), an optional one-line note under the control, a hairline between rows.
There are no titles above and no boxes inside. The rows, in this order:

| Row | Compose key | Control | Note |
| --- | --- | --- | --- |
| **Runs** | `image`, `build` | `Image \| Build from Source`, then the image, or the folder in the repository and the Dockerfile | Only when there is something to say, such as no Source yet |
| **Who can reach it** | `networks`, Domains | `This Compose \| Other Composes \| The internet` | See below |
| **Variables** | `environment`, Variables | One chip per key | "SMTP_HOST is also set in production. The one in this file is used. See values" or "All from production. See values" |
| **Storage** | `volumes` | One line per mount: kind, name or host folder, "at", folder in the container, remove | "Files here survive a deploy. Add storage". When empty: "None. Files it writes are lost when its container is replaced. Add storage" |
| **Health check** | `healthcheck` | `Off \| Web address \| Command`, then port and path, or the command | "Every 10 seconds. Unhealthy after 3 failures. Starts counting after 5 seconds. Change timing" |
| **Limits** | `mem_limit`, `cpus` | Memory [amount] [MB], CPU [ ] cores, placeholder "No limit" | |
| **If it stops by itself** | `restart` | Select, wording below | |
| **When stopping it** | `stop_grace_period` | "Wait [10] seconds, then force it to stop" | |
| **Only in YAML** | every key the form does not own | One chip per key. A click opens YAML mode at that line | The row is hidden when there are none |

*Who can reach it.* One switch in place of three stacked cards.

- This Compose: "The other Services here call it importer".
- Other Composes: "Other Composes call it web.shop.production.my-saas.internal",
  with a copy button, or the reason when there is no readable alias.
- The internet: one line per enabled Domain, "shop.localhost goes to port 80.
  Change in Domains", then the Other Composes line.
- With an enabled Domain, the first two choices are disabled. The tooltip says
  "It has a Domain. Turn it off in Domains to close it to the internet. Delete it
  to close it to other Composes too."
- With a Domain that is off, and none that is on, the row shows Other Composes,
  and This Compose is disabled: "Its Domain shop.localhost is off, but still
  connects it to other Composes. Delete the Domain to limit it." A deploy does
  join such a Service to the shared network (ADR-0052,
  `internal/composes/networks.go`). Today's form counts enabled Domains only and
  says "Only this Compose", which is wrong. This corrects the form and leaves
  ADR-0052 as it is (my call).
- Choosing The internet without an enabled Domain opens the Domains tab, as
  today.
- Until the Domains have loaded, the switch is disabled, as today.

*If it stops by itself.* The words say what happens. The file keeps the same
values.

| File | Screen |
| --- | --- |
| no `restart`, or `no` | Leave it stopped |
| `always` | Start it again |
| `unless-stopped` | Start it again, unless I stopped it |
| `on-failure` | Start it again only after an error |

*Variables.* The row shows what the server resolves for the **saved** file, as
today. While the draft is not saved, the note starts with "From the saved file."
Values are not on this screen. "See values" opens the existing Effective env
modal for this Service, with its masking and role rules.

**Rules that carry over from today and must not get lost:**

- A value the form cannot represent makes its row read-only, with the reason and
  "Edit in YAML". Every row keeps this.
- With zero-downtime deploy on, Health check cannot be Off, and the note says
  why.
- The host-folder note about the Approval, the notes about a missing Source and
  a partial checkout, "the image needs wget or curl", and the result of the last
  health check stay as notes.
- A field with invalid input keeps the text, shows the error under itself, and
  counts in "to check".
- The tidy notice, the question about removing an unused volume, and byte-exact
  writing (2026-12-14 design) do not change.

**YAML mode** (my call, not drawn). The same sheet, left column, head and
strips; the editor takes the place of the setting rows. A bar above the editor
names the file, `docker-compose.yml`. A click on a Service in the left column
selects it, and moves the editor to it. `⋮` with Delete Service is in Simple
mode only, since it is an edit of the form. The guide text stays under the
editor.

**People who are not Admins** see YAML mode, read-only, without the
`Simple | YAML` switch. The bar with the file name says "Only an admin changes
this file". They keep the state and ports of each Service, which they see today,
and get the log line too.

**Add a Service** keeps its dialog and fields. Its "Who can reach it" choices
use the same words as the row.

### 3. Variables tab: two sheets in place of three cards

The rules of ADR-0015 do not change: which value wins, where values are stored,
who may edit.

**"For every Service · 5 variables"**, with Paste .env and + Add variable.

- One table: Key, Value, Set in, Actions. First this Compose's own variables,
  with Edit and Delete. Then the Environment's, read-only, "Set in" its name.
- A key set in both has one row, the Compose's: "This Compose (production has
  info)". A secret value is never written there. The text is then "This Compose
  (also set in production)".
- The count is the number of rows, so a key set twice counts once.
- Footer: "Use a value in the file as ${LOG_LEVEL}", with a real key from the
  table, and "Values from production are shared with its other Composes. Change
  them in the Project", with a link.
- A button "What a Service gets" lists the Services and opens the Effective env
  modal. It replaces the button in the bindings card (my call).

**"For some Services only"**, with + New Variable Set.

- No set: one line, "None. Use this when one Service needs a value the others
  must not see." No large empty state.
- Each set is a strip and a table. The strip reads "db-credentials goes to
  [api ×] [worker ×] Add a Service", then + Add variable and `⋮` with Paste
  .env, Rename and Delete. Delete names the Services that lose the set, as
  today.
- **Order.** When a Service has two or more sets, the later one wins. The strips
  then show, for that Service, "worker reads shared, then db-credentials. The
  last one wins. Change order". Change order opens a modal with that Service's
  sets in order. Adding a Service to a set puts the set last for it (my call).
- An ⓘ beside the title keeps today's note that values in a set cannot be used
  as `${KEY}` in the file.
- A binding to a Service that is no longer in the file shows as a chip in
  warning colour, "old-api (not in the file)". It can only be removed.
- The Services here come from the saved file itself. Today they come from the
  Domains answer, which leaves out every Service with `network_mode`
  (`internal/domains/domains.go`), so such a Service would wrongly read "not in
  the file".

Kept: masking, reveal and copy rules, the key filter above ten rows, the redeploy
banner, and disabled buttons with the reason for roles that cannot edit.

### 4. Domains tab: the Add and Edit dialog

The table and the Zero-downtime card stay as they are. The dialog has rows with
the label at the left, 640 px wide. Four fields show, in place of ten.

| Row | Field today |
| --- | --- |
| **Address** | Host |
| **Goes to** [Service] port [80] | Service, Container Port |
| **HTTPS** | HTTPS switch, Certificate Provider, Resolver name |

HTTPS is one choice:

| Choice | Stored as |
| --- | --- |
| No HTTPS (the default, as today) | `https: false` |
| Yes, with a free certificate from Let's Encrypt | `https`, `letsencrypt` |
| Yes, with a certificate from the Certificates page | `https`, `none` |
| Yes, from another Traefik resolver | `https`, `custom`, then a field for its name |

The third choice keeps today's note: without an uploaded certificate for this
address, Traefik serves its self-signed one.

"Path, sign-in and Traefik options" is folded:

| Row | Field today |
| --- | --- |
| **Only under** `/api` | Path |
| **Sent to web as**: ☐ Without /api, "Add in front" [ ] | Strip Path, Internal Path |
| **Sign-in** | Basic auth. "Anyone can open it", or a group. Admins can create a group here |
| **Middlewares** | Middlewares |
| **Entrypoint** | Custom Entrypoint and Entrypoint in one field. The placeholder says what empty means: "Default: web" with No HTTPS, "Default: websecure, and web redirects to it" with HTTPS |

- "Without /api" is disabled while Only under is empty or `/`, because it does
  nothing then.
- A grey line under the fields shows one example of the result:
  "https://shop.example.com/api/users goes to web:80/users". It follows the
  order of the Traefik labels: remove the path, then add the one in front
  (`internal/domains/labels.go`).
- The fold is open from the start when the Domain already uses one of its
  fields. It opens when the server refuses one of them.
- Footer: "Works after the next deploy", Cancel, Add Domain (Save when editing).
- The API and what is stored do not change.

### 5. The other tabs

Deployments, Logs, Terminal, Monitor and Volumes get the new header and nothing
else, apart from the Logs filter in section 6. They are separate steps later.

### 6. True status

Today a stopped Service reads "Not deployed". `GET …/services` comes from a
collector that sees running containers only, and the page reads the status once
and never again.

- **API.** The Engine listing behind the Compose status already has every
  container and its state (ADR-0043). The status answer gains one entry per
  Service: name, containers running, containers in total, state, health, and the
  exit code when it has exited. `running` and `total` stay. Health comes from
  here and not from `GET …/services`: that collector keeps one container per
  Service, so a healthy one can hide an unhealthy one, and it can be 30 seconds
  behind. Image and published ports still come from it.
- **States in the left column.** With several containers, the worst state wins.

| Condition | Dot | Text in the list |
| --- | --- | --- |
| Running, and healthy or without a health check | green | none |
| Running, health check starting | blue | Starting |
| Running, unhealthy | red | Unhealthy |
| Restarting | orange | Restarting |
| Exited with an error, or dead | red | Stopped |
| Exited with code 0 and `restart` is `always` or `unless-stopped` | red | Stopped |
| Exited with code 0 otherwise, such as a migration | grey | Finished |
| Created but never started, or paused | grey | Not started, Paused |
| No container, while the Compose has others | hollow | Not deployed |
| No container, and the whole Compose is stopped | grey | Not running |

- **Header tag on this screen** (the wording beyond the first row is my call).
  It agrees with the dots:

| Services | Tag |
| --- | --- |
| One is Stopped | red, `1/2 · importer stopped` |
| One is Restarting | orange, `1/2 · importer restarting` |
| One is Unhealthy | red, `2/2 · web unhealthy` |
| Two or more of these | `1/4 · 3 Services need attention`, in the colour of the worst |
| None of these, and the only ones not running are Finished | green, `Running · 1 finished` |
| Anything else | today's tag |

  The Overview and Project screens keep today's vocabulary, so a Compose with a
  finished migration still reads "Partly running" there. That is a later step.
- **Kept fresh.** The page reads the status and the Services when it opens, then
  every 30 seconds while the browser tab is visible, and after each Deployment,
  as today. 30 seconds is the collector's own pace (my call).
  - A refresh must never change the draft. Today, a new saved file from the
    server replaces the draft. If another Admin saves while this one is editing,
    a refresh must keep the unsaved text. The page then says "This file was
    changed by someone else. Saving replaces their version." with a button to
    load the new one (my call).
- **Last log line.** For the red strip, the page reads the existing
  `GET …/logs` once when a stopped or restarting Service is selected, and shows
  that Service's last line, cut to one line. If there is none, or the read
  fails, the strip says "importer stopped with exit code 1".
- **Open logs** goes to the Logs tab with that Service in the filter. The filter
  takes its Services from the status answer, so stopped ones are in it.

### 7. Stop asks first

Stop runs `docker compose down`: it removes the containers and networks. Today
one click in a menu does it. Both places that have it, this screen and the
Project screen, now open the same dialog:

> **Stop shop?**
> Its 4 containers are stopped and removed. shop.localhost stops answering.
> Volumes and files stay. Deploy starts it again.
> [Cancel] [Stop containers]

- The sentence about addresses lists the enabled Domains, and is left out when
  there are none.
- There is no name to type, because a deploy brings everything back (my call).
  GUIDELINES §8 asks for a typed name when containers are removed, so it gets
  this exception.
- Restart does not ask.

### 8. Leaving with unsaved edits asks first

- Going to another page or another Compose with unsaved edits opens "Leave
  without saving?" with **Stay** and **Leave without saving**. Changing tabs
  within the Compose does not ask, because the draft survives.
- Closing or reloading the browser tab shows the browser's own question.
- The Terminal tab already asks when a session is open, and the router supports
  one such guard at a time. There must be one guard for the page, with one
  dialog that names what would be lost: the edits, the session, or both.
- Leaving because the Compose was just deleted does not ask.

### 9. Small screens (my call, not drawn)

- Below 992 px, the Service list goes above the form at full width, and Source
  goes below the form.
- Below 576 px, labels go above their controls, the header's buttons wrap under
  the name, and Preview and full screen show as icons. The tab bar scrolls
  sideways, as today.
- The page itself never scrolls sideways.

## Non-goals

- Changing what is in the tabs named in section 5, or the number of tabs.
- Changing the Compose file format, which keys Simple mode owns, or who may edit
  (ADR-0031, ADR-0032).
- Changing how Variables or Domains are stored, or which value wins.
- Live log streaming.
- Locking or merging when two Admins edit the same file. Section 6 only keeps
  the draft and says so.
- The new status words on the Overview and Project screens.

**What would make this a failure even if it works:**

- a setting or a warning that is on the screen today cannot be found any more;
- the screen is dense but the words are still Docker's;
- controls shrink below 32 px, or text below 12 px, to win space.

## Constraints

- React and Ant Design 6.5.1, theme tokens only, no new dependency. The
  panel has no dark mode yet; tokens keep this screen ready for one.
- `docker-compose.yml` stays the single source, and one draft text is the truth
  for Simple, YAML and full screen.
- Words follow `CONTEXT.md` and GUIDELINES §9. What is not available stays
  visible, disabled, with the reason.
- State is never colour alone: each dot has a text label, and tables are real
  tables with headers.
- Status comes from the Engine API and no `docker compose ps` (ADR-0043).
- The host's Docker runs the user's live install. All checks run in the sandbox
  (`task e2e:serve`).

## Approaches

1. **A new structure:** an Overview tab first, fewer tabs, and a page per
   Service. Three versions were drawn. It moved everything people know, and
   answered problems the user did not have. The user rejected it.
2. **Keep the cards and cut the spacing.** The smallest change: less padding,
   two columns inside the cards. It saves height, but the borders, the repeated
   facts and the hard words all stay. That is one of the three problems at best.
3. **One sheet with setting rows, same tabs.** Facts are merged, labels say what
   happens, and nothing moves to another tab. It costs more than 2, since every
   section and the Variables tab get new markup. **The user picked this one**
   from the mockups.

For building 3, the code that reads and writes the file
(`web/src/data/compose-simple/*`) stays as it is. Only what draws it changes.
The new layout replaces the old one with no setting to switch back (my call).

## Delivery

Five pull requests, each usable alone, in this order (my call):

1. **True status, Stop asks, leaving asks** (sections 6 to 8). These are faults
   today, and they do not wait for the layout. The true states show in the
   current list and tag.
2. **Header** (section 1).
3. **Editor sheet** (sections 2 and 9), with the red strip.
4. **Variables tab** (section 3).
5. **Domain dialog** (section 4).

Each one updates the parts of `docs/GUIDELINES.md` it changes, in the same pull
request: §4.6 (header, Editor layout, Variables, Domains, status rail, Deploy
identity), §5 (states per Service, the header tag), §6 (the header block), §7,
and §8 (unsaved edits, Stop).

## How we know it works

- Unit tests: the state table in section 6, the wording of each row, the
  read-only fallback of each row, the HTTPS choices in both directions, the
  example line of the Domain dialog, the merged variables table, the guard's
  reasons, and a refresh that does not touch the draft.
- Go tests: the per-Service entries, with several containers, an exit code, and
  a Compose that is not deployed.
- e2e: the existing `simple-editor`, `editor`, `domain-toggle` and
  `notifications` specs updated, plus a new one. It covers a Service that exits
  and shows as Stopped with its log line, Stop asking first, leaving with
  unsaved edits, adding a variable, and adding a Domain with a path.
- In the browser at 1440×900, against the numbers in Intent: the `web` Service of
  the test Compose below fits without scrolling, content starts at 170 px or
  less, and there is one sheet in place of seven cards. Also at 992, 768 and
  390 px, and as a Viewer, an Editor and an Admin.

The numbers in Intent were measured on this Compose, `shop`, made by hand in the
sandbox. The new e2e spec creates the same one:

```yaml
services:
  web:
    image: nginx:1.27-alpine
    environment:
      API_URL: https://api.example.com
      SMTP_HOST: ${SMTP_HOST}
    volumes:
      - web-cache:/var/cache/nginx
    healthcheck:
      test: ["CMD-SHELL", "wget -q --spider http://localhost:80/ || exit 1"]
      interval: 10s
      retries: 3
      start_period: 5s
    mem_limit: 256m
    restart: unless-stopped
  api:
    image: traefik/whoami
    environment:
      DATABASE_URL: ${DATABASE_URL}
      LOG_LEVEL: ${LOG_LEVEL}
    networks:
      - relist-network
    depends_on:
      - cache
    restart: unless-stopped
  worker:
    image: alpine:3.20
    command: ["sh", "-c", "while true; do echo processed job; sleep 20; done"]
    restart: unless-stopped
  cache:
    image: redis:7-alpine
    volumes:
      - cache-data:/data
    restart: unless-stopped
volumes:
  web-cache:
  cache-data:
```

Domains: `shop.localhost` to `web:80` and `api.shop.localhost` to `api:80`.
Environment Variables: `DATABASE_URL` and `STRIPE_KEY` (secret), `SMTP_HOST`,
`LOG_LEVEL=info`. Compose Variables: `LOG_LEVEL=debug`, `SESSION_SECRET`
(secret). The stopped Service is `importer` in a second Compose, `billing`, next
to a running `api`: an `alpine` that writes "FATAL: LEDGER_URL is not set" and
exits with code 1.

## Left to the builder

- How components are split and named, and whether the setting row is one shared
  component. The Domain dialog uses the same row.
- How the header block reaches the edges of the page, and whether `PageHeader`
  gets an option or this screen gets its own header.
- Field names of the per-Service status entry, and how the exit code is read.
- How the one leave guard learns that a Terminal session is open.
- Exact spacing on the 4px grid where the mockups do not show it.

## My calls, to check

1. "Last edited" goes into a tooltip, Discard asks once, the header sticks while
   there are unsaved edits, and Deploy says "Save, Build & Deploy" when it does
   all three.
2. Deploy identity becomes "Names on the server" in the `⋮` menu.
3. The "only an admin changes this file" note shows in the editor only.
4. Published ports and vulnerability counts show in the selected Service's head.
5. YAML mode uses the same sheet and head, and a click on a Service jumps to it.
6. Variables: the "What a Service gets" button, and the order of sets per
   Service in a modal.
7. A Service that ended with code 0 reads "Finished", not "Stopped", and does not
   turn the header tag orange. An unhealthy Service does turn it red.
8. Status refreshes every 30 seconds, and never replaces unsaved text.
9. Stop asks without a name to type.
10. The small-screen layout.
11. Five pull requests, with the faults first, and no switch back to the old
    layout.
12. A Service whose Domain is off reads "Other Composes", because that is who can
    reach it. Today's form says "Only this Compose".
13. Three small hints keep a place: "Build args & secrets", `${KEY}`, and that
    Variable Sets do not work as `${KEY}`.
