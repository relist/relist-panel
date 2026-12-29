package httpapi

import (
	"context"
	"database/sql"
	"errors"
	"relist-panel/internal/backupdest"

	"relist-panel/internal/databases"
	"relist-panel/internal/directaccess"
	"relist-panel/internal/imageref"
)

// newDatabaseService builds the panel's Databases (ADR-0039). Nil without a
// Docker host for them. locked is the Migration lock; a lock it cannot read
// counts as held, as the Registry's gate does. updateLocked is the Panel
// update lock, read when a Backup or restore starts.
func newDatabaseService(db *sql.DB, d Deps, dataDir string, locked func(ctx context.Context) (bool, error), updateLocked func() bool, destinations backupdest.Opener, direct databases.DirectAccessCloser, scheduleFailed func(context.Context, databases.ScheduleFailure)) *databases.Service {
	if d.DatabaseHost == nil {
		return nil
	}
	return databases.New(databases.Deps{
		Store:        databases.NewStore(db),
		Host:         d.DatabaseHost,
		DataDir:      dataDir,
		Destinations: destinations,
		DirectAccess: direct,
		UpdateLocked: updateLocked,
		Locked: func(ctx context.Context) bool {
			l, err := locked(ctx)
			return l || err != nil
		},
		OnScheduleFailed: scheduleFailed,
	})
}

// ownDatabases marks every Database's volume and image as the Databases', so
// the Docker page never offers them to a cleanup.
func ownDatabases(ctx context.Context, svc *databases.Service, images, volumes map[string]string) error {
	views, err := svc.List(ctx)
	if err != nil {
		return err
	}
	for _, v := range views {
		if v.Deleted { // a tombstone has no volume, and its image is the Admin's to clean
			continue
		}
		volumes[v.Volume] = databases.OwnerName
		for _, prev := range v.PreviousVolumes {
			volumes[prev] = databases.OwnerName
		}
		if e, ok := databases.Engines[v.Engine]; ok {
			for _, ref := range imageref.Pinned(e.Image(v.Version)) {
				images[ref] = databases.OwnerName
			}
		}
	}
	return nil
}

// databaseVolumes is the Migration manifest's source of Database volumes.
// Nil without Databases.
func databaseVolumes(svc *databases.Service) func(ctx context.Context) ([]string, error) {
	if svc == nil {
		return nil
	}
	return svc.Volumes
}

// beforeDeploy runs the Registry's start, then the wanted Databases', before a
// Migration's Deployments: an app that needs a Database finds it up. Both run
// even when the first fails, and their errors join. Nil when there is neither.
func beforeDeploy(registryStart func(context.Context) error, svc *databases.Service) func(context.Context) error {
	if registryStart == nil && svc == nil {
		return nil
	}
	return func(ctx context.Context) error {
		var errs []error
		if registryStart != nil {
			errs = append(errs, registryStart(ctx))
		}
		if svc != nil {
			errs = append(errs, svc.StartWanted(ctx))
		}
		return errors.Join(errs...)
	}
}

// lateTargets resolves its Targets when first used: the Database service and
// the Direct access service need each other, and one is built first.
type lateTargets func() directaccess.Targets

func (l lateTargets) Resolve(ctx context.Context, kind string, id int64) (directaccess.Endpoint, error) {
	return l().Resolve(ctx, kind, id)
}

// newDirectAccessService builds Direct access (ADR-0041). locked is the
// Migration lock, read as for Databases: a lock it cannot read counts as held.
func newDirectAccessService(db *sql.DB, d Deps, locked func(ctx context.Context) (bool, error), targets func() directaccess.Targets) *directaccess.Service {
	return directaccess.New(directaccess.Deps{
		Store:   directaccess.NewStore(db),
		Host:    d.DirectAccessHost,
		Targets: lateTargets(targets),
		Locked: func(ctx context.Context) bool {
			l, err := locked(ctx)
			return l || err != nil
		},
	})
}
