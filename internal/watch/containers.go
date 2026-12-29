package watch

import (
	"cmp"
	"context"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"

	"relist-panel/internal/alerts"
)

// known is what the panel itself knows at one moment.
type known struct {
	composes  map[int64]Compose
	deploying map[int64]bool
	databases map[int64]Database // nil without Databases
}

func (p *pass) known(ctx context.Context) (known, bool) {
	k := known{composes: map[int64]Compose{}, deploying: map[int64]bool{}}
	composes, err := p.d.Composes(ctx)
	if p.failed(ctx, "the Composes", err) {
		return k, false
	}
	for _, c := range composes {
		k.composes[c.Ref.ComposeID] = c
		k.deploying[c.Ref.ComposeID] = p.d.Deploying(c.Ref.ComposeID)
	}
	if p.d.Databases == nil {
		return k, true
	}
	databases, err := p.d.Databases(ctx)
	if p.failed(ctx, "the Databases", err) {
		return k, false
	}
	k.databases = map[int64]Database{}
	for _, d := range databases {
		k.databases[d.ID] = d
	}
	return k, true
}

// containers looks at the Services and the Databases. It asks what the panel
// is working on before it reads Docker and again after: what was deployed or
// started in between would look like something that went away.
func (p *pass) containers(ctx context.Context) {
	before, ok := p.known(ctx)
	if !ok {
		return
	}
	projects := make(map[string]int64, len(before.composes))
	for id, c := range before.composes {
		projects[c.Identity] = id
	}
	reading, cancel := context.WithTimeout(ctx, dockerWait)
	defer cancel()
	listed, err := p.d.Docker.WatchedContainers(reading, func(project string) bool { _, ok := projects[project]; return ok })
	if p.failed(ctx, "the Containers", err) {
		return
	}
	after, ok := p.known(ctx)
	if !ok || p.d.Suspended(ctx) {
		return
	}

	services, databases := map[service][]Container{}, map[int64][]Container{}
	for _, c := range listed {
		if c.DatabaseID != 0 {
			databases[c.DatabaseID] = append(databases[c.DatabaseID], c)
		} else if id, ok := projects[c.Project]; ok && c.Service != "" {
			s := service{id, c.Service}
			services[s] = append(services[s], c)
		}
	}
	remembered := p.restarts
	p.restarts = map[string]*restarts{}
	judge := func(containers []Container) (verdict, string) { return p.judge(containers, remembered) }

	settled := func(id int64) bool {
		_, was := before.composes[id]
		_, is := after.composes[id]
		return was && is && !before.deploying[id] && !after.deploying[id]
	}
	for _, s := range sorted(services) {
		if !settled(s.compose) {
			continue
		}
		v, text := judge(services[s])
		p.settle(ctx, alerts.ServiceSubject(s.compose, s.name), v, func(since time.Time) alerts.Event {
			return alerts.ServiceDown(after.composes[s.compose].Ref, s.name, text, since)
		})
	}
	settledDatabase := func(id int64) bool {
		was, is := before.databases[id], after.databases[id]
		return !was.Busy && !is.Busy && was.Wanted == is.Wanted
	}
	for _, id := range slices.Sorted(maps.Keys(after.databases)) {
		if d := after.databases[id]; d.Wanted && settledDatabase(id) {
			v, text := down, "Its container is missing"
			if len(databases[id]) > 0 {
				v, text = judge(databases[id])
			}
			p.settle(ctx, alerts.DatabaseSubject(id), v, func(since time.Time) alerts.Event {
				return alerts.DatabaseDown(id, d.Name, text, since)
			})
		}
	}

	// What is gone did not recover, and whoever stopped or deleted it knows.
	drop := func(a alerts.Alert, reason string) { p.wrote(ctx, a.Subject, p.d.Alerts.Drop(ctx, a.ID, reason)) }
	for _, a := range p.open {
		switch a.Kind {
		case alerts.KindServiceDown:
			s := serviceOf(a.Subject)
			if _, exists := after.composes[s.compose]; !exists {
				drop(a, "deleted")
			} else if settled(s.compose) && len(services[s]) == 0 {
				drop(a, "stopped")
			}
		case alerts.KindDatabaseDown:
			id := databaseOf(a.Subject)
			if after.databases == nil {
				continue
			}
			if d, exists := after.databases[id]; !exists {
				drop(a, "deleted")
			} else if !d.Wanted && settledDatabase(id) {
				drop(a, "stopped")
			}
		}
	}
}

// judge says what the Containers of one Service, or the one of a Database,
// mean together: one that is down is enough.
func (p *pass) judge(containers []Container, remembered map[string]*restarts) (verdict, string) {
	slices.SortFunc(containers, func(a, b Container) int { return strings.Compare(a.Name, b.Name) })
	read, downs, unsettled, first := 0, 0, false, ""
	for _, c := range containers {
		if c.State == "" { // gone before it could be read
			continue
		}
		r := remembered[c.ID]
		if r == nil {
			r = &restarts{}
		}
		p.restarts[c.ID] = r
		read++
		switch v, text := r.judge(c, p.now); v {
		case down:
			if downs++; downs == 1 {
				first = text
			}
		case neither:
			unsettled = true
		}
	}
	switch {
	case downs > 0 && read > 1:
		return down, fmt.Sprintf("%d of %d Containers: %s", downs, read, first)
	case downs > 0:
		return down, first
	case unsettled || read == 0:
		return neither, ""
	}
	return fine, ""
}

type service struct {
	compose int64
	name    string
}

func sorted(services map[service][]Container) []service {
	return slices.SortedFunc(maps.Keys(services), func(a, b service) int {
		return cmp.Or(cmp.Compare(a.compose, b.compose), strings.Compare(a.name, b.name))
	})
}

// serviceOf and databaseOf read back the subjects of package alerts.
func serviceOf(subject string) service {
	id, name, _ := strings.Cut(strings.TrimPrefix(subject, "service:"), ":")
	compose, _ := strconv.ParseInt(id, 10, 64)
	return service{compose, name}
}

func databaseOf(subject string) int64 {
	id, _ := strconv.ParseInt(strings.TrimPrefix(subject, "database:"), 10, 64)
	return id
}
