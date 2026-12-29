package httpapi

import (
	"context"
	"errors"
	"log"
	"time"

	"relist-panel/internal/alerts"
	"relist-panel/internal/alerts/send"
	"relist-panel/internal/databases"
	"relist-panel/internal/deployments"
)

// newAlertService joins Alerts to the panel. What knows of a problem calls it
// through the hooks of its own Deps, so no producer imports alerts (ADR-0056).
func newAlertService(d Deps, migrationLocked func(context.Context) (bool, error), updateLocked func() bool) *alerts.Service {
	return alerts.New(alerts.Deps{
		Store: alerts.NewStore(d.DB), Client: send.New(), PanelURL: alerts.PanelURL(d.PanelDomain, d.HTTPSPort),
		MigrationLocked: migrationLocked, UpdateLocked: updateLocked,
	})
}

// reportDeployment is the Deployment queue's OnFailed.
func reportDeployment(d Deps, svc *alerts.Service) func(context.Context, deployments.Deployment) {
	store := alerts.NewStore(d.DB)
	return func(ctx context.Context, f deployments.Deployment) {
		ref, err := store.ComposeRef(ctx, f.ComposeID)
		if errors.Is(err, alerts.ErrNotFound) {
			return // deleted meanwhile
		}
		if err != nil {
			log.Printf("alerts: name compose %d: %v", f.ComposeID, err)
			return
		}
		svc.Report(ctx, alerts.DeploymentFailed(ref, f.Number, f.FailedStep, f.Reason, *f.FinishedAt))
	}
}

// reportSchedule is the Databases' OnScheduleFailed.
func reportSchedule(svc *alerts.Service) func(context.Context, databases.ScheduleFailure) {
	return func(ctx context.Context, f databases.ScheduleFailure) {
		svc.Report(ctx, alerts.BackupFailed(f.DatabaseID, f.Database, f.Text(), f.Err, time.Now()))
	}
}
