package composes

import (
	"encoding/json"
	"os"
	"testing"

	"relist-panel/internal/slug"
)

// The web's Simple editor computes the readable alias itself; both sides read
// these rows so the two implementations cannot drift apart.
func TestReadableAliasMatchesWebFixtures(t *testing.T) {
	raw, err := os.ReadFile("../../web/src/data/compose-simple/alias-fixtures.json")
	if err != nil {
		t.Fatal(err)
	}
	var rows []struct {
		Service     string  `json:"service"`
		Compose     string  `json:"compose"`
		Environment string  `json:"environment"`
		Project     string  `json:"project"`
		Alias       *string `json:"alias"`
	}
	if err := json.Unmarshal(raw, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) == 0 {
		t.Fatal("no fixtures")
	}
	for _, row := range rows {
		alias, problem := goReadableAlias(row.Service, networkIdentity{Compose: row.Compose, Environment: row.Environment, Project: row.Project})
		switch {
		case row.Alias == nil && problem == "":
			t.Errorf("%+v: want a problem, got alias %q", row, alias)
		case row.Alias != nil && problem != "":
			t.Errorf("%+v: want %q, got problem %s", row, *row.Alias, problem)
		case row.Alias != nil && alias != *row.Alias:
			t.Errorf("%+v: want %q, got %q", row, *row.Alias, alias)
		}
	}
}

func goReadableAlias(service string, id networkIdentity) (string, string) {
	parts, problem := readableSuffix(id)
	if problem != "" {
		return "", problem
	}
	if _, problem := aliasPart("service name", service); problem != "" {
		return "", problem
	}
	return dnsName(append([]string{slug.Slugify(service)}, parts...)...)
}
