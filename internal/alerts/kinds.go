// Package alerts records the problems the panel notices and sends them to the
// Admins (ADR-0056). It owns the Alerts, the Notification channels and the
// outbox between them. Producers and the watcher hand it Events; the clients
// that talk to Telegram, Discord and webhooks are in alerts/send.
package alerts

import "slices"

// Kind is what an Alert is about.
type Kind string

const (
	KindDeploymentFailed      Kind = "deployment_failed"
	KindBackupFailed          Kind = "backup_failed"
	KindCriticalVulnerability Kind = "critical_vulnerability"
	KindPanelUpdate           Kind = "panel_update"
	KindServiceDown           Kind = "service_down"
	KindDatabaseDown          Kind = "database_down"
	KindDiskHigh              Kind = "disk_high"
	KindCertificateExpiring   Kind = "certificate_expiring"
)

// AllKinds is every kind, one-off ones first, in the order the panel lists
// them.
func AllKinds() []Kind {
	return []Kind{
		KindDeploymentFailed, KindBackupFailed, KindCriticalVulnerability, KindPanelUpdate,
		KindServiceDown, KindDatabaseDown, KindDiskHigh, KindCertificateExpiring,
	}
}

// Valid reports whether k is one of AllKinds.
func (k Kind) Valid() bool { return slices.Contains(AllKinds(), k) }

// Lasting reports whether an Alert of this kind stays open until its problem
// ends. The others are only a moment.
func (k Kind) Lasting() bool {
	switch k {
	case KindServiceDown, KindDatabaseDown, KindDiskHigh, KindCertificateExpiring:
		return true
	}
	return false
}
