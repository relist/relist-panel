# Compose Screen Density Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One dense, plainly worded Compose screen: a true status, a two-line
header, one Editor sheet in place of seven cards, two Variables sheets, and a
Domain dialog with four visible fields.

**Architecture:** Five pull requests. The first fixes three faults behind the
current layout. The next four each replace one part of the screen. The pure
modules that read and write the file (`web/src/data/compose-simple/`) stay as
they are; new rules live in small pure modules with their own tests, and
components only draw them.

**Tech Stack:** Go (Docker Engine API), React 19, antd 6.5.1, react-router 8.4,
`yaml` 2.9.1, SWR, Vitest with Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-30-compose-screen-density-design.md`

## Global Constraints

- antd 6.5.1 and theme tokens only. No new dependency. The panel has no dark mode yet.
- Before touching `web/`, read https://ant.design/llms.txt and the pages of the
  components in use, and check props against the installed version.
- `docker-compose.yml` is the single source and one draft text is the truth for
  Simple, YAML and full screen. File bytes the user did not edit never change.
- Roles stay as in ADR-0031 and ADR-0032. An action a role lacks stays visible,
  disabled, with its reason.
- Status comes from the Engine API. No `docker compose ps` (ADR-0043).
- Words follow `CONTEXT.md` and GUIDELINES §9. Controls are at least 32 px, text
  at least 12 px. State is never colour alone.
- Real checks run in the sandbox (`task e2e:serve`, `.data/e2e/env`). Ask before
  `task e2e:down`.
- Commits: Conventional Commits, no scope. Each pull request updates the parts of
  `docs/GUIDELINES.md` it changes.

## Review Focus

1. A refresh that was sent before a save or a stop, and answers after it, must
   not bring the old file or the old status back (Task 3).
2. A migration that ended with code 0 beside a healthy Service must not turn the
   screen orange or red (Task 2).
3. Deleting a Compose with unsaved edits must not ask about losing them
   (Task 6).
4. A Service with two containers, one running and one stopped with an error, must
   read as stopped (Task 1).
5. A Service whose Domain is off is still reachable from other Composes, and the
   form must say so (Task 11).

---

## Pull request 1: true status, Stop asks, leaving asks

Branch `claude/compose-true-status`.

### Task 1: The status answer names each Service

**Files:**
- Modify: `internal/composes/engine.go`, `internal/composes/composes.go`
  (`ComposeStatus`), `internal/composes/status.go`,
  `internal/dockerexec/engine.go`
- Test: `internal/composes/status_test.go`, `internal/dockerexec/engine_test.go`

**Interfaces — Produces:**

```go
type EngineContainer struct {
	ID, Name, Service, Project string
	Running                    bool
	State                      string // Docker's: running, exited, restarting, created, paused, dead
	Health                     string // "", starting, healthy, unhealthy
	ExitCode                   int    // 0 unless it exited
}

type ServiceStatus struct {
	Name     string `json:"name"`
	Running  int    `json:"running"`
	Total    int    `json:"total"`
	State    string `json:"state"`
	Health   string `json:"health"`
	ExitCode int    `json:"exitCode"`
}
// ComposeStatus gains: ByService []ServiceStatus `json:"services,omitempty"`
```

`State`, `Health` and `ExitCode` are those of the Service's worst container. From
worst to best: dead or exited with a code other than 0; restarting; running and
unhealthy; exited with 0; created; paused or any other state; running and
starting; running.

- [ ] Write `TestStatusOfByService`: `web` with one running and one
  `exited`/`ExitCode: 1` container gives
  `{web, Running: 1, Total: 2, State: "exited", ExitCode: 1}`; `db` running and
  `unhealthy` beside running and healthy gives `Health: "unhealthy"`; `job`
  exited 0 gives `State: "exited", ExitCode: 0`; the list is sorted by name; a
  container with no Service label is counted in `Total` and not listed.
- [ ] Write `TestComposeAnswerCarriesServices`: the JSON of one Compose has
  `"services":[{"name":"web",…}]`, and a Compose that is not deployed has no
  `services` key.
- [ ] Extend the two `dockerexec` listing tests: `"Status":"Up 2 minutes
  (unhealthy)"` gives `Health: "unhealthy"`, and `"Status":"Exited (137) 3 hours
  ago"` gives `ExitCode: 137`. Add a table test for the exit code: `Up 2 minutes`,
  an empty text and `Restarting (1) 5 seconds ago` give 0, 0 and 1.
- [ ] Run `go test ./internal/composes ./internal/dockerexec`; the new tests fail
  to compile.
- [ ] Implement. `listCompose` reads `Status`; health uses
  `hostmetrics.ParseHealth`.
- [ ] Run the two packages and `./internal/httpapi ./internal/migration`; all
  pass. Commit `feat: say which Service of a Compose has stopped`.

### Task 2: What a Service's state means

**Files:**
- Create: `web/src/data/service-state.ts`, `web/src/data/service-state.test.ts`
- Modify: `web/src/data/types.ts`

**Interfaces — Consumes:** the wire of Task 1. **Produces:**

```ts
// types.ts
export type ServiceStatus = { name: string; running: number; total: number; state: string; health: string; exitCode: number };
export type ComposeStatus = { running: number; total: number; services?: ServiceStatus[] };

// service-state.ts
export type ServiceStateKey = 'running' | 'starting' | 'unhealthy' | 'restarting' | 'stopped' | 'finished' | 'not-started' | 'paused' | 'not-deployed' | 'not-running';
export type ServiceView = { name: string; key: ServiceStateKey; label: string; badge: 'success' | 'processing' | 'warning' | 'error' | 'default'; exitCode: number };
export function restartPolicies(yaml: string): Map<string, string>;
export function serviceViews(compose: Pick<Compose, 'lastDeployedAt' | 'status' | 'yamlContent'>, names?: readonly string[]): ServiceView[];
export function needsAttention(view: ServiceView): boolean; // stopped, restarting, unhealthy
export type ComposeTag = { badge: 'success' | 'warning' | 'error' | 'default'; hint: string; label: string };
export function composeTag(compose: Pick<Compose, 'lastDeployedAt' | 'status' | 'yamlContent'>): ComposeTag | undefined;
```

`serviceViews` lists `names` (default: the Services of the saved file) in their
order, then any other Service the host still has. `composeTag` is `undefined`
when today's tag applies.

- [ ] Write one table test per row of the spec's state table (section 6), with
  the labels `Running`, `Starting`, `Unhealthy`, `Restarting`, `Stopped`,
  `Finished`, `Not started`, `Paused`, `Not deployed`, `Not running`.
- [ ] Write the tag tests: `1/2 · importer stopped` error;
  `1/2 · importer restarting` warning; `2/2 · web unhealthy` error;
  `1/4 · 3 Services need attention` error; `Running · 1 finished` success;
  `undefined` for all running, for a stopped Compose, for one never deployed and
  for a status without `services`.
- [ ] Write: a file that does not parse gives no policies, so exit code 0 reads
  Finished, and nothing throws.
- [ ] Implement, run `vitest run src/data/service-state.test.ts`, commit
  `feat: tell stopped, finished and never deployed Services apart`.

### Task 3: Keep the status fresh without touching the draft

**Files:**
- Create: `web/src/pages/useComposeDraft.ts` + test,
  `web/src/pages/useStatusPoll.ts` + test
- Modify: `web/src/data/store.tsx` + test, `web/src/pages/ComposePage.tsx`

**Interfaces — Produces:**

```ts
// store: reads one Compose and its Service facts with no pending key and no stamp on failure
pollCompose: (composeId: number) => Promise<void>;
// useStatusPoll.ts
export const STATUS_POLL_MS = 30_000;
export function useStatusPoll(composeId: number | undefined, poll: (composeId: number) => Promise<void>): void;
// useComposeDraft.ts
export function useComposeDraft(compose: { id: number; yamlContent: string } | undefined): {
  draft: string;
  setDraft: (next: string) => void;
  /** Call with the text being saved, before the request. */
  willSave: (text: string) => void;
  /** Back to the saved file. */
  discard: () => void;
  /** The saved file changed under unsaved edits. */
  changedElsewhere: boolean;
};
```

- [ ] Store tests: a poll patches the status; a poll that started before a stop
  and answers after it changes nothing; a poll whose `updatedAt` is older than the
  stored one keeps the stored file; a failed poll rejects nothing and sets no
  pending key.
- [ ] `useStatusPoll` tests with fake timers: reads on open, again after 30 s,
  not while `document.hidden`, at once when the tab is shown again after more than
  30 s, and stops on unmount.
- [ ] `useComposeDraft` tests: a new saved file replaces an unedited draft; it
  keeps an edited one and sets `changedElsewhere`; my own save does not set it,
  and text typed while saving survives; `discard` takes the new file and clears
  it; another Compose id starts over.
- [ ] Page: use both hooks. While `changedElsewhere`, a warning Alert says "This
  file was changed by someone else. Saving replaces their version." with the
  button "Load the new version" (`discard`).
- [ ] Run the three test files and the store's, commit `feat: refresh a Compose's
  status every 30 seconds`.

### Task 4: Show the true state

**Files:**
- Modify: `web/src/components/primitives.tsx` (`ServiceStateTag` takes a
  `ServiceView`; the Monitor tab keeps its own container tag),
  `web/src/components/ServiceMonitor.tsx`, `web/src/pages/ComposePage.tsx`,
  `web/src/components/simple/{SimpleEditor,ServiceList,ServiceCard}.tsx`
- Test: `web/src/pages/ComposePage.test.tsx`,
  `web/src/components/simple/SimpleEditor.test.tsx`

**Interfaces — Consumes:** `serviceViews`, `composeTag`, `needsAttention`.
**Produces:** `SimpleEditor` prop `views: ServiceView[]` beside `services`.

- [ ] Page test: with `importer` exited 1 beside a running `api`, the header tag
  reads `1/2 · importer stopped`, the Status card lists `importer` as Stopped, the
  alert says "importer has stopped" with **Open logs**, and the button opens the
  Logs tab filtered to `importer`.
- [ ] Page test: a finished `migrate` beside a running `api` shows
  `Running · 1 finished` and no alert.
- [ ] Simple-mode test: the list says Stopped, and not "Not deployed".
- [ ] The Logs filter offers the Services of the file, the status and the log text
  (`logServiceOptions`).
- [ ] Implement, run both files, commit `fix: show a stopped Service as stopped`.

### Task 5: Stop asks first

**Files:**
- Create: `web/src/components/StopComposeModal.tsx` + test
- Modify: `web/src/pages/ComposePage.tsx`, `web/src/pages/ProjectPage.tsx`, their
  tests

**Interfaces — Produces:**

```tsx
export function StopComposeModal(props: { compose?: Compose; loading: boolean; onCancel(): void; onConfirm(): void }): ReactNode; // open while `compose` is set
```

- [ ] Tests: title "Stop shop?"; "Its 4 containers are stopped and removed." (one:
  "Its container is stopped and removed."); the enabled Domains' addresses, with
  "stops answering" for one and "stop answering" for more; no such sentence with
  none, and "Its Domains stop answering." when they cannot be read; "Volumes and
  files stay. Deploy starts it again."; Cancel stops nothing.
- [ ] Page tests: the menu item opens the dialog and calls no API; **Stop
  containers** calls it once and closes the dialog, also when it fails, so the
  page's error shows.
- [ ] Implement, run the three files, commit `fix: ask before stopping a Compose`.

### Task 6: One leave guard

**Files:**
- Create: `web/src/pages/useLeaveGuard.tsx` + test
- Modify: `web/src/components/ComposeTerminalTab.tsx`,
  `web/src/pages/ComposePage.tsx`

**Interfaces — Produces:**

```tsx
export type LeaveLoss = { edits: boolean; terminal?: string }; // terminal: the container's name
/** Reads `loss` when a navigation happens. Returns the dialog and a way to leave without asking. */
export function useLeaveGuard(composeId: number, loss: LeaveLoss): { dialog: ReactNode; leaveFreely: () => void };
// ComposeTerminalTab: new prop onSessionChange(container: string | undefined): void; its own blocker and dialog go
```

Title: "Leave without saving?" with edits, "Leave this Compose?" without. Body:
"Your changes to docker-compose.yml are lost." and "The terminal session in
`<container>` is closed." as they apply. Buttons: **Stay**, and **Leave without
saving** or **Leave**.

- [ ] Tests on a memory router: another page and another Compose ask; another tab
  of the same Compose does not; Stay stays and keeps the draft; Leave goes; both
  losses give one dialog with both lines; no loss asks nothing; `leaveFreely` then
  navigating asks nothing; `beforeunload` is prevented only with a loss.
- [ ] Page test: deleting a Compose with unsaved edits goes to the Environment
  with no dialog.
- [ ] Implement, run, commit `fix: ask before unsaved edits are lost`.

### Task 7: Guidelines, e2e and a real check

**Files:**
- Modify: `docs/GUIDELINES.md` §4.6 (status rail, Logs), §5, §8
- Create: `e2e/tests/compose-status.spec.ts`

- [ ] e2e: a Compose with a running `api` and an `importer` that exits 1. The
  header names it, the list says Stopped, Open logs shows its line. A migration
  that exits 0 leaves the tag green. `docker stop` on the host changes the tag
  within 40 s with no reload. Stop asks, Cancel keeps it running, confirming stops
  it. Leaving with an edit asks, and Stay keeps the text.
- [ ] Run Go tests, web typecheck and web tests, the new spec and the specs that
  touch this screen. Look at the screen at 1440 and 390 px.
- [ ] Commit `test: cover a stopped Service, Stop and leaving in e2e`.

---

## Pull request 2: the header

### Task 8: `ComposeHeader`

**Files:**
- Create: `web/src/components/compose/ComposeHeader.tsx` + test,
  `web/src/components/compose/ServerNamesModal.tsx` + test
- Modify: `web/src/pages/ComposePage.tsx`, `web/src/index.css` if the block needs
  a class to reach the page's edges, `docs/GUIDELINES.md` §4.6, §6, §8

**Interfaces — Produces:**

```tsx
export function ComposeHeader(props: {
  compose: Compose; tag: ComposeTag | undefined; badges: ReactNode;
  dirty: boolean; canSave: boolean; saving: boolean; onSave(): void; onDiscard(): void;
  menu: MenuProps['items']; deploy: ReactNode; tabs: ReactNode; // the tab bar
}): ReactNode;
export function deployLabel(state: { policy: 'waiting' | 'approve' | 'open'; dirty: boolean; hasSource: boolean }): string; // compose-view.ts
export function ServerNamesModal(props: { identity: { directory: string; projectName: string }; open: boolean; onClose(): void }): ReactNode;
```

- [ ] `deployLabel` tests: `Deploy`, `Save & Deploy`, `Build & Deploy`,
  `Save, Build & Deploy`, `Approve & Deploy`, `Waiting for approval`.
- [ ] Header tests: no Save, Discard or "Unsaved changes" with a clean draft; all
  three with a dirty one; Discard asks "Discard your changes?"; "Deployed 3
  minutes ago" carries "Last edited …" in its tooltip; a Compose never deployed
  shows "Last edited …".
- [ ] Names on the server: folder, docker compose project, internal hostname and
  "These never change, also when the Project or Environment is renamed."; a Viewer
  can open it.
- [ ] Move the tabs' content under the block, drop the yellow banner, the Modified
  mark and the Deploy identity card. The block sticks to the top from 992 px while
  dirty. Update every e2e step that saved from the banner.
- [ ] Measure at 1440×900: content starts at 170 px or less. Commit, open the pull
  request.

---

## Pull request 3: the Editor sheet

### Task 9: The sheet, its left column and its head

**Files:**
- Create: `web/src/components/compose/{EditorSheet,ServicesColumn,SourceBlock,ServiceHead}.tsx`
  + tests
- Modify: `web/src/pages/ComposePage.tsx`,
  `web/src/components/simple/SimpleEditor.tsx`; delete `ServiceList.tsx`,
  `ServiceCard.tsx` and `SourceCard.tsx` once nothing uses them

**Interfaces — Produces:** `EditorSheet` owns the selected Service for both modes:
`{ selected: string | undefined; onSelect(name: string): void }`. `SimpleEditor`
takes them as props and reports `toCheck: Map<string, number>` up through
`onToCheck`.

- [ ] Tests: rows in file order with an accessible state name; text only for a
  state other than Running; "2 to check"; the refresh tooltip; Source for none,
  git and zip with every line the spec keeps; a Viewer sees the same column with
  no "Add a Service"; choosing a Service in YAML mode reveals its line.

### Task 10: `SettingRow` and the first rows

**Files:**
- Create: `web/src/components/compose/SettingRow.tsx` + test
- Modify: `web/src/components/simple/sections/{SectionBlock,RunsSection,StorageSection,EnvironmentSection}.tsx`
  + tests

**Interfaces — Produces:**

```tsx
export function SettingRow(props: { label: ReactNode; labelFor?: string; note?: ReactNode; last?: boolean; children: ReactNode }): ReactNode;
export function variablesNote(rows: EffectiveVariable[], environment: string, dirty: boolean): string; // data/variables-note.ts
```

- [ ] Tests: the label names its control; the read-only fallback shows in each
  row; each note of the spec's table, word for word; `variablesNote` for "All from
  production.", one key set twice, several, none, and "From the saved file."

### Task 11: Who can reach it

**Files:** Modify `ReachSection.tsx`, `SimpleEditor.tsx` (passes every Domain of
the Service, not the enabled ones), `AddServiceModal.tsx`, tests.

**Interfaces — Produces:** `reachView(reach: Section<Reach>, domains: Domain[]):
{ value: Reach; disabled: Partial<Record<Reach, string>>; offOnly?: Domain }` in
`web/src/data/compose-simple/reach-view.ts`. `disabled` maps a choice to its
reason.

- [ ] Tests: no Domain; one enabled (first two disabled with the spec's tooltip);
  one off and no network in the file, giving `others` with `compose` disabled and
  "Its Domain shop.localhost is off, but still connects it to other Composes.
  Delete the Domain to limit it."; one off and one on; Domains still loading.

### Task 12: Health, limits, restart, stopping, only in YAML

**Files:** Modify `HealthSection`, `ResourcesSection` (split: Limits, and "When
stopping it"), `RestartSection`, `MoreSection`, tests.

- [ ] Tests: the four restart sentences write the four values, and no `restart`
  shows "Leave it stopped" without writing; the health note in words with Change
  timing; zero-downtime still forbids Off; `stop_grace_period` in "Wait [ ]
  seconds, then force it to stop"; a click on a chip opens YAML at the key.

### Task 13: Strips, YAML mode, small screens

**Files:** Create `web/src/components/compose/StoppedStrip.tsx` + test and
`lastLogLine(logs: string, service: string): string | undefined` in
`compose-view.ts`. Modify `EditorSheet`, `docs/GUIDELINES.md` §4.6 and §6, the
e2e specs `editor`, `simple-editor`, `notifications`; create
`e2e/tests/compose-screen.spec.ts` with the spec's `shop`.

- [ ] Tests: last line of that Service only, `web2` is not `web`; the fallback
  "importer stopped with exit code 1"; one read per selection; the strip in both
  modes.
- [ ] Check in the browser: `web` of `shop` fits 1440×900 with no scrolling; 992,
  768 and 390 px with no sideways scroll; Viewer, Editor, Admin. Commit,
  open the pull request.

---

## Pull request 4: the Variables tab

### Task 14: "For every Service"

**Files:**
- Create: `web/src/components/compose/EveryServiceVariables.tsx` + test,
  `mergedVariables(own: ComposeVariable[], environment: EnvironmentVariable[]):
  MergedVariable[]` in `web/src/components/variables-view.ts`
- Modify: `web/src/components/VariablesPanel.tsx` (the modals and Paste .env become
  usable without its table), `ComposeVariablesTab.tsx`

`MergedVariable = { key: string; own?: ComposeVariable; environment?:
EnvironmentVariable }`, own rows first, each group in its present order.

- [ ] Tests: count of merged keys; "This Compose (production has info)"; a secret
  on either side gives "This Compose (also set in production)" and its value is
  nowhere in the DOM; Environment rows have no actions; the footer's key exists;
  filter above ten rows; "What a Service gets" opens the modal for that Service.

### Task 15: "For some Services only"

**Files:**
- Create: `web/src/components/compose/VariableSetStrips.tsx` + test,
  `SetOrderModal.tsx` + test
- Modify: `ComposeVariablesTab.tsx`, `bindings-view.ts`; delete
  `VariableSetsCard.tsx` and `ComposeBindingsCard.tsx` with their tests moved

**Interfaces — Produces:** in `bindings-view.ts`,
`boundServices(setId: number, bindings): string[]`,
`withSet(setIds: number[], setId: number): number[]` (appends),
`withoutSet(...)`. Service names come from the saved file (`serviceNames`), not
from the Domains answer.

- [ ] Tests: the empty line; add and remove a chip write that Service's whole
  list; a set is added last; order line and modal only from two sets; a stale
  chip can only be removed; a Service with `network_mode` is not stale; rename,
  delete with its Services named, Paste .env; writes to one Service stay in order.
- [ ] Update `docs/GUIDELINES.md` §4.6 and the e2e spec. Commit, open the pull
  request.

---

## Pull request 5: the Domain dialog

### Task 16: One HTTPS choice and the example line

**Files:** Modify `web/src/pages/domains-view.ts` + test.

**Interfaces — Produces:**

```ts
export type HttpsChoice = 'off' | 'letsencrypt' | 'uploaded' | 'custom';
export function httpsChoice(d: Pick<DomainInput, 'https' | 'certProvider'>): HttpsChoice;
export function httpsFields(choice: HttpsChoice, resolver: string): Pick<DomainInput, 'https' | 'certProvider' | 'certResolver'>;
export function domainExample(values: DomainFormValues): string | undefined; // undefined until Host and Service are set
export function usesMoreOptions(domain: Domain): boolean;
```

- [ ] Tests: all four choices both ways; examples with path only, strip, add,
  strip and add ("https://shop.example.com/api/users goes to web:80/users"), and
  strip with path `/`; a wildcard host as the API accepts it; `usesMoreOptions`
  for each folded field.

### Task 17: The dialog

**Files:** Modify `web/src/components/DomainFormModal.tsx`,
`ComposeDomainsTab.tsx`, tests, `docs/GUIDELINES.md` §4.6, `e2e/tests/domain-toggle.spec.ts`,
`compose-screen.spec.ts`.

- [ ] Tests: four fields at first; the fold is open for a Domain that uses it and
  opens on a server error for one of its fields; "Without /api" disabled for `/`;
  the entrypoint placeholder follows HTTPS; an Admin can create a group; the
  submitted body is today's for the same input.
- [ ] Browser check, commit, open the pull request.
