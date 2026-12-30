package alerts

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf8"
)

// maxName is how many characters of a name a message shows.
const maxName = 100

// The stages of a certificate_expiring Alert, each worse than the last.
const (
	Stage30Days  = "30d"
	Stage7Days   = "7d"
	StageExpired = "expired"
)

const dateLayout = "2 Jan 2006"

// ComposeRef names one Compose and where it lives.
type ComposeRef struct {
	ProjectID, EnvironmentID, ComposeID int64
	Project, Environment, Compose       string
}

// Place is "my-saas / production / shop".
func (r ComposeRef) Place() string {
	return Name(r.Project) + " / " + Name(r.Environment) + " / " + Name(r.Compose)
}

// Path is a tab of the Compose's page, without the host.
func (r ComposeRef) Path(tab string) string {
	return fmt.Sprintf("/projects/%d/env/%d/compose/%d/%s", r.ProjectID, r.EnvironmentID, r.ComposeID, tab)
}

// Name fits a name into a message: on one line, at most maxName characters.
func Name(s string) string {
	s = strings.Join(strings.FieldsFunc(s, func(r rune) bool { return r == '\n' || r == '\r' }), " ")
	if utf8.RuneCountInString(s) <= maxName {
		return s
	}
	return string([]rune(s)[:maxName-1]) + "…"
}

// PanelURL is where links in messages point, "" when the install has no
// domain.
func PanelURL(domain, httpsPort string) string {
	switch {
	case domain == "":
		return ""
	case httpsPort == "" || httpsPort == "443":
		return "https://" + domain
	}
	return "https://" + domain + ":" + httpsPort
}

func composeSubject(id int64) string { return fmt.Sprintf("compose:%d", id) }

// ServiceSubject, DatabaseSubject and CertificateSubject name what a lasting
// Alert is about; DiskSubject is the panel's data filesystem.
func ServiceSubject(composeID int64, service string) string {
	return fmt.Sprintf("service:%d:%s", composeID, service)
}
func DatabaseSubject(id int64) string    { return fmt.Sprintf("database:%d", id) }
func CertificateSubject(id int64) string { return fmt.Sprintf("certificate:%d", id) }

const DiskSubject = "disk"

// DeploymentFailed takes the Deployment's stored reason as detail: an error's
// own text is shown in the panel only.
func DeploymentFailed(ref ComposeRef, number int, step, reason string, at time.Time) Event {
	text := "It could not start"
	if step != "" {
		text = "Failed at step " + step
	}
	return Event{
		Kind: KindDeploymentFailed, Subject: composeSubject(ref.ComposeID), Since: at,
		Title: fmt.Sprintf("Deployment failed: %s #%d", Name(ref.Compose), number), Place: ref.Place(),
		Text: text, Detail: reason, Path: ref.Path("deployments"),
	}
}

func BackupFailed(databaseID int64, name, text, detail string, at time.Time) Event {
	return Event{
		Kind: KindBackupFailed, Subject: DatabaseSubject(databaseID), Since: at,
		Title: "Scheduled backup failed: " + Name(name), Text: text, Detail: detail,
		Path: fmt.Sprintf("/databases/%d?tab=backups", databaseID),
	}
}

// Critical names up to 5 CVEs and 3 Images.
func Critical(cves, images []string, at time.Time) Event {
	title := fmt.Sprintf("%d new Critical CVEs", len(cves))
	if len(cves) == 1 {
		title = "1 new Critical CVE"
	}
	return Event{
		Kind: KindCriticalVulnerability, Subject: "vulnerabilities", Since: at,
		Title: title, Text: firstOf(cves, 5) + ", in " + firstOf(images, 3), Path: "/vulnerabilities",
	}
}

func firstOf(names []string, n int) string {
	more := ""
	if len(names) > n {
		more = fmt.Sprintf(" and %d more", len(names)-n)
		names = names[:n]
	}
	short := make([]string, len(names))
	for i, name := range names {
		short[i] = Name(name)
	}
	return strings.Join(short, ", ") + more
}

func PanelVersion(version string, at time.Time) Event {
	return Event{
		Kind: KindPanelUpdate, Subject: "panel", Since: at,
		Title: "New panel version: " + Name(version), Path: "/panel-update",
	}
}

// The titles of a lasting Alert, before the name of what is down.
const (
	serviceDown         = "Service down: "
	databaseDown        = "Database down: "
	certificateExpiring = "Certificate expiring: "
	certificateExpired  = "Certificate expired: "
)

func ServiceDown(ref ComposeRef, service, text string, since time.Time) Event {
	return Event{
		Kind: KindServiceDown, Subject: ServiceSubject(ref.ComposeID, service), Since: since,
		Title: serviceDown + Name(service), Place: ref.Place(), Text: text, Path: ref.Path("monitor"),
	}
}

func DatabaseDown(id int64, name, text string, since time.Time) Event {
	return Event{
		Kind: KindDatabaseDown, Subject: DatabaseSubject(id), Since: since,
		Title: databaseDown + Name(name), Text: text, Path: fmt.Sprintf("/databases/%d", id),
	}
}

func DiskHigh(usedPercent, freeBytes float64, since time.Time) Event {
	free := "less than 1 GB free"
	if gb := freeBytes / (1 << 30); gb >= 1 {
		free = fmt.Sprintf("%.0f GB free", gb)
	}
	return Event{
		Kind: KindDiskHigh, Subject: DiskSubject, Since: since,
		Title: "Disk almost full", Text: fmt.Sprintf("%d%% used, %s", int(usedPercent), free), Path: "/monitoring",
	}
}

func CertificateExpiring(id int64, name, stage string, notAfter, now time.Time) Event {
	title, text := certificateExpiring, "Expires on "
	if stage == StageExpired {
		title, text = certificateExpired, "Expired on "
	}
	return Event{
		Kind: KindCertificateExpiring, Subject: CertificateSubject(id), Stage: stage, Since: now,
		Title: title + Name(name), Text: text + notAfter.UTC().Format(dateLayout), Path: "/certificates",
	}
}

// Over is what the message says when a Service, a Database or the disk is fine
// again.
func Over(a Alert, now time.Time) (title, text string) {
	took := duration(now.Sub(a.Since))
	switch a.Kind {
	case KindDiskHigh:
		return "Disk has room again", "Below 75% again after " + took
	case KindDatabaseDown:
		return "Database back: " + strings.TrimPrefix(a.Title, databaseDown), "Down for " + took
	}
	return "Service back: " + strings.TrimPrefix(a.Title, serviceDown), "Down for " + took
}

// Renewed is what the message says when a Certificate was replaced in time.
func Renewed(a Alert, notAfter time.Time) (title, text string) {
	name := strings.TrimPrefix(strings.TrimPrefix(a.Title, certificateExpiring), certificateExpired)
	return "Certificate renewed: " + name, "Renewed until " + notAfter.UTC().Format(dateLayout)
}

func duration(d time.Duration) string {
	n, unit := max(int(d/time.Minute), 1), "minute"
	switch {
	case d >= 48*time.Hour:
		n, unit = int(d/(24*time.Hour)), "day"
	case d >= 2*time.Hour:
		n, unit = int(d/time.Hour), "hour"
	}
	if n != 1 {
		unit += "s"
	}
	return fmt.Sprintf("%d %s", n, unit)
}
