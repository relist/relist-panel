package httpapi

import (
	"context"

	"relist-panel/internal/alerts"
	"relist-panel/internal/alerts/send"
)

// newAlertService joins Alerts to the panel. What knows of a problem calls it
// through the hooks of its own Deps, so no producer imports alerts (ADR-0056).
func newAlertService(d Deps, migrationLocked func(context.Context) (bool, error), updateLocked func() bool) *alerts.Service {
	return alerts.New(alerts.Deps{
		Store: alerts.NewStore(d.DB), Client: send.New(), PanelURL: alerts.PanelURL(d.PanelDomain, d.HTTPSPort),
		MigrationLocked: migrationLocked, UpdateLocked: updateLocked,
	})
}
