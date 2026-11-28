package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// A short link that redirects to YouTube is resolved without loading YouTube itself.
func TestExpandShort(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/s/hop" {
			http.Redirect(w, r, "/s/abc", http.StatusFound)
			return
		}
		http.Redirect(w, r, "https://youtu.be/SHORTLINK01", http.StatusFound)
	}))
	defer srv.Close()
	old := shortTest
	shortTest = srv.URL + "/s/"
	defer func() { shortTest = old }()
	stMu.Lock()
	st.ShortLinks = map[string]string{}
	stMu.Unlock()
	for _, p := range []string{"/s/abc", "/s/hop"} {
		if got := expandShort(srv.URL + p); got != "https://youtu.be/SHORTLINK01" {
			t.Fatalf("%s: got %q", p, got)
		}
	}
	if got := expandShort("https://example.com/page"); got != "https://example.com/page" {
		t.Fatalf("ordinary link changed: %q", got)
	}
}
