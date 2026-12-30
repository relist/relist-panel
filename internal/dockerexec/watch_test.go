package dockerexec_test

import (
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"relist-panel/internal/dockerexec"
	"relist-panel/internal/watch"
)

const watchedList = `[
	{"Id":"a","Names":["/shop-web-1"],"Labels":{"com.docker.compose.service":"web","com.docker.compose.project":"relist-c3","com.docker.compose.oneoff":"False"}},
	{"Id":"b","Names":["/shop-web-run-1"],"Labels":{"com.docker.compose.service":"web","com.docker.compose.project":"relist-c3","com.docker.compose.oneoff":"True"}},
	{"Id":"c","Names":["/other-1"],"Labels":{"com.docker.compose.service":"x","com.docker.compose.project":"other"}},
	{"Id":"d","Names":["/relist-db-7"],"Labels":{"relist.database.id":"7"}},
	{"Id":"e","Names":["/helper"],"Labels":{"relist.database.id":"7"}},
	{"Id":"f","Names":["/traefik"],"Labels":null},
	{"Id":"g","Names":["/shop-api-1"],"Labels":{"com.docker.compose.service":"api","com.docker.compose.project":"relist-c3","com.docker.compose.oneoff":"False"}}
]`

func TestWatchedContainers(t *testing.T) {
	var made requests
	engine := dockerexec.NewEngine(newFakeDaemon(t, http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		made.add(req)
		switch req.URL.Path {
		case "/containers/json":
			fmt.Fprint(w, watchedList)
		case "/containers/a/json":
			fmt.Fprint(w, `{"RestartCount":4,"State":{"Status":"exited","ExitCode":137,"OOMKilled":true,"StartedAt":"2026-11-04T01:02:03.5Z","Health":{"Status":"unhealthy"}},
				"HostConfig":{"RestartPolicy":{"Name":"unless-stopped"}}}`)
		case "/containers/d/json":
			fmt.Fprint(w, `{"State":{"Status":"running","StartedAt":"0001-01-01T00:00:00Z"},"HostConfig":{"RestartPolicy":{"Name":"no"}}}`)
		default: // g went away after the list
			http.Error(w, `{"message":"No such container"}`, http.StatusNotFound)
		}
	})))
	got, err := engine.WatchedContainers(t.Context(), func(p string) bool { return p == "relist-c3" })
	if err != nil {
		t.Fatal(err)
	}
	want := []watch.Container{
		{ID: "a", Name: "shop-web-1", Project: "relist-c3", Service: "web", State: "exited", Health: "unhealthy", RestartPolicy: "unless-stopped", ExitCode: 137, RestartCount: 4, OOMKilled: true,
			StartedAt: time.Date(2026, 11, 4, 1, 2, 3, 5e8, time.UTC)},
		{ID: "d", Name: "relist-db-7", DatabaseID: 7, State: "running", RestartPolicy: "no"},
		{ID: "g", Name: "shop-api-1", Project: "relist-c3", Service: "api"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("containers = %+v\nwant %+v", got, want)
	}
	all := made.all()
	if len(all) != 4 || all[0] != "GET /containers/json?all=1" {
		t.Errorf("requests = %v", all)
	}
}

func TestWatchedContainersInspectsEightAtOnce(t *testing.T) {
	var now, most atomic.Int32
	var list []string
	for i := range 30 {
		list = append(list, fmt.Sprintf(`{"Id":"c%d","Names":["/c"],"Labels":{"com.docker.compose.service":"s%d","com.docker.compose.project":"p"}}`, i, i))
	}
	engine := dockerexec.NewEngine(newFakeDaemon(t, http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.URL.Path == "/containers/json" {
			fmt.Fprintf(w, "[%s]", strings.Join(list, ","))
			return
		}
		n := now.Add(1)
		defer now.Add(-1)
		for old := most.Load(); n > old && !most.CompareAndSwap(old, n); old = most.Load() {
		}
		time.Sleep(20 * time.Millisecond)
		fmt.Fprint(w, `{"State":{"Status":"running"}}`)
	})))
	got, err := engine.WatchedContainers(t.Context(), func(string) bool { return true })
	if err != nil || len(got) != 30 || most.Load() != 8 {
		t.Fatalf("%d containers, %d at once, %v; want 30, 8", len(got), most.Load(), err)
	}
	for i, c := range got {
		if c.Service != fmt.Sprintf("s%d", i) || c.State != "running" {
			t.Fatalf("container %d = %+v", i, c)
		}
	}
}

func TestWatchedContainersFailsAsAWhole(t *testing.T) {
	for _, broken := range []string{"/containers/json", "/containers/a/json"} {
		engine := dockerexec.NewEngine(newFakeDaemon(t, http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			switch req.URL.Path {
			case broken:
				http.Error(w, `{"message":"no space left"}`, http.StatusInternalServerError)
			case "/containers/json":
				fmt.Fprint(w, watchedList)
			default:
				fmt.Fprint(w, `{"State":{"Status":"running"}}`)
			}
		})))
		got, err := engine.WatchedContainers(t.Context(), func(string) bool { return true })
		if err == nil || got != nil {
			t.Errorf("%s: %v, %v; want only an error", broken, got, err)
		}
	}
}
