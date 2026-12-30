# Spec: alerts and notifications

Date: 2026-12-30.
Status: open. Approved in chat on 2026-12-30, with the kinds picked in one table
(option B of the mock-up, https://claude.ai/artifact/HjeW3Yjq8oDPbCHgn71U1H).

## Problem

The panel already knows when something breaks: a failed Deployment, a scheduled
Backup that did not run, a disk above 80%, a Certificate about to expire, a
Critical CVE. It shows each of them only on its own page, so nobody finds out
until they open the panel and look. A Service that crashes at night is found by
its visitors.

Three earlier specs left this out on purpose
(`.scratch/databases/spec-2.md`, `.scratch/request-metrics/spec.md`,
`.scratch/vuln-scan/spec.md`).

## Goal and success criteria

- An Admin adds a Telegram chat, a Discord channel or a webhook once, presses
  **Send test**, and from then on hears about problems without opening the panel.
- A Service that crashes, keeps restarting or fails its health check is reported
  about 2 to 3 minutes after it goes down, and again when it is back.
- Stopping, restarting, deploying or deleting a Compose from the panel never
  reports its Services as down. Stopping a Database from the panel reports neither
  the Database nor the scheduled Backups it then misses.
- A one-shot Service that finished (exit code 0) is never reported.
- A lasting problem sends one message when it starts and one when it ends, not one
  per check. A scheduled Backup that fails every night does send one every night:
  each is a Backup that does not exist.
- When many things break together, they arrive in as few messages as fit, and
  none is dropped.
- No message carries a log line, a variable value or a tool's raw error text.
- A message that could not be sent is retried, then shown as failed in the panel.
- The panel stays inside its 256 MiB limit and starts no new process.

## Out of scope

- LINE and email. The channel type is a column, so they can be added later.
- CPU, memory, 5xx-rate and latency thresholds, and editable thresholds of any kind.
- Settings per User, quiet hours, muting, acknowledging, escalation.
- Alerts for members. Alerts and channels are Admin only, like the pages most of
  them point at.
- Traefik, the Registry, Builders and the panel itself as watched containers.
- Let's Encrypt certificates. Traefik holds them; the panel knows expiry dates
  only for uploaded Certificates.
- Finding a Telegram chat ID for the Admin. The form explains how to get it.

## Known limits

These go in the README, because they decide how far the feature can be trusted.

- **The panel is the sender.** If the host, Docker or the panel is down, nothing
  is sent. That needs a check from outside the host.
- A Service whose Container was removed outside the panel (`docker rm`) looks the
  same as one that was stopped from the panel, so it is not reported.
- A Service with no `restart:` policy that exits with code 0 looks like a finished
  one-shot, so it is not reported even when it was meant to keep running. That
  includes one that shut down cleanly with the host and was not started again.
- A disk alert is sent once, when it passes 80%. Nothing more is sent if it goes
  on to fill up.
- Delivery is at least once. A panel that dies between sending and recording it
  may send the same message twice.

## Domain changes

`CONTEXT.md` gains three terms:

> **Alert**:
> One problem the panel noticed and tells the Admins about. A lasting Alert (a
> Service down, a nearly full disk) stays open until the problem ends; a one-off
> Alert (a failed Deployment) is only a moment. _Avoid_: Incident, Event (an
> **Audit event** is another thing), Finding.
>
> **Notification channel**:
> A named place Alerts are sent: a Telegram chat, a Discord channel or a webhook,
> with the kinds of Alert it gets. _Avoid_: Integration, Destination (a **Backup
> destination** is another thing), Receiver.
>
> **Notification**:
> One Alert's opening, worsening or ending, sent to one Notification channel.
> _Avoid_: Message (one message may carry several Notifications).

New ADR `docs/adr/0056-alerts-and-notifications.md` records the decisions marked
**ADR** below, with the options rejected.

## Approaches

The user picked where Alerts go. Telegram and Discord plus a generic webhook won
over LINE (LINE Notify is gone; an Official Account has a monthly quota), email
(needs an SMTP account, may land in spam) and the panel only (still has to be
opened). A bell in the panel comes with it either way.

How it is built is our call (**ADR**):

1. **A watcher and an outbox inside the panel.** Picked. One more goroutine pair,
   four small tables and one HTTP POST per message; it reuses the Engine socket, the
   host sampler and the settings-page pattern the panel already has.
2. **A notification library** (shoutrrr, Apprise). Rejected: dozens of services
   and their dependencies for three POSTs, and its URL syntax would leak into the
   form.
3. **Prometheus with Alertmanager.** Rejected for the reason ADR-0006 and ADR-0035
   gave: the footprint is out of proportion on one host.

## What raises an Alert

| Kind | Label | Shape | Raised when | Ends when |
|---|---|---|---|---|
| `deployment_failed` | Deployment failed | one-off | a Deployment settles as `failed` | |
| `backup_failed` | Scheduled backup failed | one-off | a scheduled run was skipped because the Database was down, or any Backup or copy in it failed | |
| `critical_vulnerability` | New Critical CVE | one-off | a batch of scans found Critical CVEs this host has not reported | |
| `panel_update` | New panel version | one-off | the update check finds a version it has not reported | |
| `disk_high` | Disk almost full | lasting | the panel's data filesystem is at 80% or more | it is below 75% |
| `service_down` | Service down | lasting | see "Services" | every Container of it is fine |
| `database_down` | Database down | lasting | see "Databases" | its Container is fine |
| `certificate_expiring` | Certificate expiring | lasting, 3 stages | an uploaded Certificate has 30 days left, then 7, then none | it is replaced |

Alerts are recorded whether or not a channel exists, so the bell works alone.

### One-off Alerts

Each producer gets a function in its `Deps`, called after its own result is
stored, the way `deployments.Deps.OnSucceeded` works. Producers do not import the
new package. A failure to record an Alert is logged and never changes the
producer's outcome.

Nothing is raised while a Migration lock is on, **Migrated** included. The old
host keeps its channels and its daily update check, so both hosts would otherwise
announce the same thing. What was held back is not marked as reported, so a CVE or
a version is announced if the old host is resumed.

- **Deployment.** Every path that settles `failed` reports: `execute`,
  `settleUnstarted`, and `FailRunning` at start (which must therefore return the
  Deployments it failed, not a count). `canceled` never reports.
- **Scheduled backup.** One Alert per scheduled run, however many databases failed
  in it. `runScheduled` and `runTick` report what happened in the panel's own
  terms: skipped because the Database was not running; N of M databases failed;
  N copies to a Backup destination failed. A run skipped because the Admin stopped
  the Database (desired state stopped) does not report. Two more paths fail a run
  outside those functions and must report too: a panic, which `tickOne` learns of
  from `containRows`; and a restart, where Startup's `FailRunning` and
  `FailRunningUploads` must return the scheduled Backups and copies they failed,
  for one Alert per Database. Manual and `pre_*` Backups and restores do not
  report: someone is watching those.
- **Critical CVE.** `vulnerability_first_seen` gains `notified_at`. When the scan
  worker runs out of tasks after recording a scan, it reads the Critical findings
  whose CVE has no `notified_at`, raises one Alert for all of them, and stamps
  them in the same transaction. So the first scan ever, and the daily scan, are
  one message each. A CVE that is rated Critical later is reported then. The
  migration stamps only the CVEs that have a Critical finding at that moment, so
  an upgraded panel does not announce what is already on its page, and a CVE known
  today as High is still announced if it becomes Critical.
- **Panel version.** After a successful check, when the available version differs
  from the last one reported.

### Services

A new watcher runs every 30 seconds, apart from the metrics sweep, which lists
running Containers only and must stay as it is (ADR-0006).

One pass lists every Container in every state through the Engine API (Compose
Containers with one-offs left out, as `Engine.listCompose` does, and the
`relist-db-<id>` ones) and inspects the known ones, at most 8 at a time. A
Service is keyed by Compose and Service name, never by Container.

A Container is **down** when any of these holds:

| Seen | Text |
|---|---|
| `exited` with a code other than 0 | Stopped with exit code 137 (out of memory) |
| `exited` with code 0 and restart policy `always` or `unless-stopped` | Stopped outside the panel |
| `restarting`, or in a loop (below) | Keeps restarting: 5 times in 10 minutes, last exit code 1 |
| health `unhealthy` | Its health check is failing |
| `created` | Created but never started |
| `dead` | Docker could not remove it |

"(out of memory)" comes from Docker's `OOMKilled`. A Container is **fine** when it
is running, not `unhealthy`, not `starting`, and, if it was in a loop, has been up
for 10 minutes; or when it exited with code 0 under policy `no` or `on-failure`,
which is a finished one-shot. `starting`, `paused` and a loop that is not yet up
for 10 minutes are neither: they change nothing.

**A loop.** 3 passes or more within 10 minutes found that the restart count rose,
the first and the last of them at least 2 minutes apart. Passes count, not
restarts: when a Database is away for a moment, Docker restarts what needs it five
times within seconds, then waits longer and longer (100 ms, doubled up to a
minute), and all is well before anybody could look. Whoever is told "Keeps
restarting" must not hear "back" while it goes on, so:

- pressing Restart, which sets Docker's count to 0, does not end a loop. A new
  Container, as a Deployment that repairs it brings, does;
- what the watcher knows of a loop is in memory, and gone after a panel restart, a
  lock or a Deployment. A Container it does not know, which Docker has restarted
  and which is up for less than 10 minutes, counts as in a loop until then.

A Service is down when any of its Containers is down; the text says "1 of 3
Containers" when there are several. **ADR:** no record of who stopped what is
needed, because the panel's Stop is `docker compose down`, which removes the
Containers, while a crashed Container stays listed as `exited`.

**Holding.** An Alert opens after the Service was down in every pass for 2
minutes, and closes after it was fine in every pass for 2 minutes. The hold is in
memory, so a restarted panel waits its 2 minutes again; open Alerts are in the
database and survive. If the reason changes while the Alert is open, its text is
updated and nothing is sent.

**When the Service is gone.** An open Alert whose Service has no Containers any
more (stopped from the panel, removed from the file) or whose Compose was deleted
closes without a message: it did not recover, and the person who did it knows.

**When the watcher looks away.** Nothing opens, closes or counts towards a hold,
and holds start over:

- for a Compose with a Deployment running (`Queue.IsRunning`), a Rollout included;
- for everything while a Migration lock (**Migrated** included) or a Panel update
  lock is on;
- for every Service and Database in a pass where Docker could not be read. A
  missing reading is never a problem and never a recovery. The disk and the
  Certificates are not read from Docker and go on: a full disk is a common reason
  Docker stops answering.

### Databases

Same watcher, same table, same holds, on Container `relist-db-<id>`, plus one
row: a Database whose desired state is running and whose Container does not exist
is down, "Its container is missing". Skipped: a deleted Database, one whose
desired state is stopped, and one with a job running or being created.

Databases are also skipped while the panel itself is still bringing them up: from
the start until `Recover` returns, and during `StartWanted`. Both go through the
Databases one at a time and pull missing images, which on a host just migrated to
can take many minutes with no Migration lock on. No signal for this exists today;
the Database service has to offer one.

It does **not** use the status the Databases page shows. That status turns to
`error` for a stored `last_error` such as a refused drop, and to `drift` for
changed settings, while the Database itself serves normally.

### Disk

Read from the host sampler's newest sample (`Sampler.Window(1)`), same 80% as the
sider's footer. A sample older than 60 seconds or without a disk reading changes
nothing. The same 2-minute hold applies. It closes below 75%, so a disk hovering
at 80% does not flap.

### Certificates

Checked in every pass; it is one small query. No hold. Stages are `30d`, `7d` and
`expired`, the 30 days matching the Certificates page. Each worsening stage sends
one message; a Certificate first seen already at `7d` or `expired` opens there. A
replacement with more than 30 days left closes the Alert and sends "Renewed until
<date>". A replacement with less only corrects the stage, silently. A deleted
Certificate closes it without a message.

## What a message says

Title, where, what, since when, and a link to the page that helps. In English,
like the rest of the panel. Texts are built only from names and numbers the panel
owns: a Deployment's failed step, an exit code, a count. **ADR:** an error's own
text never leaves the panel, even redacted: `redactingWriter` knows only values
flagged secret. The bell and the page show it (`detail`), as the producer's page
already does.

```
🔴 Service down: web
my-saas / production / shop
Stopped with exit code 137 (out of memory)
Since 30 Dec 14:02 UTC
https://panel.example.com/projects/1/env/2/compose/3/monitor

🟢 Service back: web
my-saas / production / shop
Down for 12 minutes
```

- 🔴 for a problem, 🟡 for Certificate stages before `expired` and Critical CVEs,
  🟢 for an end, 🔵 for a new panel version. The words carry the meaning alone.
- The critical CVE message names up to 5 CVEs and up to 3 Images, then "and N more".
- Names are cut at 100 characters and their line breaks become spaces.
- Links are `https://<RELIST_DOMAIN>`, with the port when `TRAEFIK_HTTPS_PORT` is
  not 443, and are left out when no domain is set.

Links go to: the Compose's Deployments tab, the Database's Backups tab, the
Vulnerabilities page, Panel update, Monitoring, the Compose's Monitor tab, the
Database page, Certificates.

## Notification channels

| Type | Admin enters | Request |
|---|---|---|
| Telegram | bot token (secret), chat ID, optional topic ID | `POST https://api.telegram.org/bot<token>/sendMessage`, plain text without `parse_mode`, link previews off |
| Discord | webhook URL (secret) | `POST <url>?wait=true`, one embed per Notification, `allowed_mentions: {"parse": []}` |
| Webhook | URL (secret), optional signing secret | `POST` JSON |

- **Secrets** follow ADR-0040: in the panel database, never in a response, log,
  error or audit detail. An edit that leaves them blank keeps them. The page shows
  a webhook's host only. The whole URL counts as a secret, because for Discord and
  many others it is the credential. Go's HTTP errors quote the request URL, which
  for Telegram holds the token, so every error is scrubbed before it is stored.
- **Discord** accepts only `https` URLs on `discord.com`, `discordapp.com` and
  their `ptb.` and `canary.` hosts, with a path starting `/api/webhooks/`.
  `wait=true` is needed: without it Discord does not report a message it dropped.
  Markdown in names is escaped. The link goes in the description, not the embed's
  `url`, because Discord merges embeds that share one. Times use `<t:unix:f>`, so
  each reader sees their own time zone.
- **Webhook** accepts `http` and `https`, private addresses included: reaching a
  tool on `relist-network` is a main use, and an Admin already controls the host.
  The form warns on `http`. Redirects are not followed.
- **Kinds.** Each channel has a list of kinds. A new one gets all eight; they are
  changed in the **What to send** table, one tick at a time, not in the form. At
  least one is required. There is no on/off switch; deleting the channel turns it
  off. A tick counts for Alerts recorded after it: what is already queued still
  goes out.
- **Send test** sends at once with what is stored, does not retry, and records the
  result like a Backup destination's Test.
- A channel's type cannot change. Names are unique.

Webhook body:

```json
{
  "version": 1,
  "test": false,
  "sentAt": "2026-12-30T14:04:10Z",
  "panelUrl": "https://panel.example.com",
  "notifications": [
    {
      "alertId": 81,
      "kind": "service_down",
      "change": "opened",
      "stage": "",
      "title": "Service down: web",
      "text": "Stopped with exit code 137 (out of memory)",
      "where": "my-saas / production / shop",
      "url": "https://panel.example.com/projects/1/env/2/compose/3/monitor",
      "since": "2026-12-30T14:02:00Z",
      "endedAt": null
    }
  ]
}
```

`change` is `opened`, `stage` or `ended`. With a signing secret, the request has
`X-Relist-Timestamp` (unix seconds) and `X-Relist-Signature: sha256=<hex>`, the
HMAC-SHA256 of `<timestamp>.<body>`.

## Delivery

**ADR:** an outbox. The Alert and one Notification row per channel are written in
one transaction; a sender goroutine works the rows and is woken by the write.

- **Who gets what.** `opened` and `stage` go to every channel that has the kind.
  `ended` goes to every channel that has a sent or waiting row for this Alert, so
  nobody hears the end of something they were not told about, and a channel whose
  tick was removed meanwhile still hears the end. A new channel, or a new tick,
  gets nothing for Alerts already open.
- **Joining.** The sender takes a channel's due rows, oldest first, and joins as
  many as fit in one message: Telegram 4096 characters; Discord 10 embeds and
  6000 characters; webhook 100. The rest goes in the next message, at least 3
  seconds later (Telegram allows 20 a minute in a group).
- **Order.** Rows of one channel are sent in order, and a channel that fails holds
  only itself.
- **Success** is any `2xx`. Each request has 10 seconds.
- **Retry** on a network error, `429` and `5xx`: after 30 s, 2 min, 10 min, 30 min
  and 1 h, then the row is `failed`. A `429` waits for `Retry-After` or
  `retry_after` when that is longer, up to 1 hour.
- **No retry** on any other status: a wrong token or a deleted webhook stays
  wrong. The row is `failed` at once with the status and the service's own short
  description, scrubbed and cut at 300 characters.
- **After a repair.** A successful **Send test** queues again the channel's failed
  rows whose Alert is still open, so a wrong token that was fixed does not hide a
  Service that is still down. Failed rows of anything over stay failed. What still
  waits for its next try is due at once, with every retry before it: that wait can
  be an hour, and everything newer stands behind it.
- **Locks.** During a Panel update lock the watcher and the sender write nothing,
  because the database is being backed up. During a Migration lock the watcher
  stops and the sender finishes what is queued.
- **Migration.** Channels and history move with the database. `ClearCopiedState`
  drops the queued Notifications and closes the open Alerts without a message; the
  new host's watcher finds what is still wrong.
- **Restart.** Queued rows are sent after the start.

## Data model

New migration `internal/migrations/00061_notifications.sql` (renumber if another
branch takes 00061 first).

- `notification_channels`: `id`, `name` unique, `type`, `config` (JSON, no
  secrets), `secret`, `signing_secret`, `kinds` (JSON array), `last_test_at`,
  `last_test_ok`, `last_test_error`, `created_at`, `updated_at`.
- `alerts`: `id`, `kind`, `subject` (`service:12:web`, `database:3`, `disk`,
  `certificate:4`), `lasting`, `stage`, `title`, `place`, `text`, `detail`,
  `path` (the panel page, without the host), `since`, `opened_at`, `closed_at`,
  `close_reason` (`ended`, `stopped`, `deleted`, `migrated`). A partial unique
  index on (`kind`, `subject`) for lasting rows with no `closed_at` makes a second
  open Alert for one thing impossible. No foreign keys, like `audit_events`: an
  Alert outlives what it names.
- `notifications`: `id`, `alert_id`, `channel_id` (both cascade on delete),
  `change`, `title`, `text`, `status` (`pending`, `sent`, `failed`), `attempts`,
  `next_attempt_at`, `error`, `created_at`, `sent_at`.
- `notification_state`: one row, `panel_version_reported`.
- `vulnerability_first_seen.notified_at`.

One-off Alerts, and lasting ones that ended, are deleted 30 days later with their
Notifications. An open Alert is never deleted.

## API

Admin only: left out of `authz.Routes`, listed in the test's admin-only list.

```
GET    /api/alerts?state=open|all&before=<id>&limit=<n>   newest first, with their Notifications
GET    /api/alerts/summary                                 {"open": 2, "failing": [{"id": 1, "name": "Ops", "error": "…"}]}
GET    /api/notification-channels
POST   /api/notification-channels
PUT    /api/notification-channels/{id}                     name, config and secrets; never the kinds
PUT    /api/notification-channels/{id}/kinds               {"kind": "service_down", "on": false}
DELETE /api/notification-channels/{id}
POST   /api/notification-channels/{id}/test
```

`failing` lists the channels whose latest finished Notification failed and that
have had no successful Send test since. Changed settings or secrets forget the last
Send test, as on Backup destinations, so such a channel is listed again until a
test or a message gets through.

The kinds route changes one kind, in one statement on the stored list, so two quick
ticks or two Admins cannot undo each other. Taking away the last one is a `409`,
"Ops needs at least one alert". It answers with the channel.

Audit actions: `notification_channel.create`, `.update`, `.kinds`, `.delete`,
`.test`. Alerts are not Audit events: nobody did them.

## User interface

Before touching `web/`, read Ant Design's `llms.txt` and `docs/GUIDELINES.md`.

**Bell.** In the header's right cluster, before Refresh, Admins only. Its badge is
the number of open Alerts, so it reads 0 when nothing is wrong now. It polls the
summary every 30 seconds and does not hold the boot splash.

```
                                              0.9.0   🔔2   ⟳  │ A
  ┌──────────────────────────────────────────────────┐
  │ ⚠ Ops could not be reached: 401 Unauthorized     │
  │ Open now                                         │
  │ ● Service down: web                  12 min ago  │
  │   my-saas / production / shop                    │
  │ ● Disk almost full                    3 days ago │
  │ Earlier                                          │
  │ ○ Deployment failed: api #14         2 hours ago │
  │                                  All alerts      │
  └──────────────────────────────────────────────────┘
```

Up to 5 open and 5 earlier ones. A row opens the page its Alert links to.

**Notifications page** (`/notifications`), under Panel in the sider, with two tabs
kept in `?tab=` as the Registry page does.

- **Alerts**: a table of Alert, Where, Started, Ended (`Open`, a duration, or
  empty for a one-off) and Sent to, with an `Open only` filter. Sent to shows one
  tag per channel: sent, waiting or failed, with the error in a tooltip. A row
  expands to its `detail`. Empty: "Nothing has gone wrong in the last 30 days".
- **Channels**, two cards:
  - **Channels**: a table of Name, Type, Alerts (`All`, or how many of 8), Last
    test, Last delivery, and Test / Edit / Delete, in the form of the Backup
    destinations page. Empty: "No Notification channels yet", with Add channel.
  - **What to send**: a row per kind, a column per channel, a checkbox where they
    meet. Hidden while there is no channel. A tick saves at once; while it is
    saving, only that box waits, and a refused one goes back with the reason.
    With many channels the table scrolls sideways and the kinds stay in place.

| Group | Note under it | Kind | Hint beside it |
|---|---|---|---|
| Something happened | One message each time | Deployment failed | A deploy ended in an error |
| | | Scheduled backup failed | A run failed, was skipped or was not copied |
| | | New Critical CVE | Once per scan, only CVEs not sent before |
| | | New panel version | Once for each new version |
| Something is wrong | A message when it starts and when it is over | Service down | Stopped, restarting or unhealthy for 2 minutes |
| | | Database down | Same as a Service, or its container is missing |
| | | Disk almost full | 80% used or more for 2 minutes |
| | | Certificate expiring | 30 days before, 7 days before, and once expired |

The card's title carries "Changes are saved at once. Every alert shows in the panel
either way."

The Add and Edit form is a modal: type, name, then the type's fields. Adding says "A
new channel gets every alert. Change that under What to send." Under the Telegram
fields, how to get them: create a bot with @BotFather, add it to the chat, send a
message there, and read `chat.id` from
`https://api.telegram.org/bot<token>/getUpdates`.

`docs/GUIDELINES.md` gains the bell in section 6, the page in sections 3 and 4.

## Testing

- **Watcher**, with a fake Engine and clock: each row of the "down" table; a
  one-shot; a panel Stop; the 2-minute holds both ways; crash loops of 1 s to 3
  min and short outages, timed as Docker times its restarts; a loop that goes on
  across a panel restart, a lock, a failed Deployment and a Restart; a running
  Deployment; both locks; a Docker read failure; a panel restart with an Alert
  open; a Database with a stored `last_error` that is up; Databases still being
  brought up at the start.
- **Outbox**: joining and splitting at each type's limit; order; the retry times;
  `429`; a permanent failure, then a repair, also with rows waiting; a channel deleted with rows waiting;
  who gets `ended`, also after its tick was removed.
- **Kinds**: a new channel has all eight; two ticks at once both hold; the last one
  cannot be taken away; an edit of the channel leaves them alone.
- **Channel clients** against `httptest` servers: request shape, escaping,
  signature, and that no stored or logged error holds the token or URL.
- **Privacy**: a Deployment that fails with a plain variable's value in its error
  puts it in `detail` and in no outgoing request.
- **Producers**: every failing path calls its function once; none does on success.
- **e2e** (`e2e/tests/notifications.spec.ts`): a webhook receiver Container in the
  sandbox; add the channel, untick one kind and see it survive a reload, test it,
  kill a Service, see the bell and the received
  body, bring it back, then Stop another Compose and see nothing arrive.

## Left to the builder

Package names and boundaries, exact SQL, how the watcher and sender are split into
files, wording not quoted here, and the look of the bell's popover within
`docs/GUIDELINES.md`.
