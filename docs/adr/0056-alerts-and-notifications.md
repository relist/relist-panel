# The panel watches its own host and sends alerts from an outbox

The panel already knew when something broke (a failed Deployment, a scheduled Backup that did not run, a disk above 80%, a Certificate about to expire, a Critical CVE) but showed each only on its own page, and a Service that crashed at night showed nowhere until somebody looked. An Admin should hear of it on Telegram, on Discord or through a webhook, and hear when it is over, without a second monitoring stack on a one-host install.

**Decision:** one more pair of goroutines in the panel, a watcher and a sender, with four small tables between them.

- **The watcher** (`internal/watch`) lists every Container each 30 seconds through the Engine API, apart from the metrics sweep, which sees running Containers only (ADR-0006). A Service or Database that is down in every pass for 2 minutes opens an Alert; one that is fine for 2 minutes closes it. It also reads the newest disk sample and the uploaded Certificates. What only happens (a failed Deployment, a failed scheduled run, new Critical CVEs, a new panel version) is reported by the package that knows it, through a func in its `Deps`, so no producer imports `internal/alerts`.
- **Who stopped a Service is not recorded.** The panel's Stop is `docker compose down`, which removes the Containers; a crashed Container stays listed as `exited`. So "gone" is on purpose and "exited" is not, and the watcher looks away from a Compose while a Deployment of it runs.
- **An error's own text never leaves the panel.** A message is built only from names and numbers the panel owns: a failed step, an exit code, a count. The error itself goes to the Alert's `detail`, which the bell and the page show, and the struct the sender works with has no field for it.
- **An outbox.** The Alert and one row per Notification channel are written in one transaction. The sender takes each channel's rows in order, joins what fits in one message, and tries again after 30 s, 2 min, 10 min, 30 min and 1 h. A channel that fails holds only itself, and what is queued survives a restart.

A channel's bot token, URL and signing secret follow ADR-0040: stored in the panel database, never returned, and scrubbed from every error, because Go's HTTP errors quote the request URL.

## Considered options

**A notification library (shoutrrr, Apprise).** Rejected: dozens of services and their dependencies for three POSTs, and its URL syntax would leak into the form.

**Prometheus with Alertmanager.** Rejected for the reason ADR-0006 and ADR-0035 gave: the footprint is out of proportion on one host.

**Record every Stop, and report whatever is missing without one.** Rejected: it needs a second truth next to Docker's, kept right by every path that stops a Compose, to cover only a Container removed by hand.

**Send the error with secrets masked.** Rejected: `redactingWriter` knows only the values that were flagged secret. A password in a plain variable would go to a third party's server.

**Send at once, without a table.** Rejected: a restart or a network fault loses the message, and the times when things break are the times when those happen.

**The status the Databases page shows.** Rejected as the signal for a Database: it turns to `error` for a refused drop and to `drift` for changed settings while the Database serves normally.

## Consequences

- The panel is the sender. When the host, Docker or the panel is down, nothing is sent; only a check from outside can tell.
- A Container removed outside the panel is not reported, and neither is a Service with no restart policy that exits with code 0, because it looks like a finished one-shot.
- A disk alert is sent once, when it passes 80%; nothing more is sent if it goes on to fill up.
- Delivery is at least once: a panel that dies between sending and recording may send the same message twice.
- The holds are in memory, so a restarted panel waits its 2 minutes again. Open Alerts are in the database and stay open.
- A Service that kept restarting is "back" only after its Container has been up for 10 minutes and the 2 minutes on top, or 2 minutes after a Deployment gave it a new one. A quicker "back" would come between two crashes.
- Under a Migration lock nothing is raised, so the old and the new host do not both report; what was held back is reported if the old host is resumed.
- The webhook body is a contract from its first release: a change that breaks a reader raises its `version`.
