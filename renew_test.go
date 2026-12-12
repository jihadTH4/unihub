package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

// A Moodle whose old token is expired: site info says invalidtoken, login/token.php issues a new one.
func fakeMoodle(goodPass string) *httptest.Server {
	mux := http.NewServeMux()
	mux.HandleFunc("/login/token.php", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		if r.Form.Get("password") != goodPass {
			w.Write([]byte(`{"error":"Invalid login","errorcode":"invalidlogin"}`))
			return
		}
		w.Write([]byte(`{"token":"newtoken"}`))
	})
	mux.HandleFunc("/webservice/rest/server.php", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		if r.Form.Get("wstoken") != "newtoken" {
			w.Write([]byte(`{"exception":"moodle_exception","errorcode":"invalidtoken","message":"Invalid token - token expired"}`))
			return
		}
		w.Write([]byte(`{"sitename":"S","fullname":"F","userid":7,"username":"u1"}`))
	})
	return httptest.NewServer(mux)
}

func TestExpiredTokenIsRenewedWithSavedPassword(t *testing.T) {
	dataDir = t.TempDir()
	srv := fakeMoodle("secret")
	defer srv.Close()
	c := Config{MoodleURL: srv.URL, Token: "oldtoken", Username: "u1", Pass: "secret"}
	cfgMu.Lock()
	cfg = c
	cfgMu.Unlock()

	_, err := NewMoodle(c.MoodleURL, c.Token).SiteInfo()
	if !isAuthErr(err) {
		t.Fatalf("expired token must be an auth error, got %v", err)
	}
	nc, err := renewLogin(c, err)
	if err != nil {
		t.Fatal(err)
	}
	if nc.Token != "newtoken" || getConfig().Token != "newtoken" {
		t.Fatalf("token not renewed: %q / %q", nc.Token, getConfig().Token)
	}
	if _, err := NewMoodle(nc.MoodleURL, nc.Token).SiteInfo(); err != nil {
		t.Fatalf("new token should work: %v", err)
	}
}

func TestNoSavedPasswordKeepsOriginalError(t *testing.T) {
	dataDir = t.TempDir()
	srv := fakeMoodle("secret")
	defer srv.Close()
	c := Config{MoodleURL: srv.URL, Token: "oldtoken", Username: "u1"}
	_, orig := NewMoodle(c.MoodleURL, c.Token).SiteInfo()
	_, err := renewLogin(c, orig)
	if !isAuthErr(err) || err != orig {
		t.Fatalf("want the original auth error, got %v", err)
	}
}

func TestChangedPasswordIsForgottenAndNotRetried(t *testing.T) {
	dataDir = t.TempDir()
	srv := fakeMoodle("secret")
	defer srv.Close()
	c := Config{MoodleURL: srv.URL, Token: "oldtoken", Username: "u1", Pass: "wrong"}
	cfgMu.Lock()
	cfg = c
	cfgMu.Unlock()
	_, orig := NewMoodle(c.MoodleURL, c.Token).SiteInfo()
	_, err := renewLogin(c, orig)
	if !isAuthErr(err) {
		t.Fatalf("want an auth error asking to log in again, got %v", err)
	}
	if getConfig().Pass != "" {
		t.Fatal("a rejected password must be dropped so the account is not locked by retries")
	}
}

func TestIsAuthErrIgnoresOtherErrors(t *testing.T) {
	if isAuthErr(errors.New("x")) || isAuthErr(&MoodleError{Code: "accessexception"}) || isAuthErr(nil) {
		t.Fatal("only invalid-token errors are auth errors")
	}
}
