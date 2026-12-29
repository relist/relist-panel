package alerts

import (
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

var shop = ComposeRef{ProjectID: 1, EnvironmentID: 2, ComposeID: 3, Project: "my-saas", Environment: "production", Compose: "shop"}

func TestEventTexts(t *testing.T) {
	at := time.Date(2027, 1, 29, 8, 0, 0, 0, time.UTC)
	cves := []string{"CVE-1", "CVE-2", "CVE-3", "CVE-4", "CVE-5", "CVE-6", "CVE-7"}
	for _, c := range []struct {
		name string
		got  Event
		want Event
	}{
		{"deployment", DeploymentFailed(shop, 14, "build", "exit 1", t0), Event{Kind: KindDeploymentFailed, Subject: "compose:3",
			Title: "Deployment failed: shop #14", Place: "my-saas / production / shop", Text: "Failed at step build", Detail: "exit 1",
			Path: "/projects/1/env/2/compose/3/deployments"}},
		{"deployment without a step", DeploymentFailed(shop, 14, "", "", t0), Event{Kind: KindDeploymentFailed, Subject: "compose:3",
			Title: "Deployment failed: shop #14", Place: "my-saas / production / shop", Text: "It could not start",
			Path: "/projects/1/env/2/compose/3/deployments"}},
		{"backup", BackupFailed(3, "main", "2 of 5 databases failed", "boom", t0), Event{Kind: KindBackupFailed, Subject: "database:3",
			Title: "Scheduled backup failed: main", Text: "2 of 5 databases failed", Detail: "boom", Path: "/databases/3?tab=backups"}},
		{"critical", Critical(cves, []string{"a", "b", "c", "d"}, t0), Event{Kind: KindCriticalVulnerability, Subject: "vulnerabilities",
			Title: "7 new Critical CVEs", Text: "CVE-1, CVE-2, CVE-3, CVE-4, CVE-5 and 2 more, in a, b, c and 1 more", Path: "/vulnerabilities"}},
		{"one critical", Critical(cves[:1], []string{"a"}, t0), Event{Kind: KindCriticalVulnerability, Subject: "vulnerabilities",
			Title: "1 new Critical CVE", Text: "CVE-1, in a", Path: "/vulnerabilities"}},
		{"version", PanelVersion("0.10.0", t0), Event{Kind: KindPanelUpdate, Subject: "panel",
			Title: "New panel version: 0.10.0", Path: "/panel-update"}},
		{"service", ServiceDown(shop, "web", "Stopped with exit code 1", t0), Event{Kind: KindServiceDown, Subject: "service:3:web",
			Title: "Service down: web", Place: "my-saas / production / shop", Text: "Stopped with exit code 1",
			Path: "/projects/1/env/2/compose/3/monitor"}},
		{"database", DatabaseDown(3, "main", "Its container is missing", t0), Event{Kind: KindDatabaseDown, Subject: "database:3",
			Title: "Database down: main", Text: "Its container is missing", Path: "/databases/3"}},
		{"disk", DiskHigh(82.4, 14.2*(1<<30), t0), Event{Kind: KindDiskHigh, Subject: "disk",
			Title: "Disk almost full", Text: "82% used, 14 GB free", Path: "/monitoring"}},
		{"certificate", CertificateExpiring(4, "shop", "30d", at, t0), Event{Kind: KindCertificateExpiring, Subject: "certificate:4", Stage: "30d",
			Title: "Certificate expiring: shop", Text: "Expires on 29 Jan 2027", Path: "/certificates"}},
		{"certificate 7d", CertificateExpiring(4, "shop", "7d", at, t0), Event{Kind: KindCertificateExpiring, Subject: "certificate:4", Stage: "7d",
			Title: "Certificate expiring: shop", Text: "Expires on 29 Jan 2027", Path: "/certificates"}},
		{"certificate expired", CertificateExpiring(4, "shop", "expired", at, t0), Event{Kind: KindCertificateExpiring, Subject: "certificate:4", Stage: "expired",
			Title: "Certificate expired: shop", Text: "Expired on 29 Jan 2027", Path: "/certificates"}},
	} {
		c.want.Since = t0
		if c.got != c.want {
			t.Errorf("%s:\n got %+v\nwant %+v", c.name, c.got, c.want)
		}
	}
}

func TestOverAndRenewed(t *testing.T) {
	alert := func(e Event) Alert { return Alert{Event: e} }
	for _, c := range []struct {
		alert       Alert
		after       time.Duration
		title, text string
	}{
		{alert(ServiceDown(shop, "web", "x", t0)), 12 * time.Minute, "Service back: web", "Down for 12 minutes"},
		{alert(ServiceDown(shop, "web", "x", t0)), 61 * time.Second, "Service back: web", "Down for 1 minute"},
		{alert(ServiceDown(shop, "web", "x", t0)), 119 * time.Minute, "Service back: web", "Down for 119 minutes"},
		{alert(DatabaseDown(3, "main", "x", t0)), 2 * time.Hour, "Database back: main", "Down for 2 hours"},
		{alert(DatabaseDown(3, "main", "x", t0)), 72 * time.Hour, "Database back: main", "Down for 3 days"},
		{alert(DiskHigh(82, 1, t0)), 3 * time.Hour, "Disk has room again", "Below 75% again after 3 hours"},
	} {
		title, text := Over(c.alert, t0.Add(c.after))
		if title != c.title || text != c.text {
			t.Errorf("after %s: %q, %q, want %q, %q", c.after, title, text, c.title, c.text)
		}
	}
	at := time.Date(2027, 3, 30, 0, 0, 0, 0, time.UTC)
	for _, stage := range []string{"30d", "expired"} {
		title, text := Renewed(alert(CertificateExpiring(4, "shop", stage, at, t0)), at)
		if title != "Certificate renewed: shop" || text != "Renewed until 30 Mar 2027" {
			t.Errorf("renewed from %s: %q, %q", stage, title, text)
		}
	}
}

func TestNamesAreCutByRune(t *testing.T) {
	long := strings.Repeat("ก", 150)
	got := Name(long)
	if utf8.RuneCountInString(got) != 100 || got != strings.Repeat("ก", 99)+"…" {
		t.Errorf("Name = %d runes", utf8.RuneCountInString(got))
	}
	if e := ServiceDown(ComposeRef{Project: long, Environment: "e", Compose: "c"}, long, "x", t0); !utf8.ValidString(e.Title) ||
		e.Title != "Service down: "+got || e.Place != got+" / e / c" {
		t.Errorf("event = %q, %q", e.Title, e.Place)
	}
	if got := Name("a\nb\r\nc"); got != "a b c" {
		t.Errorf("Name = %q", got)
	}
	if got := Name("🔥" + strings.Repeat("x", 99)); got != "🔥"+strings.Repeat("x", 99) {
		t.Errorf("a name of 100 characters was cut: %q", got)
	}
}

func TestPanelURL(t *testing.T) {
	for _, c := range [][3]string{
		{"", "443", ""}, {"p.example.com", "443", "https://p.example.com"}, {"p.example.com", "", "https://p.example.com"},
		{"p.example.com", "8443", "https://p.example.com:8443"},
	} {
		if got := PanelURL(c[0], c[1]); got != c[2] {
			t.Errorf("PanelURL(%q, %q) = %q, want %q", c[0], c[1], got, c[2])
		}
	}
}
