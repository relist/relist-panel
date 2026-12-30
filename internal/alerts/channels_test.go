package alerts

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"
)

func TestNewChannelGetsEveryKind(t *testing.T) {
	s := NewStore(openDB(t))
	c, err := s.CreateChannel(context.Background(), Channel{
		Name: "Ops", Type: TypeTelegram, ChatID: "-100", TopicID: "7", Secret: "1:abc", Kinds: []Kind{KindDiskHigh},
	}, t0)
	must(t, err)
	if !slices.Equal(c.Kinds, AllKinds()) || len(c.Kinds) != 8 {
		t.Fatalf("kinds = %v, want all eight", c.Kinds)
	}
	got, err := s.Channel(context.Background(), c.ID)
	must(t, err)
	if got.Name != "Ops" || got.Type != TypeTelegram || got.ChatID != "-100" || got.TopicID != "7" || got.Secret != "1:abc" {
		t.Fatalf("channel = %+v", got)
	}
	if got.LastTestAt != nil || got.LastDelivery != nil {
		t.Fatalf("a new channel has a test or a delivery: %+v", got)
	}
}

func TestSetKindOffAndOn(t *testing.T) {
	ctx, s := context.Background(), NewStore(openDB(t))
	c := addChannel(t, s, "Ops")
	for range 2 {
		must(t, s.SetKind(ctx, c.ID, KindBackupFailed, false, t0))
		got, err := s.Channel(ctx, c.ID)
		must(t, err)
		if len(got.Kinds) != 7 || slices.Contains(got.Kinds, KindBackupFailed) {
			t.Fatalf("after off: %v", got.Kinds)
		}
	}
	for range 2 {
		must(t, s.SetKind(ctx, c.ID, KindBackupFailed, true, t0))
		got, err := s.Channel(ctx, c.ID)
		must(t, err)
		if !slices.Equal(got.Kinds, AllKinds()) {
			t.Fatalf("after on: %v, want AllKinds' order", got.Kinds)
		}
	}
}

func TestSetKindRefusesTheLastOne(t *testing.T) {
	ctx, s := context.Background(), NewStore(openDB(t))
	c := addChannel(t, s, "Ops")
	all := AllKinds()
	for _, k := range all[1:] {
		must(t, s.SetKind(ctx, c.ID, k, false, t0))
	}
	if err := s.SetKind(ctx, c.ID, all[0], false, t0); !errors.Is(err, ErrLastKind) {
		t.Fatalf("err = %v, want ErrLastKind", err)
	}
	got, err := s.Channel(ctx, c.ID)
	must(t, err)
	if !slices.Equal(got.Kinds, all[:1]) {
		t.Fatalf("kinds = %v", got.Kinds)
	}
	// Taking away one it does not have is no change, not a refusal.
	must(t, s.SetKind(ctx, c.ID, all[1], false, t0))
}

func TestTwoTicksAtOnceBothHold(t *testing.T) {
	ctx, s := context.Background(), NewStore(openDB(t))
	c := addChannel(t, s, "Ops")
	var wg sync.WaitGroup
	for _, k := range []Kind{KindDiskHigh, KindServiceDown} {
		wg.Go(func() {
			if err := s.SetKind(ctx, c.ID, k, false, t0); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	got, err := s.Channel(ctx, c.ID)
	must(t, err)
	if len(got.Kinds) != 6 {
		t.Fatalf("kinds = %v, want 6", got.Kinds)
	}
}

func TestUpdateLeavesKindsAlone(t *testing.T) {
	ctx, s := context.Background(), NewStore(openDB(t))
	c := addChannel(t, s, "Ops")
	must(t, s.SetKind(ctx, c.ID, KindDiskHigh, false, t0))
	c.Name, c.Secret, c.SigningSecret, c.Host = "Team", "https://new.example/x", "sign", "new.example"
	c.Kinds = AllKinds()
	must(t, s.UpdateChannel(ctx, c, t0.Add(time.Minute)))
	got, err := s.Channel(ctx, c.ID)
	must(t, err)
	if len(got.Kinds) != 7 {
		t.Fatalf("kinds = %v, want 7", got.Kinds)
	}
	if got.Name != "Team" || got.Secret != "https://new.example/x" || got.SigningSecret != "sign" || got.Host != "new.example" {
		t.Fatalf("channel = %+v", got)
	}
}

func TestSetTest(t *testing.T) {
	ctx, s := context.Background(), NewStore(openDB(t))
	c := addChannel(t, s, "Ops")
	must(t, s.SetTest(ctx, c.ID, false, "401 Unauthorized", t0))
	got, err := s.Channel(ctx, c.ID)
	must(t, err)
	if got.LastTestAt == nil || !got.LastTestAt.Equal(t0) || got.LastTestOK || got.LastTestError != "401 Unauthorized" {
		t.Fatalf("channel = %+v", got)
	}
}

// What a test found says nothing about settings nobody tested.
func TestChangedSettingsForgetTheLastTest(t *testing.T) {
	for name, change := range map[string]func(c *Channel){
		"chat":           func(c *Channel) { c.ChatID = "-2" },
		"topic":          func(c *Channel) { c.TopicID = "7" },
		"secret":         func(c *Channel) { c.Secret = "https://new.example/x" },
		"signing secret": func(c *Channel) { c.SigningSecret = "sign" },
	} {
		t.Run(name, func(t *testing.T) {
			ctx, s := context.Background(), NewStore(openDB(t))
			c, other := addChannel(t, s, "Ops"), addChannel(t, s, "Other")
			must(t, s.SetTest(ctx, c.ID, true, "", t0))
			must(t, s.SetTest(ctx, other.ID, false, "401 Unauthorized", t0))
			c.Name = "Team"
			must(t, s.UpdateChannel(ctx, c, t0))
			if got, err := s.Channel(ctx, c.ID); err != nil || got.LastTestAt == nil || !got.LastTestOK {
				t.Fatalf("a new name forgot the test: %+v, %v", got, err)
			}
			change(&c)
			must(t, s.UpdateChannel(ctx, c, t0))
			if got, err := s.Channel(ctx, c.ID); err != nil || got.LastTestAt != nil || got.LastTestOK || got.LastTestError != "" {
				t.Errorf("channel = %+v, %v, want it untested", got, err)
			}
			if got, err := s.Channel(ctx, other.ID); err != nil || got.LastTestAt == nil || got.LastTestError != "401 Unauthorized" {
				t.Errorf("the other channel = %+v, %v", got, err)
			}
		})
	}
}

// After a repair an older Notification is sent again, and ends after newer
// ones.
func TestLastDeliveryIsTheOneThatEndedLast(t *testing.T) {
	ctx, s := context.Background(), NewStore(openDB(t))
	c := addChannel(t, s, "Ops")
	svc := New(Deps{Store: s})
	must(t, svc.Raise(ctx, DiskHigh(90, 1, t0)))
	must(t, svc.Raise(ctx, failed(1)))
	must(t, s.MarkFailed(ctx, []int64{2}, "401 Unauthorized", t0))
	must(t, s.MarkSent(ctx, []int64{1}, t0.Add(time.Minute)))
	got, err := s.Channel(ctx, c.ID)
	must(t, err)
	if d := got.LastDelivery; d == nil || !d.OK || d.Error != "" || !d.At.Equal(t0.Add(time.Minute)) {
		t.Errorf("last delivery = %+v, want the one a minute later", d)
	}
}

// A channel can be deleted after the sender saw that it is due.
func TestDueLeavesOutAChannelThatIsGone(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := NewStore(db)
	gone, ok := addChannel(t, s, "gone"), addChannel(t, s, "ok")
	must(t, New(Deps{Store: s}).Raise(ctx, failed(1)))
	// Without foreign keys its row stays, as it does for the sender in between.
	_, err := db.Exec(`PRAGMA foreign_keys = OFF`)
	must(t, err)
	must(t, s.DeleteChannel(ctx, gone.ID))
	due, err := s.Due(ctx, time.Now().Add(time.Hour))
	if err != nil || len(due) != 1 || due[0].Channel.ID != ok.ID || len(due[0].Rows) != 1 {
		t.Errorf("due = %+v, %v, want the other channel's row", due, err)
	}
}

func TestDuplicateNameAndUnknownID(t *testing.T) {
	ctx, s := context.Background(), NewStore(openDB(t))
	a, b := addChannel(t, s, "B"), addChannel(t, s, "A")
	if _, err := s.CreateChannel(ctx, Channel{Name: "A", Type: TypeWebhook, Secret: "x"}, t0); !errors.Is(err, ErrDuplicateName) {
		t.Fatalf("create: %v", err)
	}
	b.Name = "B"
	if err := s.UpdateChannel(ctx, b, t0); !errors.Is(err, ErrDuplicateName) {
		t.Fatalf("update: %v", err)
	}
	list, err := s.Channels(ctx)
	must(t, err)
	if len(list) != 2 || list[0].Name != "A" || list[1].Name != "B" {
		t.Fatalf("list = %+v, want by name", list)
	}
	must(t, s.DeleteChannel(ctx, a.ID))
	_, err = s.Channel(ctx, a.ID)
	for what, err := range map[string]error{
		"get": err, "delete": s.DeleteChannel(ctx, a.ID), "update": s.UpdateChannel(ctx, a, t0),
		"kind off": s.SetKind(ctx, a.ID, KindDiskHigh, false, t0), "kind on": s.SetKind(ctx, a.ID, KindDiskHigh, true, t0),
	} {
		if !errors.Is(err, ErrNotFound) {
			t.Errorf("%s: %v, want ErrNotFound", what, err)
		}
	}
}

func TestKinds(t *testing.T) {
	lasting := map[Kind]bool{KindServiceDown: true, KindDatabaseDown: true, KindDiskHigh: true, KindCertificateExpiring: true}
	for _, k := range AllKinds() {
		if !k.Valid() || k.Lasting() != lasting[k] {
			t.Errorf("%s: valid %v, lasting %v", k, k.Valid(), k.Lasting())
		}
	}
	if Kind("cpu_high").Valid() {
		t.Error("cpu_high is valid")
	}
}
