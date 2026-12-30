package httpapi

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"time"

	"relist-panel/internal/alerts"
	"relist-panel/internal/alerts/send"
	"relist-panel/internal/composes"
	"relist-panel/internal/databases"
	"relist-panel/internal/deployments"
	"relist-panel/internal/metrics"
	"relist-panel/internal/panelupdate"
	"relist-panel/internal/watch"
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
		f.Destination = alerts.Name(f.Destination)
		svc.Report(ctx, alerts.BackupFailed(f.DatabaseID, f.Database, f.Text(), f.Err, time.Now()))
	}
}

// newWatcher watches what must stay up, or answers nil when the Engine cannot
// list Containers (tests). databaseService may be nil.
func newWatcher(d Deps, svc *alerts.Service, deploying func(composeID int64) bool, databaseService *databases.Service, updateLocked func() bool) *watch.Watcher {
	docker, ok := d.Engine.(watch.Docker)
	if !ok {
		return nil
	}
	deps := watch.Deps{
		Docker: docker, Composes: watchedComposes(d.DB), Deploying: deploying,
		Disk: newestDisk(d.History), Certificates: watchedCertificates(d.DB),
		Suspended: func(ctx context.Context) bool { return updateLocked() || svc.Held(ctx) },
		Alerts:    svc,
	}
	if databaseService != nil {
		deps.Databases = func(ctx context.Context) ([]watch.Database, error) {
			all, err := databaseService.Watched(ctx)
			out := make([]watch.Database, len(all))
			for i, w := range all {
				out[i] = watch.Database(w)
			}
			return out, err
		}
	}
	return watch.New(deps)
}

// watchedComposes reads every Compose with the project name its Containers
// carry, which a rename never changes (ADR-0011).
func watchedComposes(db *sql.DB) func(context.Context) ([]watch.Compose, error) {
	return func(ctx context.Context) ([]watch.Compose, error) {
		rows, err := db.QueryContext(ctx, `
			SELECT c.id, c.project_slug, c.env_slug, c.name, c.identity_version, e.id, e.name, p.id, p.name
			FROM composes c JOIN environments e ON e.id = c.environment_id JOIN projects p ON p.id = e.project_id ORDER BY c.id`)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []watch.Compose
		for rows.Next() {
			var c composes.Compose
			var ref alerts.ComposeRef
			if err := rows.Scan(&c.ID, &c.ProjectSlug, &c.EnvSlug, &c.Name, &c.IdentityVersion,
				&ref.EnvironmentID, &ref.Environment, &ref.ProjectID, &ref.Project); err != nil {
				return nil, err
			}
			ref.ComposeID, ref.Compose = c.ID, c.Name
			out = append(out, watch.Compose{Ref: ref, Identity: c.DeployProjectName()})
		}
		return out, rows.Err()
	}
}

// watchedCertificates leaves out the keys: it is read every 30 seconds.
func watchedCertificates(db *sql.DB) func(context.Context) ([]watch.Certificate, error) {
	return func(ctx context.Context) ([]watch.Certificate, error) {
		rows, err := db.QueryContext(ctx, `SELECT id, name, not_after FROM certificates ORDER BY id`)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var out []watch.Certificate
		for rows.Next() {
			var c watch.Certificate
			var notAfter int64
			if err := rows.Scan(&c.ID, &c.Name, &notAfter); err != nil {
				return nil, err
			}
			c.NotAfter = time.Unix(notAfter, 0).UTC()
			out = append(out, c)
		}
		return out, rows.Err()
	}
}

// newestDisk reads the host sampler's newest sample. False means it has no
// disk reading; the fields are NaN then.
func newestDisk(history metrics.HostHistory) func() (watch.Disk, bool) {
	return func() (watch.Disk, bool) {
		if history == nil {
			return watch.Disk{}, false
		}
		samples := history.Window(1)
		if len(samples) == 0 {
			return watch.Disk{}, false
		}
		s := samples[len(samples)-1]
		if !(s.DiskTotalBytes > 0 && s.DiskFreeBytes >= 0) { // also false for NaN
			return watch.Disk{}, false
		}
		return watch.Disk{UsedPercent: (s.DiskTotalBytes - s.DiskFreeBytes) / s.DiskTotalBytes * 100, FreeBytes: s.DiskFreeBytes, At: s.At}, true
	}
}

// waitAll waits for each in turn.
type waitAll []panelupdate.ScanWaiter

func (w waitAll) WaitIdle(ctx context.Context) error {
	for _, each := range w {
		if err := each.WaitIdle(ctx); err != nil {
			return err
		}
	}
	return nil
}
