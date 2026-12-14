package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

// With a brand-new profile (nothing synced) every list the page loops over must be [] and never null.
func TestEmptyProfileGivesArraysNotNull(t *testing.T) {
	dataDir = t.TempDir()
	os.Setenv("UNIHUB_ROOT", t.TempDir())
	loadConfig()
	stMu.Lock()
	st = State{Files: map[string]*FileRec{}, SeenNotif: map[int]bool{}, Reminded: map[int]bool{},
		Courses: []CourseRec{{ID: 5, Name: "c", Folder: t.TempDir()}}}
	stMu.Unlock()
	h := newServer(47821)
	get := func(path string) map[string]json.RawMessage {
		req := httptest.NewRequest("GET", path, nil)
		req.Host = "127.0.0.1:47821"
		req.Header.Set("X-UniHub-Token", apiToken)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: HTTP %d %s", path, rec.Code, rec.Body.String())
		}
		var m map[string]json.RawMessage
		if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		return m
	}
	for path, lists := range map[string][]string{
		"/api/state":       {"courses", "assignments", "notifications", "events", "recent", "hidden", "extraDirs"},
		"/api/course?id=5": {"files", "assignments"},
		"/api/status":      {"items"},
	} {
		m := get(path)
		for _, k := range lists {
			raw, ok := m[k]
			if !ok {
				continue // field not present is fine; null is not
			}
			if strings.TrimSpace(string(raw)) == "null" {
				t.Errorf("%s: %q is null, the page expects a list", path, k)
			}
		}
	}
}
