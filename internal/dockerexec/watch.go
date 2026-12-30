package dockerexec

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"relist-panel/internal/databases"
	"relist-panel/internal/watch"
)

// watchInspects is how many Containers are inspected at once.
const watchInspects = 8

// WatchedContainers reads, in any state, the Containers of the Compose
// projects project accepts, without one-offs, and the Databases'. One that went
// away after the list has no State; any other error fails the whole reading.
func (e *Engine) WatchedContainers(ctx context.Context, project func(string) bool) ([]watch.Container, error) {
	var listed []struct {
		ID     string            `json:"Id"`
		Names  []string          `json:"Names"`
		Labels map[string]string `json:"Labels"`
	}
	if err := e.do(ctx, http.MethodGet, "/containers/json?all=1", &listed); err != nil {
		return nil, err
	}
	var out []watch.Container
	for _, l := range listed {
		c := watch.Container{ID: l.ID, Project: l.Labels["com.docker.compose.project"], Service: l.Labels["com.docker.compose.service"]}
		if len(l.Names) > 0 {
			c.Name = strings.TrimPrefix(l.Names[0], "/")
		}
		// By name too: another Container could carry a Database's label.
		if id, err := strconv.ParseInt(l.Labels[databases.IDLabel], 10, 64); err == nil && c.Name == databases.ContainerName(id) {
			c.DatabaseID = id
		}
		oneOff := l.Labels["com.docker.compose.oneoff"] == "True"
		if c.DatabaseID != 0 || (c.Project != "" && !oneOff && project(c.Project)) {
			out = append(out, c)
		}
	}

	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	var wg sync.WaitGroup
	next := make(chan *watch.Container)
	for range min(watchInspects, len(out)) {
		wg.Go(func() {
			for c := range next {
				if err := e.inspectWatched(ctx, c); err != nil {
					cancel(err) // the first one counts, and ends the others
				}
			}
		})
	}
	for i := range out {
		next <- &out[i]
	}
	close(next)
	wg.Wait()
	if err := context.Cause(ctx); err != nil {
		return nil, err
	}
	return out, nil
}

func (e *Engine) inspectWatched(ctx context.Context, c *watch.Container) error {
	var inspected struct {
		RestartCount int
		State        struct {
			Status    string
			ExitCode  int
			OOMKilled bool
			StartedAt time.Time
			Health    *struct{ Status string }
		}
		HostConfig struct{ RestartPolicy struct{ Name string } }
	}
	err := e.do(ctx, http.MethodGet, "/containers/"+url.PathEscape(c.ID)+"/json", &inspected)
	var refused *engineError
	if errors.As(err, &refused) && refused.status == http.StatusNotFound {
		return nil
	}
	if err != nil {
		return err
	}
	c.State, c.ExitCode, c.OOMKilled = inspected.State.Status, inspected.State.ExitCode, inspected.State.OOMKilled
	c.RestartCount, c.RestartPolicy = inspected.RestartCount, inspected.HostConfig.RestartPolicy.Name
	c.StartedAt = inspected.State.StartedAt
	if inspected.State.Health != nil {
		c.Health = inspected.State.Health.Status
	}
	return nil
}
