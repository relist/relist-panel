# Simple Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Simple mode to the Compose Editor tab. It is an Admin-only form,
one Service at a time, that reads and writes the same `docker-compose.yml`
text as YAML mode, so the two switch freely.

**Architecture:**
- A pure module, `web/src/data/compose-simple/`, holds every read and write.
  - It parses `draft` with `yaml`'s `parseDocument` and edits with
    `setIn`/`deleteIn`.
  - It writes back with `toString()` options detected from the file, so
    untouched lines stay byte-identical.
- React components in `web/src/components/simple/` render the form over that
  module.
  - Every edit goes through one hook, `useSimpleDraft`, which calls the page's
    existing `setDraft`.
  - The hook holds an edit back behind the tidy notice when the file would
    not round-trip exactly.
- Nothing changes on the server. The only Go addition is a test that pins the
  readable alias to fixtures the web test also reads.

**Tech Stack:**
- Web: React 19, antd 6.5.1, `yaml` 2.9.1, Monaco through
  `@monaco-editor/react`, SWR, Vitest with Testing Library.
- Go: one `_test.go` file only.
- e2e: Playwright.

**Spec:** `docs/superpowers/specs/2026-12-14-simple-editor-design.md`

## Global Constraints

- **No server changes.** No new endpoint, no Go product code. The Go side
  gets only `internal/composes/readable_alias_fixtures_test.go`.
- **Admins only.** `canEditFile = isAdmin` (`ComposePage.tsx:154`) gates the
  mode switch. A non-admin sees today's read-only YAML and no switch.
- **One text is the truth.** Simple mode reads `draft` and writes `draft`
  through `setDraft`, and has no state of its own for file content. Modified,
  Discard, Preview, Save, Deploy, the dirty banner and the fullscreen editor
  stay unchanged.
- **The file keeps its shape.** The module never reorders keys, changes
  quotes, re-indents, folds lines, drops comments or drops unknown keys. A
  value it cannot represent is read-only and left byte-identical.
- **Constants:**
  - shared network: `SHARED_NETWORK = 'relist-network'`;
  - build prefix: `./src`;
  - alias suffix: `internal`;
  - DNS label max 63, name max 253.
- **The localStorage key** for the mode is `relist.composeEditorMode`. Its
  values are `'simple' | 'yaml'`. An Admin with nothing stored starts in
  `'simple'`.
- **antd 6.5.1 only.**
  - Use `Space.Compact` and `Space.Addon`, never `addonBefore`/`addonAfter`.
  - The service list is `Menu mode="inline"`.
  - Use `Form layout="vertical"`, with help text in `Form.Item extra`.
  - Before touching `web/`, read https://ant.design/llms.txt and the pages for
    the components you use (AGENTS.md).
- **Exact copy** (other copy follows `docs/GUIDELINES.md`):

  | Where | Copy |
  |---|---|
  | Mode switch | `Simple` / `YAML` |
  | Service list group title | `Services · {n}` |
  | Add button | `+ Add a service` |
  | Tidy modal title | `Simple mode will tidy the spacing on {n} lines. Values and comments stay.` |
  | Tidy modal buttons | `Tidy and continue`, `Cancel` |
  | Refusal | `Simple mode can't read this file: {message}`, plus ` (line {line})` when known; button `Back to YAML` |
  | Folder help | `Written as {context}` |
  | No Source | `This Compose has no Source yet`; button `Connect a repository` |
  | Sparse warning | `This folder isn't checked out` |
  | Host folder hint | `may need an Approval: checked when you save` |
  | No storage | `None. Files {service} writes inside its container are lost on each deploy.` |
  | Health check required tag | `Required: Zero-downtime deploy is on` |
  | Last check | `Last check: {health}` |
  | Health check hint | `Docker runs this inside the container, so the image needs wget or curl.` |
  | More header | `{n} settings only YAML mode shows`; per key `Open in YAML` |
  | Attention tag | `{n} to check` |
  | Environment caption | `Shows the saved file.`; link `Edit in Variables` |

- **The web-address health check** is written exactly as
  `test: ["CMD-SHELL", "wget -q --spider <url> || curl -fsS <url> > /dev/null"]`
  with `<url> = http://localhost:<port><path>`.
- **Node modules.** The worktree has none. Run `pnpm --dir web install
  --frozen-lockfile` once before the first web test.

## Review Focus

1. **Anchors and merge keys.** A Service whose owned key is a YAML alias
   (`*ref`), or that has `<<:` and lacks the key, must show that section
   read-only. Editing through the alias would change every other Service
   sharing the anchor. → Task 1 (`ownedValue`) and Task 5.
2. **CRLF files and files with no final newline.** `toString()` always emits
   `\n` and a final newline. The writer must restore both, or every line
   shows as changed and the tidy notice fires on a clean file. → Task 1.
3. **Fast typing.** Two edits applied before React re-renders must both land,
   each on the text the previous one produced. A stale `draft` closure would
   drop the first. → Task 10.
4. **A new or empty Compose** (`''`, `services:` with no value, no
   `services` key) opens Simple with an empty list, and Add a service
   creates the `services:` map. It is not a refusal. → Tasks 1 and 9.
5. **Names that alias rules reject.** For example `My_API`, a name with no
   letters or digits, or a label over 63 characters. The form still works,
   and the alias line says why there is no alias instead of crashing or
   showing a wrong one. → Tasks 2 and 12.

---

## File Structure

```
web/src/data/compose-simple/
  document.ts        open, refuse, write with detected format, tidy check, ownedValue, Section type, bareNull
  diff.ts            lineDiff (LCS over lines): tests and the tidy count
  alias.ts           slugify (mirror of internal/slug), readableAlias, SHARED_NETWORK
  alias-fixtures.json   shared with the Go test
  folder.ts          Folder in repo rules
  runs.ts            image / build
  reach.ts           networks / relist-network
  units.ts           parseSeconds, parseMemory
  health.ts          healthcheck
  resources.ts       mem_limit, cpus, stop_grace_period (or deploy.resources.limits)
  restart.ts         restart
  storage.ts         volumes (service) + top-level volumes
  services.ts        list, add, delete, name rules, volume key
  more.ts            unownedKeys, keyLine
  attention.ts       violationsByService
  owned-lines.ts     line ranges and labels for YAML-mode decorations (Task 17)
  fixtures.ts        sample compose texts used across tests
  *.test.ts          one per module
web/src/components/simple/
  editor-mode.ts     readEditorMode / writeEditorMode
  useSimpleDraft.ts  apply(edit) with the tidy gate
  TidyModal.tsx
  SimpleEditor.tsx   refusal, list, selected Card
  ServiceList.tsx    Menu
  ServiceCard.tsx    Card, ⋯ menu, policy Alert, sections
  sections/RunsSection.tsx, ReachSection.tsx, EnvironmentSection.tsx,
           StorageSection.tsx, HealthSection.tsx, ResourcesSection.tsx,
           RestartSection.tsx, MoreSection.tsx
  AddServiceModal.tsx
  *.test.tsx
web/src/pages/ComposePage.tsx   (modify) mode switch, body swap, reveal in YAML
web/src/components/YamlEditor.tsx (modify, Task 17) decorations prop
internal/composes/readable_alias_fixtures_test.go
e2e/tests/simple-editor.spec.ts
```

Every section module exports a `read*` that returns a `Section<T>` and
`write*` functions that change only that section's keys. Components never
touch `yaml` nodes directly.

---

### Task 1: Document core: open, write with the file's own format, tidy check

**Files:**
- Create: `web/src/data/compose-simple/document.ts`,
  `web/src/data/compose-simple/diff.ts`,
  `web/src/data/compose-simple/fixtures.ts`
- Test: `web/src/data/compose-simple/document.test.ts`,
  `web/src/data/compose-simple/diff.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type FileFormat = {
    indent: 2 | 4; indentSeq: boolean; flowCollectionPadding: boolean;
    crlf: boolean; finalNewline: boolean;
  };
  export type Section<T> = { kind: 'editable'; value: T } | { kind: 'readOnly'; reason: string };
  export type Opened =
    | { ok: true; doc: Document.Parsed; format: FileFormat }
    | { ok: false; message: string; line: number | null };
  export function detectFormat(text: string): FileFormat;
  export function openCompose(text: string): Opened;
  export function writeCompose(doc: Document, format: FileFormat): string;
  /** Opens, runs edit, writes. Throws if text does not open. */
  export function applyEdit(text: string, edit: (doc: Document.Parsed) => void): string;
  /** null when text round-trips exactly; else the tidied text and how many original lines change. */
  export function tidyPreview(text: string): { tidied: string; lines: number } | null;
  export function serviceMap(doc: Document.Parsed, service: string): YAMLMap | null;
  export type Owned = { state: 'absent' } | { state: 'own'; node: unknown } | { state: 'shared' };
  export function ownedValue(doc: Document.Parsed, service: string, path: string[]): Owned;
  /** A null scalar that prints as a bare `key:`. */
  export function bareNull(): Scalar;
  // diff.ts
  export function lineDiff(before: string, after: string): { removed: string[]; added: string[] };
  ```
- `fixtures.ts` exports named strings used by later tasks:
  - `FOUR_SPACE`, `TWO_SPACE_SEQ_INDENTED` (`-` under its key),
    `TWO_SPACE_SEQ_FLUSH` (`-` level with its key);
  - `WITH_COMMENTS`, `WITH_ANCHORS` (an `x-defaults: &defaults` map merged
    by `<<: *defaults`, plus a Service whose `environment` is `*env`);
  - `BUILD_STRING`, `BUILD_MAP`, `NETWORKS_LIST`, `NETWORKS_MAP`,
    `DEPLOY_LIMITS`;
  - `UNTIDY` (`nginx   # c`, three blank lines, `{image: a,  restart: always}`);
  - `CRLF` (the TWO_SPACE text with `\r\n`), `NO_FINAL_NEWLINE`.

**Rules for `detectFormat`:**
- `indent`: the leading spaces of the first indented line under `services:`.
  Use 4 if that is 4, else 2.
- `indentSeq`: false when the first block-sequence `- ` line sits at the same
  column as its parent key, else true. Default true.
- `flowCollectionPadding`: true when the first `[` or `{` flow collection is
  followed by a space. Default false.
- `crlf`: the text contains `\r\n`.
- `finalNewline`: the text ends with `\n`, or is empty.

**`writeCompose`:**
- Calls `doc.toString({ indent, indentSeq, lineWidth: 0, flowCollectionPadding })`.
- Then restores `\r\n` when `crlf`, and strips the final newline when
  `!finalNewline`.

**`openCompose` refuses:**
- when `doc.errors` is non-empty: message is the error's `message`, line is
  `linePos[0].line`;
- when `services` is present and is neither a map nor null: message
  ``services must be a map of Service names``, line is that key's line.

`''`, `services:` and a file with no `services` key all open.

**`ownedValue`:**
- `shared` when the node at `path` is an `Alias`, or when the Service is an
  alias.
- `shared` when the key is absent and the Service map has a `<<` key.
- `absent` when the key is absent otherwise.
- `own` when the key holds a node of its own.

- [ ] **Step 1: Install web deps** — `pnpm --dir web install --frozen-lockfile`. Expected: exits 0.
- [ ] **Step 2: Write the failing tests**

  ```ts
  // diff.test.ts
  it('reports only changed lines', () => {
    expect(lineDiff('a\nb\nc\n', 'a\nB\nc\n')).toEqual({ removed: ['b'], added: ['B'] });
  });
  // document.test.ts
  it.each(['FOUR_SPACE','TWO_SPACE_SEQ_INDENTED','TWO_SPACE_SEQ_FLUSH','WITH_COMMENTS','WITH_ANCHORS',
           'BUILD_STRING','BUILD_MAP','NETWORKS_LIST','NETWORKS_MAP','DEPLOY_LIMITS','CRLF','NO_FINAL_NEWLINE'])
    ('%s round-trips byte-identical', (name) => {
      const text = fixtures[name];
      expect(applyEdit(text, () => {})).toBe(text);
      expect(tidyPreview(text)).toBeNull();
    });
  it('UNTIDY: the tidy diff is exactly the three spacing changes', () => {
    const t = tidyPreview(fixtures.UNTIDY)!;
    expect(lineDiff(fixtures.UNTIDY, t.tidied).added).toEqual(['    image: nginx # c', '  b: {image: a, restart: always}']);
    // blank-line run: 3 blank lines become 1
    expect(t.lines).toBe(4);
  });
  it('refuses bad YAML with its line', () => {
    expect(openCompose('services:\n  web:\n    image: [\n')).toMatchObject({ ok: false, line: 3 });
  });
  it('refuses services that is a list', () => {
    expect(openCompose('services:\n  - web\n')).toEqual({ ok: false, message: 'services must be a map of Service names', line: 1 });
  });
  it.each(['', 'services:\n', 'name: x\n'])('opens %j as an empty Compose', (t) => {
    expect(openCompose(t).ok).toBe(true);
  });
  it('ownedValue: an alias or a merged Service is shared', () => {
    const doc = (openCompose(fixtures.WITH_ANCHORS) as any).doc;
    expect(ownedValue(doc, 'api', ['environment']).state).toBe('shared');
    expect(ownedValue(doc, 'web', ['restart']).state).toBe('shared'); // web has <<: *defaults and no restart
    expect(ownedValue(doc, 'web', ['image']).state).toBe('own');
  });
  it('bareNull prints a bare key', () => {
    expect(applyEdit('volumes:\n  a:\n', (d) => d.setIn(['volumes', 'b'], bareNull()))).toBe('volumes:\n  a:\n  b:\n');
  });
  ```

  Adjust the UNTIDY expectations to the fixture you write. The point is that
  the added lines are exactly the spacing-only versions.
- [ ] **Step 3: Run** `pnpm --dir web test src/data/compose-simple` — expect FAIL (modules missing).
- [ ] **Step 4: Implement** `document.ts` and `diff.ts` to the signatures and rules above. `tidyPreview.lines` is `lineDiff(text, tidied).removed.length`.
- [ ] **Step 5: Run** `pnpm --dir web test src/data/compose-simple && pnpm --dir web typecheck` — expect PASS.
- [ ] **Step 6: Commit** — `feat: add the Simple editor's YAML document core`

---

### Task 2: Readable alias, pinned to Go by shared fixtures

**Files:**
- Create: `web/src/data/compose-simple/alias.ts`,
  `web/src/data/compose-simple/alias-fixtures.json`,
  `internal/composes/readable_alias_fixtures_test.go`
- Test: `web/src/data/compose-simple/alias.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const SHARED_NETWORK = 'relist-network';
  export function slugify(value: string): string; // exact port of internal/slug.Slugify
  export type AliasResult = { ok: true; alias: string } | { ok: false; problem: string };
  export function readableAlias(names: { service: string; compose: string; environment: string; project: string }): AliasResult;
  ```
- The rules mirror `readableSuffix` + `aliasPart` + `dnsName`
  (`internal/composes/networks.go:138-175`):
  - Each part is slugified.
  - A part whose slug is `x` while its trimmed lowercase name is not `x`
    fails.
  - A label over 63 characters fails, and so does a joined name over 253.
  - The alias is `service.compose.environment.project.internal`.
- The `problem` text is for display and is not compared with Go.

**Fixtures** (`alias-fixtures.json`, an array of
`{service, compose, environment, project, alias: string | null}`), at least:
- `api / Shop / production / My SaaS` → `api.shop.production.my-saas.internal`
- `My_API / shop / prod / p` → `my-api.shop.prod.p.internal`
- `--a-- / shop / prod / p` → `a.shop.prod.p.internal`
- `x / shop / prod / p` → `x.shop.prod.p.internal`
- `ร้าน / shop / prod / p` → `null`
- a 64-character service name → `null`
- four 63-character parts → `null` (the joined name is over 253)

- [ ] **Step 1: Write `alias-fixtures.json` and the failing web test** — for every fixture row, `readableAlias(row)` is `{ ok: true, alias }` when `alias` is a string and `{ ok: false }` when it is `null`. Add `slugify('My  SaaS!') === 'my-saas'` and `slugify('!!!') === 'x'`.
- [ ] **Step 2: Write the failing Go test** `TestReadableAliasMatchesWebFixtures`.
  - It reads `../../web/src/data/compose-simple/alias-fixtures.json`.
  - Per row, it builds `readableSuffix(networkIdentity{Compose, Environment, Project})`,
    `aliasPart("service name", service)`, then
    `dnsName(append([]string{serviceSlug}, parts...)...)`.
  - It asserts the result equals `alias`, or that some step reported a
    problem when `alias` is `null`.
- [ ] **Step 3: Run** `pnpm --dir web test src/data/compose-simple/alias.test.ts` and `go test ./internal/composes/ -run ReadableAliasMatchesWebFixtures` — web FAIL (no module); Go PASS once the JSON exists (it pins today's Go).
- [ ] **Step 4: Implement** `alias.ts`.
- [ ] **Step 5: Run** both commands — expect PASS.
- [ ] **Step 6: Commit** — `feat: compute the readable relist-network alias in the web`

---

### Task 3: Runs: image or Build from Source, with the folder rules

**Files:**
- Create: `web/src/data/compose-simple/folder.ts`, `web/src/data/compose-simple/runs.ts`
- Test: `folder.test.ts`, `runs.test.ts` (same dir)

**Interfaces:**
- Consumes: `Section`, `ownedValue`, `serviceMap` (Task 1).
- Produces:
  ```ts
  // folder.ts — "folder" is repo-relative, '' is the repo root
  export function parseFolderInput(input: string): { ok: true; folder: string } | { ok: false; error: string };
  export function contextToFolder(context: string): string | null; // null = outside ./src
  export function folderToContext(folder: string): string;          // '' -> './src', 'a/b' -> './src/a/b'
  export function folderCheckedOut(folder: string, sparsePaths: string[]): boolean;
  // runs.ts
  export type Runs = { kind: 'image'; image: string } | { kind: 'build'; folder: string; dockerfile: string };
  export function readRuns(doc: Document.Parsed, service: string): Section<Runs>;
  export function writeRuns(doc: Document.Parsed, service: string, next: Runs): void;
  ```

**Rules:**
- **`parseFolderInput`:**
  - It strips leading `./` and trailing `/`.
  - A `..` segment gives `A folder can't use ..`.
  - A leading `/` gives `Type a path inside the repository, without a leading /`.
- **`contextToFolder`:**
  - `./src`, `src`, `./src/` → `''`.
  - `./src/api`, `src/api/` → `'api'`.
  - `.`, `./docker`, a URL, or anything containing `${` → `null`.
- **`folderCheckedOut`:** true when `sparsePaths` is empty, or when `folder`
  equals or is under one of them (after the same normalising).
- **`readRuns`:**
  - Both `image` and `build` → readOnly `Uses both image and build · Edit in YAML`.
  - A build context with no folder → readOnly
    `Builds from {context}, outside the Source · Edit in YAML`.
  - A `shared` owned value → readOnly `Uses a shared YAML anchor · Edit in YAML`.
  - Neither key → `{ kind: 'image', image: '' }`.
  - `dockerfile` absent → `''`.
- **`writeRuns`:**
  - Switching kind deletes the other key.
  - If the folder is unchanged, the context scalar is not touched, whether
    `build` is a string or a map.
  - A string `build` stays a string while `dockerfile` is `''`. It becomes a
    map `{context, dockerfile}` when a dockerfile is set.
  - `dockerfile: ''` deletes the `dockerfile` key from a map.
  - Other build-map keys (`target`, `args`) are kept.

- [ ] **Step 1: Write failing tests:**
  - every `parseFolderInput`/`contextToFolder` case above;
  - `folderCheckedOut('api', ['web'])` is `false`;
  - `folderCheckedOut('web/app', ['web'])` is `true`.

  Runs tests:
  - `BUILD_STRING` reads `{kind:'build', folder:'services/api', dockerfile:''}`;
  - editing only the dockerfile on `BUILD_MAP` changes exactly the
    `dockerfile:` line (assert `lineDiff` has one removed and one added line);
  - switching `image→build` on a Service with `image: nginx` gives
    `build: ./src/api` and no `image`;
  - a Service with both keys reads readOnly and `writeRuns` is never called
    by the test.
- [ ] **Step 2: Run** `pnpm --dir web test src/data/compose-simple/folder.test.ts src/data/compose-simple/runs.test.ts` — FAIL.
- [ ] **Step 3: Implement** both modules.
- [ ] **Step 4: Run** the same — PASS.
- [ ] **Step 5: Commit** — `feat: read and write a Service's image or build folder`

---

### Task 4: Who can reach it

**Files:**
- Create: `web/src/data/compose-simple/reach.ts`
- Test: `reach.test.ts`

**Interfaces:**
- Consumes: Task 1, `SHARED_NETWORK` (Task 2).
- Produces:
  ```ts
  export type Reach = 'compose' | 'others' | 'internet';
  export function readReach(doc: Document.Parsed, service: string, enabledDomainServices: ReadonlySet<string>): Section<Reach>;
  export function writeReach(doc: Document.Parsed, service: string, next: 'compose' | 'others'): void;
  ```

**Rules** (these mirror `sharedNetworkJoins`, `networks.go:37`):
- `network_mode` set → readOnly `Uses network_mode: {value} · Edit in YAML`.
- Any label key starting with `traefik.`, in the list (`k=v`) or map form →
  readOnly `Joins relist-network through its Traefik labels · Edit in YAML`.
- The Service is in `enabledDomainServices` → `internet`.
- `networks` lists `relist-network`, in the list or map form → `others`.
  Otherwise → `compose`.
- `networks` that is neither a list nor a map, or is `shared` → readOnly.
- **Write `others`:**
  - no `networks` → a block list `- relist-network`;
  - a list → append;
  - a map → add `relist-network:` with `bareNull()`;
  - already present → no change.
- **Write `compose`:** remove the item or key, and delete `networks` if that
  leaves it empty.

- [ ] **Step 1: Failing tests:**
  - `NETWORKS_LIST` and `NETWORKS_MAP` each round-trip `compose → others → compose`
    back to the original text;
  - adding to a Service with no networks adds exactly two lines,
    `    networks:` and `      - relist-network` (indent per fixture);
  - the traefik-label and `network_mode` cases read readOnly;
  - a Service in the domain set reads `internet`.
- [ ] **Step 2: Run** `pnpm --dir web test src/data/compose-simple/reach.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat: read and write who can reach a Service`

---

### Task 5: Health check

**Files:**
- Create: `web/src/data/compose-simple/units.ts`, `web/src/data/compose-simple/health.ts`
- Test: `units.test.ts`, `health.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // units.ts
  export function parseSeconds(value: unknown): number | null; // only /^\d+s$/ strings
  export function formatSeconds(seconds: number): string;      // `${n}s`
  // health.ts
  export type HealthTiming = { interval: number | null; retries: number | null; startPeriod: number | null };
  export type Health =
    | { kind: 'off' }
    | { kind: 'web'; port: number; path: string; timing: HealthTiming }
    | { kind: 'command'; command: string; timing: HealthTiming };
  export function webCheckCommand(port: number, path: string): string;
  export function readHealth(doc: Document.Parsed, service: string): Section<Health>;
  export function writeHealth(doc: Document.Parsed, service: string, next: Health): void;
  ```

**Rules:**
- **`webCheckCommand(3000, '/health')`** is
  `wget -q --spider http://localhost:3000/health || curl -fsS http://localhost:3000/health > /dev/null`.
- **Read:**
  - no `healthcheck`, or `disable: true` → `off`;
  - a test that exactly matches `["CMD-SHELL", webCheckCommand(p, path)]` → `web`;
  - other `CMD-SHELL` arrays, a plain string test, or `CMD` arrays (args
    joined with a space) → `command`;
  - `NONE` → readOnly;
  - a key outside `test, interval, timeout, retries, start_period,
    start_interval, disable` → readOnly;
  - a timing value `parseSeconds` rejects → readOnly;
  - `shared` → readOnly.
- **Write:**
  - Writes only the keys whose value differs from the current `readHealth`.
  - `off` deletes `healthcheck`.
  - Writing `web` or `command` over a `disable: true` deletes `disable`.
  - A new `test` is a flow sequence with both items `QUOTE_DOUBLE`.
  - A `null` timing deletes its key.
  - `timeout` and `start_interval` are never touched.

- [ ] **Step 1: Failing tests:**
  - `parseSeconds('30s') === 30`;
  - `parseSeconds('1m30s') === null`;
  - `parseSeconds(30) === null`.

  Health tests:
  - Writing `web` 3000 `/health`, interval 10, on a 2-space file, gives
    exactly:

    ```
        healthcheck:
          test: ["CMD-SHELL", "wget -q --spider http://localhost:3000/health || curl -fsS http://localhost:3000/health > /dev/null"]
          interval: 10s
    ```
  - It reads back as `web`.
  - Changing only `retries` changes one line.
  - `timeout: 5s` survives a `web` edit.
  - `test: ["CMD", "pg_isready"]` reads `command: 'pg_isready'`.
  - `disable: true` reads `off`.
  - `test: NONE` reads readOnly.
  - In `WITH_ANCHORS`, the Service merged with `<<: *defaults` and no
    `healthcheck` of its own reads readOnly.
- [ ] **Step 2: Run** `pnpm --dir web test src/data/compose-simple/units.test.ts src/data/compose-simple/health.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat: read and write a Service's health check`

---

### Task 6: Resources and Restart

**Files:**
- Create: `web/src/data/compose-simple/resources.ts`, `web/src/data/compose-simple/restart.ts`
- Modify: `web/src/data/compose-simple/units.ts` (add `parseMemory`)
- Test: `resources.test.ts`, `restart.test.ts`

**Interfaces:**
- Consumes: `parseSeconds`, `formatSeconds` (Task 5).
- Produces:
  ```ts
  export type Memory = { amount: number; unit: 'MB' | 'GB' };
  export function parseMemory(value: unknown): Memory | null; // /^(\d+)([mg])$/i, integers only
  export type Field<T> = { kind: 'editable'; value: T | null } | { kind: 'readOnly'; raw: string };
  export type Resources = { where: 'service' | 'deploy'; memory: Field<Memory>; cpus: Field<number>; stopGrace: Field<number> };
  export function readResources(doc: Document.Parsed, service: string): Resources;
  export function writeMemory(doc: Document.Parsed, service: string, value: Memory | null): void;
  export function writeCpus(doc: Document.Parsed, service: string, value: number | null): void;
  export function writeStopGrace(doc: Document.Parsed, service: string, seconds: number | null): void;
  export type Restart = 'no' | 'always' | 'on-failure' | 'unless-stopped';
  export function readRestart(doc: Document.Parsed, service: string): Section<Restart | null>; // null = absent
  export function writeRestart(doc: Document.Parsed, service: string, next: Restart): void;
  ```

**Rules:**
- **`where`** is `'deploy'` when `deploy.resources.limits` is a map. Memory
  and cpus are then read and written there as `memory` and `cpus`.
  `stop_grace_period` is always on the Service.
- **Memory** is written as `${amount}m` or `${amount}g`.
- **cpus:**
  - A number or a numeric string reads as a number. A positive value is
    editable; anything else is readOnly with `raw` set to its source text.
  - A write keeps a string as a quoted string; a new value is a number.
- **Removing** (`null`) deletes the key. In deploy form it also deletes
  `limits`, `resources` and `deploy` when the delete leaves each one empty.
- **Both forms present** (top-level `mem_limit` and `deploy` limits memory):
  memory is readOnly. The same goes for cpus.
- **Restart:**
  - `'no'` is written as `"no"` (`QUOTE_DOUBLE`).
  - `on-failure:3` or any other value → readOnly
    `Restart policy {value} · Edit in YAML`.

- [ ] **Step 1: Failing tests:**
  - Setting 512 MB, 0.5 cpus and 30 s on a Service with none of them adds
    exactly `mem_limit: 512m`, `cpus: 0.5` and `stop_grace_period: 30s`.
  - `DEPLOY_LIMITS` reads `where: 'deploy'`.
  - Clearing its memory removes one line.
  - Clearing both memory and cpus removes the whole `deploy:` block, when it
    held only limits.
  - `1.5g` reads readOnly with `raw: '1.5g'`.
  - `1m30s` stop grace reads readOnly.
  - `writeRestart('no')` gives `restart: "no"`.
  - `restart: on-failure:3` reads readOnly.
- [ ] **Step 2: Run** `pnpm --dir web test src/data/compose-simple/resources.test.ts src/data/compose-simple/restart.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat: read and write resource limits and restart`

---

### Task 7: Storage

**Files:**
- Create: `web/src/data/compose-simple/storage.ts`
- Test: `storage.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Mount =
    | { kind: 'named'; volume: string; target: string; mode: string | null }
    | { kind: 'host'; source: string; target: string; mode: string | null }
    | { kind: 'other'; text: string };
  export function readStorage(doc: Document.Parsed, service: string): Section<Mount[]>;
  export function addMount(doc: Document.Parsed, service: string, next: Exclude<Mount, { kind: 'other' }>): void;
  export function setMount(doc: Document.Parsed, service: string, index: number, next: Exclude<Mount, { kind: 'other' }>): { lastUseOf: string | null };
  export function removeMount(doc: Document.Parsed, service: string, index: number): { lastUseOf: string | null };
  export function removeTopVolume(doc: Document.Parsed, key: string): void;
  export function mayNeedApproval(source: string): boolean;
  ```

**Rules:**
- **Short syntax** is `source:target[:mode]`. A source starting with `/`,
  `.`, `~` or containing `${` is `host`; otherwise it is `named`.
- **`other`:** a single-part entry (an anonymous volume) or a long-syntax
  map. It is shown read-only and never rewritten.
- **Writes** produce `source:target` plus `:mode` when mode is non-null.
- **A named mount whose volume is not declared** gets a top-level
  `volumes.<key>:` entry (`bareNull()`). The top-level `volumes:` map is
  created if needed.
- **`lastUseOf`** names a named volume when no Service in the file uses it
  any more after the change. The UI then asks whether to call
  `removeTopVolume`.
- **Removing the last row** deletes `volumes:` from the Service.
- **`mayNeedApproval`** is true for:
  - `/…` and `~…`;
  - anything with `${`;
  - a relative path whose posix-normalised form starts with `..`.

- [ ] **Step 1: Failing tests:**
  - `./data:/var/lib/data:ro` reads `host` with mode `ro` and writes back
    unchanged.
  - `addMount` named `cache` adds the Service row and a top-level `cache:`
    line, and changes no other line.
  - Removing the only use of `cache` returns `lastUseOf: 'cache'`.
  - A long-syntax row reads `other` and survives a `setMount` on another
    index byte-identical.
  - `mayNeedApproval`:

    | Input | Result |
    |---|---|
    | `./data` | `false` |
    | `../shared` | `true` |
    | `./a/../../b` | `true` |
    | `/srv/x` | `true` |
- [ ] **Step 2: Run** `pnpm --dir web test src/data/compose-simple/storage.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat: read and write a Service's storage`

---

### Task 8: More, key lines, and policy per Service

**Files:**
- Create: `web/src/data/compose-simple/more.ts`, `web/src/data/compose-simple/attention.ts`
- Test: `more.test.ts`, `attention.test.ts`

**Interfaces:**
- Consumes: `PolicyViolation`, `ComposePolicy` from `web/src/data/api.ts:126`.
- Produces:
  ```ts
  export const OWNED_KEYS: readonly string[]; // image build networks network_mode environment env_file volumes healthcheck mem_limit cpus stop_grace_period restart
  export function unownedKeys(doc: Document.Parsed, service: string): string[]; // in file order
  export function keyLine(text: string, path: string[]): number | null;      // 1-based line of the key at path
  export function violationsByService(policy: ComposePolicy | undefined): Map<string, string[]>;
  ```

**Rules:**
- `deploy` counts as owned only when its whole content is
  `resources.limits.{memory,cpus}`. Otherwise it is listed.
- Violations with an empty `service` are left out: the page's
  `ComposePolicyAlert` already shows them.

- [ ] **Step 1: Failing tests:**
  - A Service with `command`, `ports`, `image` and `labels` lists
    `['command', 'ports', 'labels']`.
  - `keyLine(WITH_COMMENTS, ['services', 'web', 'image'])` returns the
    fixture's line number.
  - `violationsByService({violations: [{service: 'web', message: 'a'}, {service: '', message: 'b'}], ...})`
    has one entry, `web → ['a']`.
- [ ] **Step 2: Run** `pnpm --dir web test src/data/compose-simple/more.test.ts src/data/compose-simple/attention.test.ts` — FAIL.
- [ ] **Step 3: Implement.** `keyLine` uses `LineCounter` and the key node's `range[0]`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat: list the keys only YAML mode shows and map policy notes to Services`

---

### Task 9: Add and delete a Service (pure)

**Files:**
- Create: `web/src/data/compose-simple/services.ts`
- Test: `services.test.ts`

**Interfaces:**
- Consumes: `Runs`/`writeRuns` (Task 3), `Reach`/`writeReach` (Task 4),
  `addMount` (Task 7), `slugify` (Task 2), `bareNull` (Task 1).
- Produces:
  ```ts
  export function serviceNames(doc: Document.Parsed): string[];
  export function validateServiceName(name: string, existing: string[]): string | null;
  export function volumeKeyFor(doc: Document.Parsed, service: string): string;
  export type NewService = { name: string; runs: Runs; reach: Reach; keepsData: { target: string } | null };
  export function addService(doc: Document.Parsed, input: NewService): void;
  export function deleteService(doc: Document.Parsed, name: string): { cleaned: string[] };
  ```

**Rules:**
- **Name messages** (`null` means valid):
  - empty → `Enter a name`;
  - does not match `^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$` →
    `Use lowercase letters, digits and dashes, starting and ending with a letter or digit`;
  - equal to an existing name, or slug-equal to one →
    `A Service named {other} already exists`.
- **`volumeKeyFor`** returns the Service name. If a top-level volume of that
  name exists, it returns `<service>-data`, then `<service>-data-2`, `-3`, …
- **`addService`:**
  - It creates `services:` as a map if it is absent or null.
  - It writes in this order: runs (`image` or `build`), then `networks` if
    reach is `others`, then `volumes` (`<key>:<target>`) if it keeps data,
    then `restart: unless-stopped`.
  - Reach `internet` writes no network. The caller opens Domains.
- **`deleteService`:**
  - It removes the Service.
  - It removes the name from every other Service's `depends_on`, in the
    list or map form. It deletes a `depends_on` that is left empty.
  - It returns the names it cleaned.

- [ ] **Step 1: Failing tests:**
  - Adding `cache`, image `redis:7`, reach `others`, keeps data at `/data`,
    to `''` gives exactly:

    ```
    services:
      cache:
        image: redis:7
        networks:
          - relist-network
        volumes:
          - cache:/data
        restart: unless-stopped
    volumes:
      cache:
    ```
  - Adding to `WITH_COMMENTS` keeps every comment line.
  - `volumeKeyFor` when `cache` is taken gives `cache-data`, then
    `cache-data-2`.
  - `validateServiceName`:

    | Input | Result |
    |---|---|
    | `''` | `Enter a name` |
    | `Web` | the pattern message |
    | `web`, when `web` exists | `A Service named web already exists` |
    | `my-api`, when `my_api` exists | `A Service named my_api already exists` |
  - Deleting `db` from a file where `web.depends_on: [db, cache]` and
    `worker.depends_on: {db: {condition: service_healthy}}` returns
    `['web', 'worker']`. It leaves `web.depends_on: [cache]` and removes
    `worker.depends_on`.
- [ ] **Step 2: Run** `pnpm --dir web test src/data/compose-simple/services.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --dir web test src/data/compose-simple && pnpm --dir web typecheck` — PASS.
- [ ] **Step 5: Commit** — `feat: add and delete Services in the Compose document`

---

### Task 10: Mode memory, the edit hook and the tidy notice

**Files:**
- Create: `web/src/components/simple/editor-mode.ts`,
  `web/src/components/simple/useSimpleDraft.ts`,
  `web/src/components/simple/TidyModal.tsx`
- Test: `editor-mode.test.ts`, `useSimpleDraft.test.tsx`, `TidyModal.test.tsx`

**Interfaces:**
- Consumes: `applyEdit`, `tidyPreview` (Task 1), `DiffViewer`
  (`web/src/components/DiffViewer.tsx`, props `original`, `modified`,
  `height`).
- Produces:
  ```ts
  export const EDITOR_MODE_KEY = 'relist.composeEditorMode';
  export type EditorMode = 'simple' | 'yaml';
  export function readEditorMode(): EditorMode;       // stored value, else 'simple'; refused storage → 'simple'
  export function writeEditorMode(mode: EditorMode): void; // no-op where storage is refused
  export type Edit = (doc: Document.Parsed) => void;
  export function useSimpleDraft(draft: string, setDraft: (next: string) => void): {
    apply(edit: Edit): void;
    tidy: { before: string; after: string; lines: number } | null;
    confirmTidy(): void;
    cancelTidy(): void;
  };
  export function TidyModal(props: { open: boolean; before: string; after: string; lines: number; onConfirm(): void; onCancel(): void }): JSX.Element;
  ```

**Rules:**
- `apply` reads the latest text from a ref that is updated on every render
  and on every `apply`, never from the render's `draft`.
- When `tidyPreview(latest)` is non-null, `apply` stores the edit and sets
  `tidy`, with `after` being the tidied text with the edit applied.
  - `confirmTidy` calls `setDraft(after)`.
  - `cancelTidy` drops the edit and leaves `draft` alone.
- Follow `boot-look.ts` for the try/catch storage pattern.

- [ ] **Step 1: Failing tests:**
  - `readEditorMode()` is `'simple'` when nothing is stored, and `'yaml'`
    after `writeEditorMode('yaml')`.
  - Two `apply` calls in one `act()` both land. The final `setDraft` text
    contains both edits.
  - On `UNTIDY`, `apply` does not call `setDraft`, and `tidy.lines` is the
    count from Task 1.
  - `confirmTidy` calls `setDraft` once.
  - `cancelTidy` never calls it.
  - `TidyModal` shows the exact title copy with `{n}`, and its two buttons.
- [ ] **Step 2: Run** `pnpm --dir web test src/components/simple` — FAIL.
- [ ] **Step 3: Implement.** In the modal test, mock `DiffViewer` the way `ComposePage.test.tsx:18` mocks `YamlEditor`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat: route Simple edits through one hook with the tidy notice`

---

### Task 11: The Simple editor shell, wired into the Compose page

**Files:**
- Create: `web/src/components/simple/SimpleEditor.tsx`,
  `web/src/components/simple/ServiceList.tsx`,
  `web/src/components/simple/ServiceCard.tsx`,
  `web/src/components/simple/sections/MoreSection.tsx`
- Modify: `web/src/pages/ComposePage.tsx` (Editor tab card, around lines
  878-966)
- Test: `web/src/components/simple/SimpleEditor.test.tsx`,
  `web/src/pages/ComposePage.test.tsx`

**Interfaces:**
- Consumes:
  - `openCompose` (Task 1), `serviceNames` (Task 9), `unownedKeys` and
    `keyLine` (Task 8);
  - `useSimpleDraft` and `TidyModal` (Task 10);
  - `readEditorMode` and `writeEditorMode` (Task 10).
- Produces:
  ```ts
  export type OpenYamlAt = { service: string; key?: string };
  export type SimpleEditorProps = {
    draft: string;
    setDraft(next: string): void;
    compose: Compose; environment: Environment; project: Project;
    services: ComposeService[];                 // servicesByCompose[compose.id]
    zeroDowntime?: ZeroDowntimeService[];
    policy?: ComposePolicy;
    source: ComposeSource | null;
    onConnectSource(): void;                    // ComposePage: setSourceModal({ mode: 'git' })
    onOpenYaml(at?: OpenYamlAt): void;
    onOpenDomains(service: string): void;       // navigate to the domains tab
    onOpenVariables(): void;                    // navigate to the variables tab
  };
  /** Every section component takes these. */
  export type SectionProps = {
    doc: Document.Parsed;
    service: string;
    apply(edit: Edit): void;
    onOpenYaml(at: OpenYamlAt): void;
    /** A field holding input that is not applied (bad folder, empty port). */
    onInvalid(field: string, invalid: boolean): void;
  };
  ```

**Behavior:**
- **Parsing.** `SimpleEditor` memoises `openCompose(draft)`. On `ok: false`
  it renders an `Alert type="warning"` with the refusal copy and a
  `Back to YAML` button that calls `onOpenYaml()`.
- **Layout.** A `Flex`: `ServiceList` on the left (fixed width 240), then
  `ServiceCard` for the selected Service.
  - The selection defaults to the first Service and is kept while that name
    exists.
- **`ServiceList`:**
  - A `Menu mode="inline"` with one group titled `Services · {n}`.
  - Each item's label has two lines: the name, then a `Badge status` plus
    `state · health`. With no facts it reads `Not deployed`. Badge status:
    - `running` → `success`;
    - `restarting`, or health `starting` → `processing`;
    - `exited` → `error`;
    - otherwise `default`.
  - Set `itemHeight: 56` through `ConfigProvider theme.components.Menu`, and
    reset `lineHeight` on the label wrapper.
  - Below the menu is `Button type="dashed" block` `+ Add a service`, wired
    in Task 14.
- **`ServiceCard`:** a `Card` titled with the Service name, followed by a
  `Tag` with its state and, when `zeroDowntime` has it enabled, a
  `Tag color="blue"` reading `Zero-downtime`. In this task it renders
  `MoreSection` only; sections are added in Tasks 12 and 13.
- **Domains.** `SimpleEditor` loads them itself with
  `usePanel().loadDomains(compose.id)`, using a state shaped like
  `ComposeDomainsTab`'s. It re-reads them when `compose.domainsChangedAt`
  changes, and derives the set of Services with an `enabled` Domain.
- **`MoreSection`:**
  - A `Collapse` with the header `{n} settings only YAML mode shows`.
  - Each key is listed with an `Open in YAML` link that calls
    `onOpenYaml({service, key})`.
- **`ComposePage`:**
  - **Mode state.** `const [editorMode, setEditorMode] = useState(() => canEditFile ? readEditorMode() : 'yaml')`.
    Changes call `writeEditorMode`.
  - **The switch.** When `canEditFile`, a `Segmented` (`Simple`/`YAML`,
    `size="small"`) goes first inside the header's right-hand `Space`.
  - **The body.** In `'simple'` mode, render `<SimpleEditor …/>` in place of
    the `YamlEditor` div and `ComposeEditorGuide`.
  - **Open in YAML.** `onOpenYaml(at)` sets the mode to `'yaml'` and stores
    the target.
    - `YamlEditor`'s `onMount` keeps the editor in a ref.
    - An effect computes `keyLine(draft, ['services', at.service, at.key])`
      (or the Service's own line), then calls `revealLineInCenter` and
      `setPosition`.
    - It clears the target afterwards.

- [ ] **Step 1: Failing tests** (`SimpleEditor.test.tsx`, store mocked as in
  existing component tests):
  - Two Services render `Services · 2` and both names.
  - Clicking the second item shows its Card title.
  - `draft = 'services:\n  - web\n'` renders the refusal with `(line 1)`.
  - `Back to YAML` calls `onOpenYaml`.
  - A Service with `command:` shows `1 settings only YAML mode shows`.

  In `ComposePage.test.tsx`:
  - An admin sees the `Simple` radio of the Segmented and lands in Simple.
  - Choosing `YAML` writes `'yaml'` to `relist.composeEditorMode`.
  - A non-admin sees no `Simple` control.
- [ ] **Step 2: Run** `pnpm --dir web test src/components/simple src/pages/ComposePage.test.tsx` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `pnpm --dir web test && pnpm --dir web typecheck` — PASS, and every existing ComposePage test still passes.
- [ ] **Step 5: Commit** — `feat: add the Simple mode switch and service list to the Editor tab`

---

### Task 12: Sections: Runs, Who can reach it, Environment, Storage

**Files:**
- Create: `web/src/components/simple/sections/RunsSection.tsx`,
  `ReachSection.tsx`, `EnvironmentSection.tsx`, `StorageSection.tsx`
- Modify: `web/src/components/simple/ServiceCard.tsx` (render them, in spec
  order, above More)
- Test: `web/src/components/simple/sections/sections-a.test.tsx`

**Interfaces:**
- Consumes:
  - `SectionProps` (Task 11);
  - `readRuns`/`writeRuns` and the folder helpers (Task 3);
  - `readReach`/`writeReach` (Task 4) and `readableAlias` (Task 2);
  - `readStorage`, `addMount`, `setMount`, `removeMount`, `removeTopVolume`
    and `mayNeedApproval` (Task 7);
  - `usePanel().loadEffectiveVariables(composeId, service)`
    (`store.tsx:931`).
- Extra props:
  - `RunsSection`: `source: ComposeSource | null`, `onConnectSource()`.
  - `ReachSection`: `enabledDomains: Domain[]` (this Service's enabled
    Domains), `names: {compose, environment, project}`, `onOpenDomains()`.
  - `EnvironmentSection`: `composeId: number`, `onOpenVariables()` (navigate
    to the `variables` tab).

**Behavior:**
- **A readOnly section** shows its `reason` with an `Edit in YAML` link
  (`onOpenYaml({service, key})`) and no inputs.
- **Runs:**
  - A `Radio.Group optionType="button"` offers Image or Build from Source.
  - Folder in repo is a `Space.Compact` with a `Space.Addon` reading
    `{owner/repo} /`, taken from `source.repoUrl` with the host and `.git`
    stripped, plus an `Input`. `Form.Item extra` reads
    `Written as {folderToContext(folder)}`.
  - Bad input shows the `parseFolderInput` error, is not applied, and calls
    `onInvalid('folder', true)`.
  - With `source === null`, Build from Source shows the No Source copy and
    button.
  - `!folderCheckedOut(folder, source.sparsePaths)` shows the sparse warning.
- **Reach:**
  - Three `Radio` cards.
  - When the value is `internet`, the other two are disabled with
    `Joins relist-network through its Domain`. Each Domain shows as
    `host → port`, with a `Manage in Domains` link.
  - Choosing The internet with no Domain calls `onOpenDomains()` and writes
    nothing.
  - Under Other Composes, the readable alias shows with
    `Typography.Text copyable`. On `ok: false` it shows
    `No readable alias: {problem}`.
- **Environment:**
  - A `Table size="small"` with key, value and source columns.
    - A secret value is masked `••••••`.
    - Source `'yaml'` shows `In YAML`.
    - Other sources show the set name, `Environment` or `Compose`.
  - It loads on mount and when the Service changes.
- **Storage:**
  - Each row is a `Select` (Named volume / Host folder), a source input and
    a target input.
    - Rows of kind `other` show their text read-only.
    - A host source with `mayNeedApproval` shows the host folder hint.
  - `+ Add storage` adds a row.
  - When a change returns `lastUseOf`, ask with `Modal.confirm`
    (`Also remove the volume {key} from the file?`) and on OK call
    `removeTopVolume`.
  - With no rows, show the No storage copy.

- [ ] **Step 1: Failing tests:**
  - Typing `../x` into Folder in repo shows `A folder can't use ..` and
    `setDraft` is not called.
  - Typing `services/api` leads to a `setDraft` text containing
    `build: ./src/services/api`.
  - Picking Other Composes leads to a `setDraft` text containing
    `- relist-network`, and the alias text
    `web.shop.production.my-saas.internal` is visible.
  - A Service with an enabled Domain shows the other two cards disabled.
  - On a Compose named `!!!`, Other Composes shows
    `No readable alias:` and the form still works.
  - The Environment table shows `In YAML` for a `yaml`-sourced row.
  - A host row `/srv/data:/data` shows the host folder hint.
- [ ] **Step 2: Run** `pnpm --dir web test src/components/simple/sections` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS, then `pnpm --dir web typecheck`.
- [ ] **Step 5: Commit** — `feat: edit how a Service runs, who reaches it and its storage`

---

### Task 13: Sections: Health check, Resources, Restart

**Files:**
- Create: `web/src/components/simple/sections/HealthSection.tsx`,
  `ResourcesSection.tsx`, `RestartSection.tsx`
- Modify: `web/src/components/simple/ServiceCard.tsx`
- Test: `web/src/components/simple/sections/sections-b.test.tsx`

**Interfaces:**
- Consumes: `readHealth`/`writeHealth`/`webCheckCommand` (Task 5);
  `readResources`, `writeMemory`, `writeCpus` and `writeStopGrace` (Task 6);
  `readRestart`/`writeRestart` (Task 6).
- Extra props:
  - `HealthSection`: `zeroDowntimeOn: boolean`, `health: string | null`
    (from `ComposeService.health`).

**Behavior:**
- **Health check:**
  - A `Segmented` offers Off, Web address and Command.
  - Web address:
    - A `Space.Compact` holds the `Space.Addon` `http://localhost:`, an
      `InputNumber` port (1-65535) and an `Input` path (it must start with
      `/`).
    - The timing line is inline `InputNumber`s: `Every [ ] s · unhealthy
      after [ ] failures · allow [ ] s to start`.
    - The hint copy follows.
  - Command is an `Input`, with the same timing line.
  - When `zeroDowntimeOn`, show the Required tag and disable Off.
  - When `health` is set, show `Last check: {health}`.
  - Invalid port or path calls `onInvalid`.
- **Resources:**
  - Three `Space.Compact` fields in a row:
    - memory: `InputNumber` plus a `Select` for MB/GB;
    - cpus: `InputNumber step=0.25` plus a `Space.Addon` reading `cores`;
    - time to stop: `InputNumber` plus a `Space.Addon` reading `seconds`.
  - Clearing a field writes `null`.
  - A readOnly field shows its `raw` with an `Edit in YAML` link.
- **Restart:**
  - A `Select` offers No / Always / On failure / Unless stopped.
  - An absent key shows the placeholder `No`.

- [ ] **Step 1: Failing tests:**
  - With `zeroDowntimeOn`, the Off option is disabled and the Required tag
    is visible.
  - Entering port 3000 and path `/health` produces the exact `test:` line
    from Task 5.
  - Memory 512 with MB produces `mem_limit: 512m`.
  - Clearing CPU removes `cpus:`.
  - Choosing Unless stopped produces `restart: unless-stopped`.
- [ ] **Step 2: Run** `pnpm --dir web test src/components/simple/sections/sections-b.test.tsx` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS, then `pnpm --dir web typecheck`.
- [ ] **Step 5: Commit** — `feat: edit a Service's health check, limits and restart`

---

### Task 14: Add a service and Delete

**Files:**
- Create: `web/src/components/simple/AddServiceModal.tsx`
- Modify: `ServiceList.tsx` (button), `ServiceCard.tsx` (the "⋯" menu),
  `SimpleEditor.tsx`
- Test: `web/src/components/simple/AddServiceModal.test.tsx`, plus cases in
  `SimpleEditor.test.tsx`

**Interfaces:**
- Consumes: `addService`, `deleteService`, `validateServiceName` and
  `volumeKeyFor` (Task 9); `parseFolderInput` (Task 3).
- Produces:
  `AddServiceModal(props: { open: boolean; existing: string[]; source: ComposeSource | null; onCancel(): void; onAdd(input: NewService): void })`.

**Behavior:**
- **The modal** follows artboard 5. It uses `Form layout="vertical"` with:
  - Name;
  - What does it run (as Runs);
  - Who can reach it (the three options);
  - Does it keep data (No / Yes, in a named volume). Yes shows
    `Folder inside the container` (required, must start with `/`).
- **The OK button** reads `Add {name}`.
- **The modal footer note** reads
  `Adds {name}{ and its volume} to docker-compose.yml`.
- **`onAdd`** calls `apply(doc => addService(doc, input))` and selects the
  new Service. Reach `internet` then calls `onOpenDomains(name)`.
- **Delete** is in the Card's `extra` `Dropdown` (`EllipsisOutlined`).
  - It confirms with `Modal.confirm`
    (`Delete {name} from docker-compose.yml?`), then applies
    `deleteService`.
  - When `cleaned` is non-empty it shows
    `message.info('Also removed {name} from depends_on in {list}')`.

- [ ] **Step 1: Failing tests:**
  - The name `Web` shows the pattern message and OK is disabled.
  - Adding `cache` (redis:7, Other Composes, keeps data at `/data`) calls
    `setDraft` with the Task 9 expected text, and `cache` becomes selected.
  - Deleting `db` shows the depends_on message.
- [ ] **Step 2: Run** `pnpm --dir web test src/components/simple` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS, then `pnpm --dir web typecheck`.
- [ ] **Step 5: Commit** — `feat: add and delete Services from Simple mode`

---

### Task 15: Approvals and attention

**Files:**
- Modify: `SimpleEditor.tsx`, `ServiceList.tsx`, `ServiceCard.tsx`
- Test: cases in `SimpleEditor.test.tsx`

**Interfaces:**
- Consumes: `violationsByService` (Task 8); `onInvalid` reports (Tasks 12
  and 13).

**Behavior:**
- `SimpleEditor` keeps `invalid: Map<service, Set<field>>` from `onInvalid`.
- The count per Service is its violations plus its invalid fields.
- **A count above 0** shows `Tag color="warning"` `{n} to check` on the menu
  item.
- **`ServiceCard`** shows each violation verbatim in one
  `Alert type="warning"` at the top of the Card, one message per line. There
  are no field links and no parsing.
- Invalid entries for a Service are cleared when that Service is deleted.

- [ ] **Step 1: Failing tests:**
  - A policy `{violations: [{service: 'web', message: 'bind /srv is outside the allowed roots'}]}`
    shows `1 to check` on `web` and the verbatim message in its Card.
  - A bad folder on `api` adds `1 to check` to `api`.
- [ ] **Step 2: Run** `pnpm --dir web test src/components/simple/SimpleEditor.test.tsx` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --dir web test && pnpm --dir web typecheck` — PASS.
- [ ] **Step 5: Commit** — `feat: show each Service's policy notes and field errors in Simple mode`

---

### Task 16: e2e: Simple mode end to end

**Files:**
- Create: `e2e/tests/simple-editor.spec.ts`

**Interfaces:**
- Consumes:
  - `Panel`, `runId` and `sandbox` from `e2e/lib/sandbox.ts`;
  - `Panel.deploy(composePath)`;
  - the setup pattern of `e2e/tests/editor.spec.ts`.

**Steps of the spec:**
1. **Setup.** Create a project `e2e-{id}`, its environment, and a Compose
   `shop` with
   `services:\n  web:\n    image: traefik/whoami\n  cache:\n    image: redis:7\n`.
2. Sign in, open the Editor tab, and confirm Simple is selected by default.
3. On `web`:
   - set Health check → Web address, port 80, path `/`;
   - set Memory limit to 128 MB.
4. On `cache`, set Who can reach it → Other Composes.
5. Add a service `store`, image `redis:7`, keeps data at `/data`.
6. Click Save. Through `panel.json('GET', composePath)`, assert that
   `yamlContent`:
   - contains the exact web-address `test:` line;
   - contains `mem_limit: 128m`;
   - contains `- relist-network` under `cache`;
   - contains a top-level `store:` volume.
7. Assert `GET {composePath}/policy` has no violations.
8. `await panel.deploy(composePath)` succeeds.
9. Open Preview and assert it shows `relist-network` and
   `cache.shop.{env}.e2e-{id}.internal`.
10. Switch to YAML, and assert Monaco contains `mem_limit: 128m`.

- [ ] **Step 1: Write the spec.**
- [ ] **Step 2: Run** `task e2e:serve`, then `source .data/e2e/env` and `task e2e -- simple-editor`. Never guess ports or credentials. Expected: 1 passed.
- [ ] **Step 3: Commit** — `test: cover Simple mode end to end`

---

### Task 17: YAML mode shows what the form owns

**Files:**
- Create: `web/src/data/compose-simple/owned-lines.ts`, `owned-lines.test.ts`
- Modify: `web/src/components/YamlEditor.tsx` (a new optional prop),
  `web/src/pages/ComposePage.tsx` (pass it in YAML mode, for admins)

**Interfaces:**
- Consumes: every `read*` from Tasks 3-7, and `keyLine` (Task 8).
- Produces:
  ```ts
  export type OwnedLines = { startLine: number; endLine: number; label: string; warn: boolean };
  export function ownedLines(text: string): OwnedLines[];
  // YamlEditor
  decorations?: OwnedLines[];
  ```

**Behavior:**
- One entry per editable section per Service, covering its key's line range.
- Labels are `{Section}: {summary}`:
  - `Health check: Web address`;
  - `Folder in repo: services/api`;
  - `Who can reach it: Other Composes`;
  - `Memory limit: 512 MB`;
  - `Restart: Unless stopped`.
- `warn` is true for a storage row where `mayNeedApproval` holds.
- **`YamlEditor`** applies the decorations with
  `editor.createDecorationsCollection`:
  - a whole-line class: background `token.colorFillQuaternary`, or
    `colorWarningBg` when `warn`;
  - an `after` inline label in `colorTextDescription`.
- It updates on every text change, debounced 200 ms.

- [ ] **Step 1: Failing test** — on a file with a web-address health check and a host bind `/srv/x:/x`, `ownedLines` returns the health range labelled `Health check: Web address` and a `warn: true` row for the bind.
- [ ] **Step 2: Run** `pnpm --dir web test src/data/compose-simple/owned-lines.test.ts` — FAIL.
- [ ] **Step 3: Implement** `ownedLines` and the `YamlEditor` prop.
- [ ] **Step 4: Run** `pnpm --dir web test && pnpm --dir web typecheck` — PASS. Then check it by hand through `task e2e:serve`, following `docs/agents/live-checks.md`.
- [ ] **Step 5: Commit** — `feat: mark the lines Simple mode owns in YAML mode`
