package alerts

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"relist-panel/internal/alerts/send"
)

type api struct {
	*Service
	t      *testing.T
	mux    *http.ServeMux
	client *fakeClient
	now    time.Time
	bodies []string // every answer
}

func newAPI(t *testing.T) *api {
	a := &api{t: t, mux: http.NewServeMux(), client: &fakeClient{start: time.Now()}, now: t0}
	a.Service = New(Deps{Store: NewStore(openDB(t)), Client: a.client, Now: func() time.Time { return a.now }})
	a.RegisterRoutes(a.mux)
	return a
}

type object = map[string]any

func (a *api) call(method, path string, body any, want int) object {
	a.t.Helper()
	raw, err := json.Marshal(body)
	must(a.t, err)
	w := httptest.NewRecorder()
	a.mux.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(string(raw))))
	a.bodies = append(a.bodies, w.Body.String())
	if w.Code != want {
		a.t.Fatalf("%s %s = %d %s, want %d", method, path, w.Code, w.Body, want)
	}
	out := object{}
	if strings.HasPrefix(w.Body.String(), "[") {
		var list []any
		must(a.t, json.Unmarshal(w.Body.Bytes(), &list))
		return object{"list": list}
	}
	if w.Body.Len() > 0 {
		must(a.t, json.Unmarshal(w.Body.Bytes(), &out))
	}
	return out
}

const channelsPath = "/api/notification-channels"

func telegramInput(name, token string) object {
	return object{"name": name, "type": "telegram", "telegram": object{"botToken": token, "chatId": "-100123", "topicId": "7"}}
}

func webhookInput(name, url string, signed bool, secret string) object {
	return object{"name": name, "type": "webhook", "webhook": object{"url": url, "signed": signed, "signingSecret": secret}}
}

func (a *api) stored(name string) Channel {
	a.t.Helper()
	list, err := a.d.Store.Channels(context.Background())
	must(a.t, err)
	for _, c := range list {
		if c.Name == name {
			return c
		}
	}
	a.t.Fatalf("no channel %q in %v", name, list)
	return Channel{}
}

func everyKind() []any {
	var out []any
	for _, k := range AllKinds() {
		out = append(out, string(k))
	}
	return out
}

func TestChannelLifecycle(t *testing.T) {
	a := newAPI(t)
	if got := a.call("GET", channelsPath, nil, 200)["list"].([]any); len(got) != 0 {
		t.Fatalf("list = %v, want []", got)
	}
	got := a.call("POST", channelsPath, telegramInput("Ops", "123:SECRETtoken"), 201)
	want := object{"id": got["id"], "name": "Ops", "type": "telegram", "kinds": everyKind(),
		"telegram": object{"chatId": "-100123", "topicId": "7"}, "host": "", "signed": false,
		"lastTestAt": nil, "lastTestOk": false, "lastTestError": "", "lastDelivery": nil}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("created = %v\nwant %v", got, want)
	}
	got = a.call("POST", channelsPath, object{"name": "Chat", "type": "discord", "discord": object{"url": "https://discord.com/api/webhooks/1/SECRETpath"}}, 201)
	if got["host"] != "discord.com" || got["telegram"] != nil {
		t.Errorf("discord = %v", got)
	}
	got = a.call("POST", channelsPath, webhookInput("Hook", "https://hook.example:8443/SECRETpath?key=SECRETkey", true, "SECRETsign"), 201)
	if got["host"] != "hook.example:8443" || got["signed"] != true {
		t.Errorf("webhook = %v", got)
	}
	path := fmt.Sprintf("%s/%v", channelsPath, got["id"])
	got = a.call("PUT", path, webhookInput(" Hook 2 ", "https://other.example/SECRETpath", true, ""), 200)
	if got["name"] != "Hook 2" || got["host"] != "other.example" || got["signed"] != true {
		t.Errorf("edited = %v", got)
	}
	var names []any
	for _, c := range a.call("GET", channelsPath, nil, 200)["list"].([]any) {
		names = append(names, c.(object)["name"])
	}
	if !reflect.DeepEqual(names, []any{"Chat", "Hook 2", "Ops"}) {
		t.Errorf("names = %v", names)
	}
	a.call("DELETE", path, nil, 204)
	for _, c := range []struct{ method, path string }{{"PUT", path}, {"DELETE", path}, {"POST", path + "/test"}, {"PUT", path + "/kinds"}} {
		a.call(c.method, c.path, object{"kind": "disk_high", "on": true}, 404)
	}
	for _, body := range a.bodies {
		if strings.Contains(body, "SECRET") {
			t.Errorf("an answer holds a secret: %s", body)
		}
	}
}

func TestEditWithBlankSecretKeepsIt(t *testing.T) {
	a := newAPI(t)
	path := func(c object) string { return fmt.Sprintf("%s/%v", channelsPath, c["id"]) }
	ops := path(a.call("POST", channelsPath, telegramInput("Ops", "123:abc"), 201))
	a.call("PUT", ops, object{"name": "Ops", "type": "telegram", "telegram": object{"botToken": "", "chatId": "@ops", "topicId": ""}}, 200)
	if c := a.stored("Ops"); c.Secret != "123:abc" || c.ChatID != "@ops" || c.TopicID != "" {
		t.Errorf("stored = %+v", c)
	}
	hook := path(a.call("POST", channelsPath, webhookInput("Hook", "https://hook.example/x", true, "s1"), 201))
	for _, step := range []struct {
		signed bool
		secret string
		want   string
	}{{true, "", "s1"}, {true, "s2", "s2"}, {false, "", ""}} {
		a.call("PUT", hook, webhookInput("Hook", "", step.signed, step.secret), 200)
		if c := a.stored("Hook"); c.Secret != "https://hook.example/x" || c.Host != "hook.example" || c.SigningSecret != step.want {
			t.Errorf("signed %v, secret %q: stored = %+v", step.signed, step.secret, c)
		}
	}
	if got := a.call("PUT", hook, webhookInput("Hook", "", true, ""), 422); got["field"] != "signingSecret" {
		t.Errorf("signing without a secret: %v", got)
	}
}

func TestInvalidInput(t *testing.T) {
	a := newAPI(t)
	for _, c := range []struct {
		body  object
		field string
	}{
		{telegramInput(" ", "1:a"), "name"},
		{telegramInput("a", ""), "botToken"},
		{object{"name": "a", "type": "telegram", "telegram": object{"botToken": "1:a", "chatId": "x y"}}, "chatId"},
		{object{"name": "a", "type": "telegram"}, "botToken"},
		{object{"name": "a", "type": "discord", "discord": object{"url": "https://hook.example/x"}}, "url"},
		{webhookInput("a", "", false, ""), "url"},
		{object{"name": "a", "type": "line"}, "type"},
	} {
		if got := a.call("POST", channelsPath, c.body, 422); got["field"] != c.field || got["error"] == "" {
			t.Errorf("%v: %v, want field %s", c.body, got, c.field)
		}
	}
	a.call("POST", channelsPath, "text", 400)
	a.call("PUT", channelsPath+"/x", telegramInput("a", "1:a"), 400)
}

func TestPastedSecretIsTrimmed(t *testing.T) {
	a := newAPI(t)
	a.call("POST", channelsPath, telegramInput("Ops", " 123:abc\n"), 201)
	a.call("POST", channelsPath, webhookInput("Hook", "\thttps://hook.example/x\r\n", true, " s1\n"), 201)
	if c := a.stored("Ops"); c.Secret != "123:abc" {
		t.Errorf("token = %q", c.Secret)
	}
	if c := a.stored("Hook"); c.Secret != "https://hook.example/x" || c.SigningSecret != "s1" {
		t.Errorf("hook = %q, %q", c.Secret, c.SigningSecret)
	}
}

func TestTypeCannotChange(t *testing.T) {
	a := newAPI(t)
	c := a.call("POST", channelsPath, telegramInput("Ops", "1:a"), 201)
	if got := a.call("PUT", fmt.Sprintf("%s/%v", channelsPath, c["id"]), webhookInput("Ops", "https://hook.example/x", false, ""), 422); got["field"] != "type" {
		t.Errorf("answer = %v", got)
	}
}

func TestDuplicateName(t *testing.T) {
	a := newAPI(t)
	a.call("POST", channelsPath, telegramInput("Ops", "1:a"), 201)
	other := a.call("POST", channelsPath, telegramInput("Other", "1:a"), 201)
	for _, got := range []object{
		a.call("POST", channelsPath, telegramInput("Ops", "1:a"), 409),
		a.call("PUT", fmt.Sprintf("%s/%v", channelsPath, other["id"]), telegramInput("Ops", ""), 409),
	} {
		if got["field"] != "name" || got["error"] != "a Notification channel with this name already exists" {
			t.Errorf("answer = %v", got)
		}
	}
}

func TestKindsRoute(t *testing.T) {
	a := newAPI(t)
	c := a.call("POST", channelsPath, telegramInput("Ops", "1:a"), 201)
	path := fmt.Sprintf("%s/%v/kinds", channelsPath, c["id"])
	left := everyKind()
	for len(left) > 1 {
		got := a.call("PUT", path, object{"kind": left[0], "on": false}, 200)
		if left = left[1:]; !reflect.DeepEqual(got["kinds"], left) || got["name"] != "Ops" {
			t.Fatalf("answer = %v, want kinds %v", got, left)
		}
	}
	if got := a.call("PUT", path, object{"kind": left[0], "on": false}, 409); got["error"] != "Ops needs at least one alert" {
		t.Errorf("the last one: %v", got)
	}
	if got := a.call("PUT", path, object{"kind": "disk_high", "on": true}, 200); !reflect.DeepEqual(got["kinds"], []any{"disk_high", "certificate_expiring"}) {
		t.Errorf("ticked = %v", got["kinds"])
	}
	if got := a.call("PUT", path, object{"kind": "meteor", "on": true}, 422); got["field"] != "kind" {
		t.Errorf("unknown kind: %v", got)
	}
	a.call("PUT", path, object{"kind": "disk_high"}, 400) // on is not guessed
}

func TestSendTestStoresAFailure(t *testing.T) {
	a := newAPI(t)
	c := a.call("POST", channelsPath, telegramInput("Ops", "1:a"), 201)
	path := fmt.Sprintf("%s/%v/test", channelsPath, c["id"])
	a.client.say(refuse(&send.Error{Msg: "401 Unauthorized"}))
	if got := a.call("POST", path, nil, 200); got["lastTestOk"] != false || got["lastTestError"] != "401 Unauthorized" || got["lastTestAt"] != "2026-12-30T14:02:00Z" {
		t.Errorf("failed test = %v", got)
	}
	a.client.say(nil)
	if got := a.call("POST", path, nil, 200); got["lastTestOk"] != true || got["lastTestError"] != "" {
		t.Errorf("good test = %v", got)
	}
}

func TestAlertsPage(t *testing.T) {
	a := newAPI(t)
	if got := a.call("GET", "/api/alerts", nil, 200); !reflect.DeepEqual(got, object{"items": []any{}, "more": false}) {
		t.Fatalf("empty = %v", got)
	}
	ops := addChannel(t, a.d.Store, "ops")
	must(t, a.Raise(t.Context(), DiskHigh(90, 1, t0)))
	must(t, a.Raise(t.Context(), ServiceDown(shop, "web", "Stopped", t0)))
	must(t, a.Raise(t.Context(), BackupFailed(3, "main", "failed", "boom", t0)))
	must(t, a.d.Store.MarkFailed(t.Context(), []int64{2}, "401 Unauthorized", t0))
	a.now = t0.Add(5 * time.Minute)
	must(t, a.End(t.Context(), 1, "Disk has room again", "x"))
	ids := func(got object) (out []float64) {
		for _, i := range got["items"].([]any) {
			out = append(out, i.(object)["id"].(float64))
		}
		return out
	}
	all := a.call("GET", "/api/alerts", nil, 200)
	if !slices.Equal(ids(all), []float64{3, 2, 1}) || all["more"] != false {
		t.Fatalf("all = %v", all)
	}
	items := all["items"].([]any)
	service := object{"id": 2.0, "kind": "service_down", "lasting": true, "stage": "", "title": "Service down: web", "place": "my-saas / production / shop",
		"text": "Stopped", "detail": "", "path": "/projects/1/env/2/compose/3/monitor", "since": "2026-12-30T14:02:00Z", "openedAt": "2026-12-30T14:02:00Z",
		"closedAt": nil, "closeReason": "", "notifications": []any{object{"channelId": float64(ops.ID), "channelName": "ops", "change": "opened",
			"status": "failed", "error": "401 Unauthorized", "createdAt": "2026-12-30T14:02:00Z", "finishedAt": "2026-12-30T14:02:00Z"}}}
	if !reflect.DeepEqual(items[1], any(service)) {
		t.Errorf("item = %v\nwant %v", items[1], service)
	}
	if items[0].(object)["detail"] != "boom" {
		t.Errorf("the page does not show the detail: %v", items[0])
	}
	disk := items[2].(object)
	if disk["closedAt"] != "2026-12-30T14:07:00Z" || disk["closeReason"] != "ended" || len(disk["notifications"].([]any)) != 2 {
		t.Errorf("ended = %v", disk)
	}
	if got := ids(a.call("GET", "/api/alerts?state=open", nil, 200)); !slices.Equal(got, []float64{2}) {
		t.Errorf("open = %v, want only the lasting one", got)
	}
	page := a.call("GET", "/api/alerts?limit=2", nil, 200)
	if !slices.Equal(ids(page), []float64{3, 2}) || page["more"] != true {
		t.Errorf("limit=2: %v", page)
	}
	page = a.call("GET", "/api/alerts?limit=2&before=2", nil, 200)
	if !slices.Equal(ids(page), []float64{1}) || page["more"] != false {
		t.Errorf("before=2: %v", page)
	}
	for range 250 {
		must(t, a.Raise(t.Context(), failed(1)))
	}
	for query, want := range map[string]int{"": 50, "?limit=500": 200} {
		if got := len(ids(a.call("GET", "/api/alerts"+query, nil, 200))); got != want {
			t.Errorf("%q answers %d, want %d", query, got, want)
		}
	}
	for _, query := range []string{"?limit=0", "?limit=x", "?before=x", "?state=old"} {
		a.call("GET", "/api/alerts"+query, nil, 400)
	}
}

func TestSummaryFailing(t *testing.T) {
	a := newAPI(t)
	ctx := t.Context()
	want := func(open float64, failing ...any) {
		t.Helper()
		if failing == nil {
			failing = []any{}
		}
		if got := a.call("GET", "/api/alerts/summary", nil, 200); !reflect.DeepEqual(got, object{"open": open, "failing": failing}) {
			t.Errorf("summary = %v, want %v open and %v", got, open, failing)
		}
	}
	want(0)
	ops := addChannel(t, a.d.Store, "ops")
	broken := object{"id": float64(ops.ID), "name": "ops", "error": "401 Unauthorized"}
	must(t, a.Raise(ctx, DiskHigh(90, 1, t0)))
	must(t, a.Raise(ctx, failed(1)))
	want(1)
	must(t, a.d.Store.MarkFailed(ctx, []int64{1}, "401 Unauthorized", t0))
	want(1, broken)
	must(t, a.d.Store.MarkSent(ctx, []int64{2}, t0))
	want(1)
	must(t, a.Raise(ctx, failed(2)))
	must(t, a.d.Store.MarkFailed(ctx, []int64{3}, "401 Unauthorized", t0))
	want(1, broken)
	a.now = t0.Add(time.Minute)
	a.client.say(refuse(&send.Error{Msg: "x"}))
	a.call("POST", fmt.Sprintf("%s/%d/test", channelsPath, ops.ID), nil, 200)
	want(1, broken)
	a.client.say(nil)
	test := func() { a.call("POST", fmt.Sprintf("%s/%d/test", channelsPath, ops.ID), nil, 200) }
	test()
	want(1)
	// Nobody knows whether new settings work, until a test or a message does.
	ops.SigningSecret = "new"
	must(t, a.d.Store.UpdateChannel(ctx, ops, a.now))
	want(1, broken)
	test()
	want(1)
	a.now = t0.Add(2 * time.Minute)
	must(t, a.Raise(ctx, failed(3)))
	must(t, a.d.Store.MarkFailed(ctx, []int64{4}, "401 Unauthorized", a.now))
	want(1, broken)
}
