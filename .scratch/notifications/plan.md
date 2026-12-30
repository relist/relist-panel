# Alerts and Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tell the Admins on Telegram, Discord or a webhook, and in the panel, when something on the
host breaks and when it is over.

**Architecture:** `internal/alerts` owns the four tables, the API and a sender goroutine that works an
outbox. `internal/alerts/send` holds the three channel clients and knows no database.
`internal/watch` is a goroutine that reads Docker, the disk and the Certificates every 30 seconds and
opens or closes lasting Alerts. Packages that already know of a failure get a func in their `Deps`;
`internal/httpapi/alerts.go` joins them all, so no producer imports `alerts`.

**Tech Stack:** Go standard library only (no new module), SQLite (modernc) with goose migrations,
Docker Engine API over the socket, React + antd 6.5.1 + SWR, vitest, Playwright.

**Spec:** `.scratch/notifications/spec.md`. Read it before starting any task. The mock-up of the two
Channels cards is the `Table` board of https://claude.ai/artifact/HjeW3Yjq8oDPbCHgn71U1H.

## Global Constraints

- **One database connection.** `panel.db` runs with `SetMaxOpenConns(1)`. While a transaction or a
  `Rows` is open, any query outside it deadlocks. Read through the `tx`, close `Rows` before the next
  query, and never check a lock, call a hook or make an HTTP request with a transaction open.
- Kinds, in this order everywhere: `deployment_failed`, `backup_failed`, `critical_vulnerability`,
  `panel_update` (one-off), `service_down`, `database_down`, `disk_high`, `certificate_expiring`
  (lasting).
- An error's own text goes only into `detail`. `send.Notification` has no field for it.
- Secrets (bot token, whole webhook URL, signing secret) never reach a response, log, stored error or
  audit detail.
- Names are cut at 100 characters (runes, never bytes) and their line breaks become spaces.
- Times in the tables are unix seconds. The API sends RFC 3339 in UTC, or `null`.
- Timings: pass every 30 s; hold 2 min both ways; crash loop as in the spec; request timeout
  10 s; at least 3 s between two messages of one channel; retries after 30 s, 2 min, 10 min, 30 min,
  1 h; `Retry-After` honoured up to 1 h; errors cut at 300 characters; history kept 30 days.
- Producers and the watcher run their hooks inside `safely.Do`; a failed record is logged as
  `alerts: …` and changes nothing else.
- Use the terms of `CONTEXT.md`: Alert, Notification channel, Notification, Compose, Service.
- Before any `web/` change, read `https://ant.design/llms.txt` and the pages of the components used
  (`table`, `checkbox`, `modal`, `form`, `popover`, `badge`, `tabs`), for antd 6.5.1, and follow
  `docs/GUIDELINES.md`.
- Go is in `~/.local/go/bin`, which is not on `PATH` in every shell. Go checks: `go test ./...`,
  `go vet ./...`, `gofmt -l .` (prints nothing). Web checks:
  `pnpm --dir web typecheck`, `pnpm --dir web test`, `pnpm --dir web build`. Run
  `pnpm --dir web install` once before the first web task.
- Commits: Conventional Commits, no scope, ending with
  `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. This checkout has no git identity: the
  user chose the repo's usual author, set by environment for each commit, never in git config.
- Run the panel only with `task e2e:serve`, reach Docker only through `source .data/e2e/env`, and ask
  before `task e2e:down`.

## Review Focus

1. **The disk fills up and Docker stops answering.** The disk Alert must still open; only Services and
   Databases look away (Task 8, `TestDiskAlertOpensWhileDockerIsUnreadable`).
2. **Names in Thai or with emoji.** A cut must not split a character, and Telegram counts UTF-16
   units, not runes or bytes (Task 3, `TestFitCountsUTF16Units`; Task 2, `TestNamesAreCutByRune`).
3. **A Discord URL for a thread, `…?thread_id=123`, or a secret pasted with a line break.** The
   thread is kept beside `wait=true`, and the secret is trimmed (Task 3, `TestDiscordKeepsThreadID`;
   Task 5, `TestPastedSecretIsTrimmed`).
4. **Several quick ticks on one channel whose answers arrive out of order.** Every tick stays as
   clicked (Task 10, `keeps every tick when answers arrive out of order`).
5. **A webhook that accepts the connection and never answers.** The other channels still get their
   messages, and the panel still shuts down (Task 4, `TestAHungChannelHoldsOnlyItself`).

## Decisions the spec left open

- `notifications` gains `stage`, so a late message still says the stage it was written for, and
  `finished_at` (sent or given up) takes the place of `sent_at`.
- No `CHECK` on a channel's `type`: SQLite cannot change one without rebuilding the table, and more
  types are planned.
- `signed: false` in the channel form removes a signing secret; `true` with a blank one keeps it.
- "Since" appears only for `service_down`, `database_down` and `disk_high`. One-off kinds say "At".
  An `ended` message has neither a time nor a link, as in the spec's example.
- A reading that is neither down nor fine leaves a hold as it is: it neither counts nor resets it.

---

### Task 1: Tables, kinds and the channel store

**Files:**
- Create: `internal/migrations/00061_notifications.sql`, `internal/alerts/kinds.go`,
  `internal/alerts/store.go`, `internal/alerts/channels.go`
- Test: `internal/alerts/channels_test.go`, `internal/alerts/migration_test.go`

**Interfaces:**
- Produces:
  - `type Kind string`, one constant per kind (`KindDeploymentFailed` … `KindCertificateExpiring`),
    `func AllKinds() []Kind`, `func (k Kind) Valid() bool`, `func (k Kind) Lasting() bool`
  - `func NewStore(db *sql.DB) *Store`, `func (s *Store) InTx(ctx, fn func(*sql.Tx) error) error`
  - `const TypeTelegram, TypeDiscord, TypeWebhook = "telegram", "discord", "webhook"`
  - `type Channel struct { ID int64; Name, Type, ChatID, TopicID, Host, Secret, SigningSecret string; Kinds []Kind; LastTestAt *time.Time; LastTestOK bool; LastTestError string; LastDelivery *Delivery }`
  - `type Delivery struct { At time.Time; OK bool; Error string }`: the newest finished Notification
  - `Channels(ctx) ([]Channel, error)` by name; `Channel(ctx, id) (Channel, error)`
  - `CreateChannel(ctx, c Channel, now time.Time) (Channel, error)`: always all eight kinds
  - `UpdateChannel(ctx, c Channel, now time.Time) error`: name, config, secrets; never kinds
  - `DeleteChannel(ctx, id) error`, `SetTest(ctx, id int64, ok bool, msg string, now time.Time) error`
  - `SetKind(ctx, id int64, k Kind, on bool, now time.Time) error`
  - `var ErrNotFound, ErrDuplicateName, ErrLastKind`

- [ ] **Step 1: Check the numbers are free**

`git fetch origin main && git ls-tree --name-only origin/main internal/migrations/ docs/adr/ | tail`.
If `00061` or `0056` is taken, use the next free number here and in Task 12.

- [ ] **Step 2: Write the failing tests**

```go
func TestNewChannelGetsEveryKind(t *testing.T)      // Kinds == AllKinds(), also when c.Kinds was given
func TestSetKindOffAndOn(t *testing.T)              // off removes only that kind; on puts it back; both idempotent
func TestSetKindRefusesTheLastOne(t *testing.T)     // errors.Is(err, ErrLastKind); the kind is still there
func TestTwoTicksAtOnceBothHold(t *testing.T)       // 2 goroutines turn off two kinds: 6 are left
func TestUpdateLeavesKindsAlone(t *testing.T)       // SetKind off, UpdateChannel, still 7
func TestDuplicateNameAndUnknownID(t *testing.T)    // ErrDuplicateName; ErrNotFound from Channel, SetKind, DeleteChannel
```

In `migration_test.go`, migrate to `00060`, insert one CVE with a `CRITICAL` finding and one with a
`HIGH`, migrate up, and assert `notified_at` is set for the first and `NULL` for the second.

- [ ] **Step 3: Run them:** `go test ./internal/alerts/` → FAIL (package does not compile).

- [ ] **Step 4: Write the migration**

```sql
CREATE TABLE notification_channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, type TEXT NOT NULL,
    config TEXT NOT NULL DEFAULT '{}', secret TEXT NOT NULL, signing_secret TEXT NOT NULL DEFAULT '',
    kinds TEXT NOT NULL, last_test_at INTEGER, last_test_ok INTEGER NOT NULL DEFAULT 0,
    last_test_error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, subject TEXT NOT NULL,
    lasting INTEGER NOT NULL, stage TEXT NOT NULL DEFAULT '', title TEXT NOT NULL,
    place TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '',
    path TEXT NOT NULL DEFAULT '', since INTEGER NOT NULL, opened_at INTEGER NOT NULL,
    closed_at INTEGER, close_reason TEXT NOT NULL DEFAULT ''
        CHECK (close_reason IN ('', 'ended', 'stopped', 'deleted', 'migrated')));
CREATE UNIQUE INDEX alerts_open ON alerts(kind, subject) WHERE lasting = 1 AND closed_at IS NULL;
CREATE TABLE notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    channel_id INTEGER NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
    change TEXT NOT NULL CHECK (change IN ('opened', 'stage', 'ended')),
    stage TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL,
    error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, finished_at INTEGER);
CREATE INDEX notifications_waiting ON notifications(channel_id, id) WHERE status = 'pending';
CREATE INDEX notifications_alert ON notifications(alert_id);
CREATE TABLE notification_state (
    id INTEGER PRIMARY KEY CHECK (id = 1), panel_version_reported TEXT NOT NULL DEFAULT '');
INSERT INTO notification_state (id) VALUES (1);
ALTER TABLE vulnerability_first_seen ADD COLUMN notified_at INTEGER;
UPDATE vulnerability_first_seen SET notified_at = CAST(strftime('%s', 'now') AS INTEGER)
    WHERE vuln_id IN (SELECT vuln_id FROM image_findings WHERE severity = 'CRITICAL');
```

`Down` drops the four tables and the column.

- [ ] **Step 5: Implement the store.** `config` holds `{"chatId","topicId"}` or `{"host"}`. `SetKind`
  is one statement on the stored list; when it changes no row, a read tells "already so", `ErrLastKind`
  and `ErrNotFound` apart:

```sql
-- off
UPDATE notification_channels SET kinds = (SELECT json_group_array(value) FROM json_each(kinds) WHERE value <> :k), updated_at = :now
 WHERE id = :id AND EXISTS (SELECT 1 FROM json_each(kinds) WHERE value <> :k);
-- on
UPDATE notification_channels SET kinds = json_insert(kinds, '$[#]', :k), updated_at = :now
 WHERE id = :id AND NOT EXISTS (SELECT 1 FROM json_each(kinds) WHERE value = :k);
```

  `Kinds` is always returned in `AllKinds` order.

- [ ] **Step 6: Run** `go test ./internal/alerts/ ./internal/migrations/ ./internal/database/` → PASS.
- [ ] **Step 7: Commit** `feat: store notification channels and alerts`.

---

### Task 2: Recording Alerts into the outbox

**Files:**
- Create: `internal/alerts/record.go`, `internal/alerts/events.go`, `internal/alerts/service.go`
- Modify: `internal/migration/finalize.go` (`ClearCopiedState`)
- Test: `internal/alerts/record_test.go`, `internal/alerts/events_test.go`,
  `internal/migration/finalize_test.go`

**Interfaces:**
- Consumes: Task 1.
- Produces, on `*Store`:
  - `type Event struct { Kind Kind; Subject, Stage, Title, Place, Text, Detail, Path string; Since time.Time }`
  - `type Alert struct { ID int64; Event; Lasting bool; OpenedAt time.Time; ClosedAt *time.Time; CloseReason string }`
  - `Raise(ctx, tx *sql.Tx, e Event, now time.Time) (int64, error)`; `ErrAlreadyOpen` for a lasting twin
  - `Worsen(ctx, id int64, e Event, now time.Time) error`: writes `stage`, `title`, `text`; sends
  - `Correct(ctx, id int64, stage, text string) error`: silent
  - `End(ctx, id int64, title, text string, now time.Time) error`: closes as `ended`; sends
  - `Drop(ctx, id int64, reason string, now time.Time) error`: closes silently
  - `OpenAlerts(ctx) ([]Alert, error)`, `Prune(ctx, now time.Time) error`
  - `ClearCopied(ctx, now time.Time) error`: deletes `pending` rows, closes open Alerts as `migrated`
  - `type ComposeRef struct { ProjectID, EnvironmentID, ComposeID int64; Project, Environment, Compose string }`
    with `Place() string` (`my-saas / production / shop`) and `Path(tab string) string`
  - `ComposeRef(ctx, composeID int64) (ComposeRef, error)`
- Produces, on `*Service`:
  - `type Deps struct { Store *Store; PanelURL string; MigrationLocked func(context.Context) (bool, error); UpdateLocked func() bool; Now func() time.Time }`, `func New(d Deps) *Service`
  - `Held(ctx) bool`: a Migration lock is on, or cannot be read
  - `Report(ctx, e Event)`: for one-off producers; nothing while `Held`; logs its own errors
  - `Raise(ctx, e Event) error`, `Worsen`, `Correct`, `End`, `Drop`, `OpenAlerts`: the store's, plus a
    wake of the sender, without `now`
  - `PanelVersion(ctx, version string)`: in one transaction, compares `panel_version_reported`, raises
    and stores it; nothing while `Held`
  - `CriticalCVEs(ctx, tx *sql.Tx, cves, images []string) error`: raises inside the caller's transaction
- Produces, in `events.go`: `Name(s string) string` (the 100-character cut), `PanelURL(domain, httpsPort string) string`,
  and one builder per kind:
  - `DeploymentFailed(ref ComposeRef, number int, step, reason string, at time.Time) Event`
  - `BackupFailed(databaseID int64, name, text, detail string, at time.Time) Event`
  - `Critical(cves, images []string, at time.Time) Event`, `PanelVersion(version string, at time.Time) Event`
  - `ServiceDown(ref ComposeRef, service, text string, since time.Time) Event`
  - `DatabaseDown(id int64, name, text string, since time.Time) Event`
  - `DiskHigh(usedPercent, freeBytes float64, since time.Time) Event`
  - `CertificateExpiring(id int64, name, stage string, notAfter, now time.Time) Event`
  - `Over(a Alert, now time.Time) (title, text string)` for the three kinds with a "Since"
  - `Renewed(a Alert, notAfter time.Time) (title, text string)`

- [ ] **Step 1: Write the failing tests**

```go
func TestRaiseQueuesOneRowPerChannelWithTheKind(t *testing.T)   // 3 channels, one without the kind: 2 rows; no channel: Alert, 0 rows
func TestRaiseRefusesASecondOpenAlert(t *testing.T)             // ErrAlreadyOpen; after End the same subject opens again
func TestEndGoesToThoseWhoWereTold(t *testing.T)                // sent and pending rows: yes, also after the tick was removed; failed row, new channel, new tick: no
func TestDropAndCorrectSendNothing(t *testing.T)
func TestWorsenSendsStage(t *testing.T)                         // change "stage", row carries the new stage
func TestHeldReportsNothing(t *testing.T)                       // Report and PanelVersion write no row, panel_version_reported unchanged
func TestPanelVersionOncePerVersion(t *testing.T)
func TestPruneKeepsOpenAlerts(t *testing.T)                     // 31 days: one-off and closed go with their rows, open stays
func TestClearCopied(t *testing.T)
func TestNamesAreCutByRune(t *testing.T)                        // 150 Thai letters → 99 + "…", valid UTF-8; "a\nb" → "a b"
func TestEventTexts(t *testing.T)                               // the table below, exactly
```

| Event | Title | Text | Path |
|---|---|---|---|
| Deployment, step `build` | `Deployment failed: api #14` | `Failed at step build`; no step: `It could not start` | `/projects/1/env/2/compose/3/deployments` |
| Scheduled backup | `Scheduled backup failed: main` | from Task 6 | `/databases/3?tab=backups` |
| Critical, 7 CVEs, 4 Images | `7 new Critical CVEs` (`1 new Critical CVE`) | `CVE-1, CVE-2, CVE-3, CVE-4, CVE-5 and 2 more, in a, b, c and 1 more` | `/vulnerabilities` |
| Panel version | `New panel version: 0.10.0` | `` | `/panel-update` |
| Service | `Service down: web` → `Service back: web` | from Task 8 → `Down for 12 minutes` | `/projects/1/env/2/compose/3/monitor` |
| Database | `Database down: main` → `Database back: main` | as above | `/databases/3` |
| Disk | `Disk almost full` → `Disk has room again` | `82% used, 14 GB free` → `Below 75% again after 3 hours` | `/monitoring` |
| Certificate `30d`, `7d` / `expired` | `Certificate expiring: shop` / `Certificate expired: shop` | `Expires on 29 Jan 2027` / `Expired on …` | `/certificates` |
| Certificate renewed | `Certificate renewed: shop` | `Renewed until 30 Mar 2027` | |

Durations: minutes below 2 hours, hours below 2 days, then days; `1 minute` in the singular.
`PanelURL("", "443") == ""`, `PanelURL("p.example.com", "8443") == "https://p.example.com:8443"`.

- [ ] **Step 2: Run** `go test ./internal/alerts/` → FAIL.
- [ ] **Step 3: Implement.** `End` picks channels with
  `SELECT DISTINCT channel_id FROM notifications WHERE alert_id = ? AND status IN ('sent', 'pending')`.
  `ClearCopiedState` calls `alerts.NewStore(db).ClearCopied(ctx, now)` last. The wake is a channel
  with room for one, as `Queue.wake`; Task 4 reads it.
- [ ] **Step 4: Run** `go test ./internal/alerts/ ./internal/migration/` → PASS.
- [ ] **Step 5: Commit** `feat: record alerts and queue their notifications`.

---

### Task 3: Telegram, Discord and webhook clients

**Files:**
- Create: `internal/alerts/send/send.go`, `text.go`, `telegram.go`, `discord.go`, `webhook.go`
- Test: `internal/alerts/send/send_test.go`, `telegram_test.go`, `discord_test.go`, `webhook_test.go`

**Interfaces:**
- Produces (package `send`):
  - `type Target struct { Type, ChatID, TopicID, Secret, SigningSecret string }`
  - `type Notification struct { AlertID int64; Kind, Change, Stage, Title, Text, Where, URL string; Since time.Time; EndedAt *time.Time }`
  - `type Message struct { Test bool; PanelURL string; SentAt time.Time; Notifications []Notification }`
  - `func New() *Client`, with field `TelegramBase string` (default `https://api.telegram.org`)
  - `func (c *Client) Fit(t Target, ns []Notification) int`: how many of the first fit in one message, at least 1
  - `func (c *Client) Send(ctx context.Context, t Target, m Message) error`: nil or `*Error`
  - `type Error struct { Msg string; Retry bool; After time.Duration }`
  - `func CheckTarget(t Target) (field, msg string)`: `""`, `""` when valid; Task 5's form uses it

- [ ] **Step 1: Write the failing tests** against `httptest` servers

```go
func TestTelegramRequest(t *testing.T)     // path /bot<token>/sendMessage; chat_id, text, message_thread_id only with a topic, link_preview_options.is_disabled; no parse_mode
func TestTelegramText(t *testing.T)        // the two messages of the spec's example, joined by one blank line, byte for byte
func TestFitCountsUTF16Units(t *testing.T) // 4096 units with emoji and Thai; the 11th embed; 6000 embed units; 100 for a webhook
func TestDiscordRequest(t *testing.T)      // ?wait=true, allowed_mentions {"parse":[]}, link in description, no embed url, <t:1798639320:f>
func TestDiscordKeepsThreadID(t *testing.T)
func TestDiscordEscapesMarkdown(t *testing.T) // "a_b*c`[x](y)" and "@everyone" stay literal
func TestWebhookBody(t *testing.T)         // the spec's JSON exactly; Test sends "test": true and "notifications": []
func TestWebhookSignature(t *testing.T)    // sha256=hex(HMAC(secret, "<timestamp>.<body>")); no headers without a secret
func TestStatusesDecideRetry(t *testing.T) // 200, 204 nil; 429, 500, 503, refused connection Retry; 301, 400, 401, 404 not; 301 is not followed
func TestRetryAfter(t *testing.T)          // header seconds, header HTTP date, Telegram parameters.retry_after, Discord retry_after 1.5; 2 h → 1 h
func TestErrorsHoldNoSecret(t *testing.T)  // for each type: refused connection, a TLS error, and a reply that echoes the URL
func TestCheckTarget(t *testing.T)         // the rules in Step 3
```

- [ ] **Step 2: Run** `go test ./internal/alerts/send/` → FAIL.
- [ ] **Step 3: Implement**, with these values:
  - One `http.Client` with a 10 s timeout and `CheckRedirect` returning `http.ErrUseLastResponse`.
    Read at most 64 KiB of a reply.
  - Length is UTF-16 units: `len(utf16.Encode([]rune(s)))`.
  - Emoji: `ended` 🟢; `panel_update` 🔵; `critical_vulnerability` and `certificate_expiring` before
    `expired` 🟡; the rest 🔴. Embed colours follow: `0x52C41A`, `0x1677FF`, `0xFAAD14`, `0xFF4D4F`.
  - Error text: `<status> <description>`, where the description is Telegram's `description`,
    Discord's `message`, or `http.StatusText`; a webhook's reply body is never quoted. A `*url.Error`
    is unwrapped first, then the secret, its path-escaped and its query-escaped form are replaced
    with `***`, then the text is cut at 300 characters.
  - The test message reads `Test message from Relist Panel` and `Alerts will arrive here.`
  - `CheckTarget`: `botToken` matches `^[0-9]+:[A-Za-z0-9_-]+$`; `chatId` matches `^-?[0-9]+$` or
    `^@[A-Za-z0-9_]+$`; `topicId` is empty or a positive integer; a Discord URL is `https`, on
    `discord.com`, `discordapp.com`, `ptb.discord.com`, `canary.discord.com`, `ptb.discordapp.com` or
    `canary.discordapp.com`, path starting `/api/webhooks/`; a webhook URL is `http` or `https` with a
    host. The field is `botToken`, `chatId`, `topicId` or `url`.
- [ ] **Step 4: Run** `go test ./internal/alerts/send/` → PASS.
- [ ] **Step 5: Commit** `feat: send notifications to telegram, discord and webhooks`.

---

### Task 4: The sender

**Files:**
- Create: `internal/alerts/outbox.go` (store side), `internal/alerts/sender.go`
- Test: `internal/alerts/sender_test.go`

**Interfaces:**
- Consumes: `send.Target`, `send.Message`, `send.Error`; the `Service` and `Store` of Task 2.
- Produces:
  - `type Client interface { Fit(send.Target, []send.Notification) int; Send(context.Context, send.Target, send.Message) error }`,
    and the field `Client Client` in `alerts.Deps`
  - `func (s *Service) Run(ctx context.Context)`: the sender, and `Prune` at the start and every hour;
    returns when ctx ends
  - `func (s *Service) WaitIdle(ctx context.Context) error`
  - `func (s *Service) Test(ctx, id int64) (Channel, error)`: sends, records, re-queues, wakes
  - on `*Store`: `Due(ctx, now) ([]Batch, error)` with `type Batch struct { Channel Channel; Rows []Row }`,
    `NextDue(ctx) (time.Time, bool, error)`, `MarkSent(ctx, ids []int64, now)`,
    `MarkFailed(ctx, ids []int64, msg string, now)`,
    `Retry(ctx, ids []int64, at time.Time, msg string, now)`,
    `RequeueFailed(ctx, channelID int64, now) (int, error)`

- [ ] **Step 1: Write the failing tests** with a fake `Client` and clock

```go
func TestSendsInOrderAndJoins(t *testing.T)          // 12 Discord rows: messages of 10 and 2, ≥3 s apart
func TestRetryTimes(t *testing.T)                    // 30 s, 2 m, 10 m, 30 m, 1 h, then failed after the 6th attempt
func TestRetryAfterWinsWhenLonger(t *testing.T)      // After 5 m on the first failure → 5 m; After 1 s → 30 s
func TestLaterRowsWaitBehindAFailingOne(t *testing.T) // same channel holds, then all go in one message
func TestAHungChannelHoldsOnlyItself(t *testing.T)   // one Send blocks until ctx ends; the other channel is served; Run returns after cancel
func TestPermanentFailureThenRepair(t *testing.T)    // 401 → failed at once; good Test re-queues rows of open Alerts only
func TestFailedTestDoesNotRequeue(t *testing.T)
func TestUpdateLockStopsTheSender(t *testing.T)      // nothing sent or written; continues after; Migration lock does not stop it
func TestWaitIdleWaitsForAMessageInFlight(t *testing.T)
func TestChannelDeletedWithRowsWaiting(t *testing.T)
func TestQueuedRowsAreSentAfterARestart(t *testing.T) // new Service on the same database
func TestDetailNeverLeaves(t *testing.T)             // Detail "password=hunter2": not in any send.Message as JSON
```

- [ ] **Step 2: Run** `go test ./internal/alerts/` → FAIL.
- [ ] **Step 3: Implement.** The rules the tests do not show by name:
  - A channel is due when its **oldest** pending row is due. That row's `attempts` picks the wait for
    the whole message; every row in it counts its own attempt.
  - One goroutine per due channel, each inside `safely.Do`, so a slow one costs the others at most one
    request timeout.
  - Set `working` before reading the update lock, as `vulnscan.Service.claim` does, so `WaitIdle` after
    the lock cannot miss a message about to go.
  - Results are stored with `context.WithoutCancel`. A send cut off by shutdown is left `pending` and
    counts no attempt.
  - `Row` is built by a query that does not select `alerts.detail`. `EndedAt` is set only for `ended`.
  - Between passes wait for the wake channel, `NextDue`, or 30 s, whichever is first.
- [ ] **Step 4: Run** `go test -race ./internal/alerts/...` → PASS.
- [ ] **Step 5: Commit** `feat: deliver queued notifications with retries`.

---

### Task 5: The API

**Files:**
- Create: `internal/alerts/http.go`, `internal/httpapi/alerts.go`
- Modify: `internal/httpapi/httpapi.go` (`Deps.HTTPSPort string`, build and run the service),
  `main.go` (pass `cfg.Install.HTTPSPort`), `internal/authz/actions.go`,
  `internal/authz/record.go` (`hostTables`), `internal/authz/routescan_test.go` (`adminOnly`)
- Test: `internal/alerts/http_test.go`, `internal/httpapi/alerts_test.go`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4.
- Produces:
  - `func (s *Service) RegisterRoutes(mux *http.ServeMux)`: the eight routes of the spec
  - in `httpapi.go`: `migrationLocked func(context.Context) (bool, error)`, lifted out of `puDeps` to
    before the Deployment queue is built, and `alertService *alerts.Service` built right after it
  - JSON the web tasks use:

```ts
channel: { id, name, type, kinds: string[], telegram: { chatId, topicId } | null, host: string, signed: boolean,
           lastTestAt: string | null, lastTestOk: boolean, lastTestError: string,
           lastDelivery: { at: string, ok: boolean, error: string } | null }
input:   { name, type, telegram?: { botToken, chatId, topicId }, discord?: { url }, webhook?: { url, signed, signingSecret } }
alerts:  { items: Alert[], more: boolean }
alert:   { id, kind, lasting, stage, title, place, text, detail, path, since, openedAt, closedAt: string | null, closeReason,
           notifications: { channelId, channelName, change, status, error, createdAt, finishedAt: string | null }[] }
summary: { open: number, failing: { id, name, error }[] }
```

- [ ] **Step 1: Write the failing tests**

```go
func TestChannelLifecycle(t *testing.T)         // 201, list, 200, 204; no answer contains the token, URL or signing secret
func TestEditWithBlankSecretKeepsIt(t *testing.T) // and "signed": false removes the signing secret; true with none stored → 422 signingSecret
func TestPastedSecretIsTrimmed(t *testing.T)    // " 123:abc\n" is stored as "123:abc"
func TestTypeCannotChange(t *testing.T)         // 422, field "type"
func TestDuplicateName(t *testing.T)            // 409, field "name", "a Notification channel with this name already exists"
func TestKindsRoute(t *testing.T)               // answers the channel; last one 409 "Ops needs at least one alert"; unknown kind 422
func TestSendTestStoresAFailure(t *testing.T)   // 200 with lastTestOk false and the scrubbed error
func TestAlertsPage(t *testing.T)               // newest first; limit default 50, at most 200; before; state=open; more
func TestSummaryFailing(t *testing.T)           // listed after a failed row, gone after a later sent row or a good Test
func TestMembersGet403(t *testing.T)            // in httpapi, every route
func TestAuditHasNoSecret(t *testing.T)         // in httpapi: target is the channel's name; .kinds carries kind and on
```

- [ ] **Step 2: Run** `go test ./internal/alerts/ ./internal/httpapi/ ./internal/authz/` → FAIL.
- [ ] **Step 3: Implement**, following `internal/backupdest/http.go` for input, field errors and
  `writeJSON`. Actions: `notification_channel.create`, `.update`, `.kinds`, `.delete`, `.test`.
  `summary.open` counts open lasting Alerts. Run the service under `worker`, like the other
  goroutines in `NewHandler`.
- [ ] **Step 4: Run** `go test ./...` → PASS.
- [ ] **Step 5: Commit** `feat: add the alerts and notification channels api`.

---

### Task 6: Failed Deployments and scheduled Backups

**Files:**
- Modify: `internal/deployments/queue.go`, `internal/deployments/store.go`,
  `internal/databases/scheduler.go`, `jobs.go`, `backup_store.go`, `service.go` (`Deps`),
  `internal/httpapi/alerts.go`, `databases.go`, `httpapi.go`
- Create: `internal/databases/schedule_report.go`
- Test: `internal/deployments/report_test.go`, `internal/databases/schedule_report_test.go`, and the
  changed call in `internal/deployments/store_test.go`

**Interfaces:**
- Consumes: `alerts.Service.Report`, `alerts.DeploymentFailed`, `alerts.BackupFailed`,
  `Store.ComposeRef`.
- Produces:
  - `deployments.Deps.OnFailed func(ctx context.Context, d Deployment)`: `d` has its final `Status`,
    `FailedStep`, `Reason` and `FinishedAt`
  - `deployments.Store.FailRunning(ctx, reason string, now time.Time) ([]Deployment, error)`
  - `databases.Deps.OnScheduleFailed func(ctx context.Context, f ScheduleFailure)`
  - `type ScheduleFailure struct { DatabaseID int64; Database string; Cause ScheduleCause; Failed, Total, Copies int; Destination, Err string }`
    with `Text() string`; causes `CauseSkipped`, `CauseFailed`, `CausePanicked`, `CauseRestarted`
  - `databases.Store.FailRunningUploads(ctx, msg string) ([]Backup, error)`: the Backups they copy

- [ ] **Step 1: Write the failing tests**

```go
// deployments: each calls OnFailed exactly once, after the row is settled
func TestOnFailedCalledOnEveryFailingPath(t *testing.T) // a failing step; a snapshot that cannot be read; FailRunning at start with two running
func TestOnFailedNotCalled(t *testing.T)                // success, Cancel, a deleted Compose, a Deployment canceled before its start
func TestPanicInOnFailedIsContained(t *testing.T)       // the Deployment stays failed, the queue goes on

// databases
func TestScheduleFailureOnePerRun(t *testing.T)         // 3 databases, 2 fail → one call, "2 of 3 databases failed"
func TestScheduleFailureCopies(t *testing.T)            // "3 copies to minio failed"; with both: "1 of 3 databases failed; 2 copies to minio failed"
func TestScheduleFailureSkipped(t *testing.T)           // "Skipped: the Database was not running"; none when Desired is stopped
func TestScheduleFailurePanic(t *testing.T)             // "The run stopped on an internal error", once
func TestScheduleFailureAfterRestart(t *testing.T)      // one per Database for Backups and copies together, "The panel stopped during the run"
func TestManualAndPreBackupsDoNotReport(t *testing.T)   // also when a restart fails them
func TestScheduleSuccessReportsNothing(t *testing.T)
```

  A run that fails before it knows its databases (`Total == 0`) reads `No Backup was made`.

- [ ] **Step 2: Run** `go test ./internal/deployments/ ./internal/databases/` → FAIL.
- [ ] **Step 3: Implement.**
  - Deployments: call `OnFailed` synchronously in `execute` and `settleUnstarted` after
    `finishWithRetry` returned nil for a `failed` outcome, and in `Run` for each row of `FailRunning`.
    Synchronous, because a goroutine would be lost when the panel stops. `settleUnstarted` returns
    early on `ErrNotQueued`: nothing is reported there.
  - Databases: `scheduledBackups` also returns how many failed of how many. `runScheduled` reports as
    its last act, so a panic anywhere before it is reported by `tickOne` from `containRows`'s error,
    never twice. `Startup` reports after both `FailRunning…` calls.
  - `httpapi/alerts.go` maps both to Events. A Compose that no longer exists reports nothing.
- [ ] **Step 4: Run** `go test ./...` → PASS.
- [ ] **Step 5: Commit** `feat: raise alerts for failed deployments and scheduled backups`.

---

### Task 7: Critical CVEs and new panel versions

**Files:**
- Create: `internal/vulnscan/report.go`
- Modify: `internal/vulnscan/service.go` (`Deps`), `worker.go`, `internal/panelupdate/service.go`,
  `internal/httpapi/alerts.go`, `httpapi.go`
- Test: `internal/vulnscan/report_test.go`, `internal/panelupdate/service_test.go`

**Interfaces:**
- Consumes: `alerts.Service.Held`, `CriticalCVEs`, `PanelVersion`.
- Produces:
  - `vulnscan.Deps.Reporter`: `type Reporter interface { Held(ctx context.Context) bool; CriticalCVEs(ctx context.Context, tx *sql.Tx, cves, images []string) error }`; nil reports nothing
  - `vulnscan.Store.ReportCritical(ctx, now time.Time, raise func(*sql.Tx, []string, []string) error) error`
  - `panelupdate.Deps.OnAvailable func(ctx context.Context, version string)`

- [ ] **Step 1: Write the failing tests**

```go
func TestOneReportPerBatch(t *testing.T)            // 3 images queued → one call, once the queue is empty; CVEs and Images sorted, no repeats
func TestReportedCVEsAreNotRepeated(t *testing.T)   // the same scan again: no call
func TestHighThenCriticalIsReported(t *testing.T)
func TestHeldBatchIsReportedLater(t *testing.T)     // Held: notified_at stays NULL; reported on a later idle turn
func TestFailedReportRollsBackTheStamp(t *testing.T)
func TestOnAvailable(t *testing.T)                  // after a check that finds a version; not when up to date, on a failed check, or while locked
```

- [ ] **Step 2: Run** `go test ./internal/vulnscan/ ./internal/panelupdate/` → FAIL.
- [ ] **Step 3: Implement.** The worker keeps `unreported := true` from its start and sets it again
  after each image task. When `Store.Next` finds nothing and it is set, it asks `Held` **before**
  opening the transaction (one connection), then reads, raises and stamps in one transaction, and
  clears the flag only on success. The wake inside `CriticalCVEs` may come before the commit: the
  sender's read waits for the one connection, so it sees the row. `CheckNow` calls `OnAvailable` after `RecordSuccess`, with
  `Available(ctx).Version`, when there is one.
- [ ] **Step 4: Run** `go test ./...` → PASS.
- [ ] **Step 5: Commit** `feat: raise alerts for critical cves and new panel versions`.

---

### Task 8: The watcher

**Files:**
- Create: `internal/watch/watch.go` (passes, holds), `internal/watch/container.go` (one Container's
  state, crash loops), `internal/dockerexec/watch.go`, `internal/databases/watched.go`
- Modify: `internal/databases/service.go` (`StartWanted`)
- Test: `internal/watch/watch_test.go`, `internal/watch/container_test.go`,
  `internal/dockerexec/watch_test.go`, `internal/databases/watched_test.go`

**Interfaces:**
- Consumes: `alerts.Event` builders, `alerts.Alert`, `alerts.ComposeRef`.
- Produces (package `watch`):
  - `type Container struct { ID, Name, Project, Service string; DatabaseID int64; State, Health, RestartPolicy string; ExitCode, RestartCount int; OOMKilled bool }`
  - `type Docker interface { WatchedContainers(ctx context.Context, project func(string) bool) ([]Container, error) }`,
    implemented by `*dockerexec.Engine`
  - `type Compose struct { Ref alerts.ComposeRef; Identity string }`
  - `type Database struct { ID int64; Name string; Wanted, Busy bool }`
  - `type Certificate struct { ID int64; Name string; NotAfter time.Time }`
  - `type Disk struct { UsedPercent, FreeBytes float64; At time.Time }`
  - `type Recorder interface { OpenAlerts(ctx) ([]alerts.Alert, error); Raise(ctx, alerts.Event) error; Worsen(ctx, int64, alerts.Event) error; Correct(ctx, id int64, stage, text string) error; End(ctx, id int64, title, text string) error; Drop(ctx, id int64, reason string) error }`
  - `type Deps struct { Docker Docker; Composes func(ctx) ([]Compose, error); Deploying func(composeID int64) bool; Databases func(ctx) ([]Database, error); Disk func() (Disk, bool); Certificates func(ctx) ([]Certificate, error); Suspended func(ctx) bool; Alerts Recorder; Now func() time.Time }`;
    `Databases` may be nil
  - `func New(d Deps) *Watcher`, `Run(ctx)`, `Pass(ctx)`, `WaitIdle(ctx) error`
- Produces: `func (s *databases.Service) Watched(ctx context.Context) ([]WatchedDatabase, error)`,
  `type WatchedDatabase struct { ID int64; Name string; Wanted, Busy bool }`, deleted ones left out

- [ ] **Step 1: Write the failing tests for one Container** (`container_test.go`), one row per line of
  the spec's "down" table with its exact text, plus:

| Reading | Result |
|---|---|
| exit 0, policy `no`, `""` or `on-failure` | fine |
| running, no health check or `healthy` | fine |
| `starting`, `paused`, `removing` | neither |
| restart count 4 → 9 inside 10 min, risen in 3 passes over 2 min or more, seen `running` every time | down, `Keeps restarting: 5 times in 10 minutes, last exit code 1` |
| the same Container, running, 9 min after its last restart, fewer than 3 restarts left in the last 10 min | neither |
| the same, 10 min after its last restart | fine |
| restart count falls (started by hand) | counting starts over; a loop goes on until it is up for 10 min |

- [ ] **Step 2: Write the failing tests for the passes** (`watch_test.go`), with a fake Docker, a fake
  Recorder and a clock moved 30 s per `Pass`

```go
func TestOpensAfterTwoMinutes(t *testing.T)          // no Raise at 0:00–1:30, one at 2:00; Since is the first down pass
func TestClosesAfterTwoMinutes(t *testing.T)         // one End, "Down for N minutes"; a blip of 90 s sends nothing
func TestReasonChangeOnlyCorrects(t *testing.T)
func TestSeveralContainers(t *testing.T)             // "1 of 3 Containers: Stopped with exit code 1"
func TestStoppedFromThePanel(t *testing.T)           // Containers gone → Drop "stopped"; Compose gone → Drop "deleted"
func TestDeployingComposeIsSkipped(t *testing.T)     // no Raise, End or Drop; the hold starts over; also when it ended during the pass
func TestSuspendedPassDoesNothing(t *testing.T)      // holds start over
func TestDockerErrorIsNoReading(t *testing.T)        // no Raise, End or Drop for Services and Databases; holds start over
func TestDiskAlertOpensWhileDockerIsUnreadable(t *testing.T)
func TestRestartWithAnAlertOpen(t *testing.T)        // new Watcher: no second Raise; closes after its own 2 minutes
func TestDatabases(t *testing.T)                     // missing Container → "Its container is missing"; Busy skipped; not Wanted → Drop "stopped"; not listed → Drop "deleted"
func TestDisk(t *testing.T)                          // opens at 80, stays at 76, closes at 74.9; sample 61 s old changes nothing
func TestCertificates(t *testing.T)                  // 30d → 7d → expired: Raise, Worsen, Worsen; first seen at 5 days opens at "7d"; renewed → End; replaced with 20 days → Correct; deleted → Drop
func TestPanicInAPassIsContained(t *testing.T)
```

- [ ] **Step 3: Write the failing adapter tests.** `dockerexec/watch_test.go` on the fake daemon: one
  list with `all=1`, one-offs left out, `relist-db-<id>` found by the label `relist.database.id`, only
  known projects inspected, never more than 8 inspects at once, a 404 on inspect leaves that Container
  out, any other error fails the whole read. `databases/watched_test.go`: `Busy` for a running job, a
  Database being created, from `HoldJobs` until `Recover` returns, and during `StartWanted`; a stored
  `last_error` on a running Database changes nothing.
- [ ] **Step 4: Run** `go test ./internal/watch/ ./internal/dockerexec/ ./internal/databases/` → FAIL.
- [ ] **Step 5: Implement.** One pass, in this order:
  1. Set `working`; when `Suspended`, clear every hold and return.
  2. Read the open Alerts, the disk and the Certificates, and act on them.
  3. Read the Composes and Databases, and which are deploying or busy; read Docker; read deploying and
     busy **again**. A subject that was so either time is skipped and its hold cleared: a Deployment
     that ended in between would otherwise look like a Service that is gone.
  4. Group by Compose and Service, take each Service's state (any Container down → down, else any
     neither → neither, else fine), and advance its hold.
  5. Close what is gone. A Service whose Containers all answered 404 in this pass is unread, not gone.

  The disk has no "neither": with an Alert open, 75% or more counts as down; without one, below 80%
  counts as fine. The missing-sample test is `!(total > 0)`. Subjects: `service:<composeID>:<service>`,
  `database:<id>`, `disk`, `certificate:<id>`.
- [ ] **Step 6: Run** `go test -race ./internal/watch/ ./internal/dockerexec/ ./internal/databases/` → PASS.
- [ ] **Step 7: Commit** `feat: watch services, databases, the disk and certificates`.

---

### Task 9: Start the watcher and hold it with the locks

**Files:**
- Modify: `internal/httpapi/alerts.go`, `httpapi.go`, `internal/panelupdate/service.go`,
  `watch_quiesce.go`
- Test: `internal/httpapi/alerts_test.go`, `internal/panelupdate/` (the quiesce test beside
  `DatabaseJobs`)

**Interfaces:**
- Consumes: Tasks 5 and 8; `queue.IsRunning`, `Deps.History.Window(1)`, `certificates`' table.
- Produces: `panelupdate.Deps.Alerts ScanWaiter`, waited for after `DatabaseJobs`;
  `func newWatcher(db *sql.DB, d Deps, …) *watch.Watcher` (nil when `d.Engine` cannot watch)

- [ ] **Step 1: Write the failing tests**

```go
func TestQuiesceWaitsForAlerts(t *testing.T)            // idle only after WaitIdle returned
func TestWatcherReadsComposesByDeployIdentity(t *testing.T) // a renamed Project keeps its identity and shows its new name
func TestCertificateQueryReadsNoKey(t *testing.T)       // SELECT id, name, not_after only
func TestDeploymentFailureReachesTheOutbox(t *testing.T) // through NewHandler: a failing Deploy → GET /api/alerts, one row; under a Migration lock: none
```

- [ ] **Step 2: Run** `go test ./internal/httpapi/ ./internal/panelupdate/` → FAIL.
- [ ] **Step 3: Implement.** `Suspended` is `panelUpdates.Locked()` or a Migration lock that is on or
  unreadable. The watcher's `Docker` is `d.Engine` when it satisfies `watch.Docker`. Start it under
  `worker` after `HoldJobs`, so the first pass already sees the Databases as busy. One waiter covers
  the sender and the watcher.
- [ ] **Step 4: Run** `go test ./... && go vet ./... && gofmt -l .` → PASS, nothing printed.
- [ ] **Step 5: Commit** `feat: run the alert watcher with the panel`.

---

### Task 10: The Channels tab

**Files:**
- Create: `web/src/pages/NotificationsPage.tsx`, `web/src/pages/notifications-view.ts`,
  `web/src/components/NotificationChannelsCard.tsx`, `NotificationChannelModal.tsx`,
  `NotificationKindsCard.tsx`
- Modify: `web/src/data/types.ts`, `web/src/data/api.ts`, `web/src/app/paths.ts`, `routes.tsx`,
  `AppShell.tsx` (Panel group, `selectedKey`, `onMenuClick`, `crumbs`), `e2e/tests/menu-groups.spec.ts`
- Test: `web/src/pages/notifications-view.test.ts`, `web/src/pages/NotificationsPage.test.tsx`,
  `web/src/app/paths.test.ts`

**Interfaces:**
- Consumes: the JSON of Task 5.
- Produces:
  - types `AlertKind`, `NotificationChannel`, `NotificationChannelInput`, `PanelAlert`, `AlertsPage`,
    `AlertsSummary`
  - `api.listNotificationChannels`, `createNotificationChannel`, `updateNotificationChannel(id, input)`,
    `deleteNotificationChannel(id)`, `testNotificationChannel(id)`,
    `setNotificationKind(id, kind, on)`, `listAlerts({ state, before, limit })`, `alertsSummary()`
  - `paths.notifications = '/notifications'`; `KIND_GROUPS` in `notifications-view.ts` with the labels,
    notes and hints of the spec's table; `withKind(channel, kind, on): NotificationChannel`

- [ ] **Step 1: Write the failing tests**

```tsx
it('opens the tab named in ?tab= and defaults to Alerts')
it('shows All, or how many of 8, in the Alerts column')
it('adds a Telegram channel and says a new channel gets every alert')
it('warns when a webhook URL is http')
it('leaves the secret blank on edit and sends it empty')
it('hides What to send while there is no channel')
it('saves one tick at once and disables only that box meanwhile')   // checkbox name: "Service down to Ops"
it('puts a refused tick back and shows the reason')                 // 409 "Ops needs at least one alert"
it('keeps every tick when answers arrive out of order')             // two ticks, second answer first: both stay
it('shows the result of Send test in Last test')
```

- [ ] **Step 2: Run** `pnpm --dir web test` → FAIL.
- [ ] **Step 3: Implement.**
  - `NotificationsPage` follows `RegistryPage.tsx`; the Channels card and modal follow
    `BackupDestinationsPage.tsx`. Until Task 11 the Alerts tab holds an `EmptyState`.
  - **What to send** is an antd `Table`: rows are the kinds with a full-width row per group, columns the
    channels (name, type under it), first column `fixed: 'start'`, `scroll: { x: 'max-content' }`, no
    pagination.
  - A tick calls `setNotificationKind`, then applies `withKind` for that one kind to the cached list.
    Never put the answer's whole `kinds` in the cache: it may be older than another tick. Re-fetch the
    list when no box is saving.
  - A refusal shows in a closable `error` `Alert` above the table.
  - The modal carries the spec's sentence on a new channel's alerts, and under the Telegram fields its
    steps for finding the token and `chat.id`. The webhook has a **Sign requests** switch (`signed`).
  - The sider item is `Notifications`, in the Panel group after `Panel settings`, `BellOutlined`.
- [ ] **Step 4: Run** `pnpm --dir web typecheck && pnpm --dir web test && pnpm --dir web build` → PASS.
- [ ] **Step 5: Commit** `feat: add the notification channels page`.

---

### Task 11: The Alerts tab and the bell

**Files:**
- Create: `web/src/components/AlertsTable.tsx`, `web/src/components/AlertsBell.tsx`,
  `web/src/data/useAlertsSummary.ts`
- Modify: `web/src/pages/NotificationsPage.tsx`, `notifications-view.ts`, `web/src/app/AppShell.tsx`
- Test: `web/src/components/AlertsTable.test.tsx`, `AlertsBell.test.tsx`,
  `web/src/pages/notifications-view.test.ts`, `web/src/app/AppShell.test.tsx`

**Interfaces:**
- Consumes: Task 10's api and types.
- Produces: `useAlertsSummary(enabled: boolean)` on `/api/alerts/summary`, `refreshInterval: 30_000`,
  `errorRetryCount: 1`; `<AlertsBell />`; `<AlertsTable />`;
  `endedLabel(alert): string` (`Open`, `12 minutes`, `''`); `sentTo(alert): { name, state, error }[]`,
  one entry per channel, the worst of its rows: failed, then waiting, then sent

- [ ] **Step 1: Write the failing tests**

```tsx
it('lists alerts with where, started, ended and one tag per channel')
it('shows a failed delivery with its error in the tooltip')
it('expands a row to its detail, and has no expander without one')
it('filters to open alerts and loads older ones')            // before = the last id; hidden when more is false
it('says Nothing has gone wrong in the last 30 days')
it('counts only open alerts on the bell')                     // aria-label "Notifications, 2 open"
it('lists up to 5 open and 5 earlier and opens the page an alert links to')
it('names a channel that could not be reached')               // "Ops could not be reached: 401 Unauthorized"
it('hides the bell and never asks the API for a member')      // AppShell.test.tsx
it('does not wait for the summary to lift the boot splash')   // AppShell.test.tsx
```

- [ ] **Step 2: Run** `pnpm --dir web test` → FAIL.
- [ ] **Step 3: Implement.** The bell is a `Popover` on a text `Button` before Refresh, rendered only for
  `adminView`. It asks for its two lists (`state=open&limit=5`, `state=all&limit=20`) only when opened.
  Do not add the summary to `badgesAnswered`.
- [ ] **Step 4: Run** `pnpm --dir web typecheck && pnpm --dir web test && pnpm --dir web build` → PASS.
- [ ] **Step 5: Commit** `feat: show alerts in the panel with a bell`.

---

### Task 12: Documents

**Files:**
- Create: `docs/adr/0056-alerts-and-notifications.md`
- Modify: `CONTEXT.md`, `README.md`, `docs/GUIDELINES.md` (sections 3, 4 and 6)

- [ ] **Step 1: Write the ADR** in the form of `docs/adr/0054-*.md`. Decisions: the watcher and outbox in
  the panel; no record of who stopped a Service; an error's own text never leaves the panel; the
  outbox; each with what was rejected, from the spec. Consequences: the spec's Known limits.
- [ ] **Step 2: Add the three terms** to `CONTEXT.md`, word for word from the spec's Domain changes.
- [ ] **Step 3: README:** a `### Notifications` section right after `### Panel update`: the eight kinds,
  the three channel types, the webhook body and how to check its signature, and the five Known limits.
- [ ] **Step 4: GUIDELINES:** `Notifications` in the Panel row of section 3's table; a section 4 entry for
  `/notifications` (two tabs, the two cards, a tick saves at once); the bell in section 6's sentence on
  the header's right cluster.
- [ ] **Step 5: Commit** `docs: describe alerts and notifications`.

---

### Task 13: Check it for real

**Files:**
- Create: `e2e/tests/notifications.spec.ts`

- [ ] **Step 1: Write the spec.** One test, `test.setTimeout(12 * 60_000)`, names from `runId()`. The
  receiver is a `node:22-alpine` Container on `relist-network` that prints each request body on one
  line; read it with `docker logs`.
  1. Add a webhook channel `http://<receiver>:8080/hook` in the browser; the http warning shows.
  2. Untick `New panel version`, reload: still unticked, the rest ticked.
  3. Send test: Last test reads `OK`, the receiver has `"test":true`.
  4. Deploy a Compose with one Service (`traefik/whoami`, `restart: "no"`), `docker kill` it: within 4
     minutes the bell shows 1 and the receiver has `service_down`, `opened`, `exit code 137`.
  5. Restart it from the panel: within 4 minutes `ended` arrives and the bell shows 0.
  6. Stop a second, running Compose from the panel, wait 3 minutes: nothing new at the receiver.
  7. `finally`: delete the channel, both Projects and the receiver.
- [ ] **Step 2: Run** `task e2e:serve`, then `task e2e -- notifications` twice, then
  `task e2e -- menu-groups` → PASS each time.
- [ ] **Step 3: Check by hand** what no test covers, following "Running a manual check" in
  `docs/agents/live-checks.md`, with screenshots: the table with 8 channels at 1280 px and 390 px (the
  kinds stay in place), the bell's popover, dark text on every tag, the modal for each type. Real
  Telegram and Discord need the user's own token and URL: ask whether they want to try them, and list
  them as not checked otherwise.
- [ ] **Step 4: Run every check** of the Global Constraints once more → PASS.
- [ ] **Step 5: Commit** `test: check notifications end to end`, and leave the sandbox running.
