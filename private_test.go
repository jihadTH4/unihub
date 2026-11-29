package main

import (
	"strings"
	"testing"
)

func TestPrivate(t *testing.T) {
	cfgMu.Lock()
	old := cfg
	cfg.RootDir = `C:\Users\Jihad\Desktop\الجامعة - مرتب`
	cfgMu.Unlock()
	defer func() { cfgMu.Lock(); cfg = old; cfgMu.Unlock() }()
	in := `open C:\Users\Jihad\Desktop\الجامعة - مرتب\هياكل البيانات\محاضرات\a.pdf: denied
open c:/users/Jihad/AppData/Roaming/UniHub/state.json
https://moodle.x/webservice/pluginfile.php/1/a.pdf?token=abc123def&x=1 "token":"zzz999" token: "yyy"
ghp_ABCDEFGHIJKLMNOPQRSTUVWX github_pat_11AAAA_bbbbbbbbbbbbbbbbbbbb mail me at jihad.t@uni.edu`
	out := private(in)
	for _, bad := range []string{"Jihad", "هياكل", "abc123def", "zzz999", "yyy", "ABCDEFGHIJ", "bbbbbbbbbb", "jihad.t", "uni.edu"} {
		if strings.Contains(out, bad) {
			t.Errorf("%q still in:\n%s", bad, out)
		}
	}
	if !strings.Contains(out, "<مجلد الجامعة>") || !strings.Contains(out, "moodle.x") {
		t.Errorf("lost useful context:\n%s", out)
	}
}

func TestTrustedAuthor(t *testing.T) {
	cfgMu.Lock()
	old := cfg
	cfg.GHLogin, cfg.GHManage, cfg.Repo = "friend", false, "owner1/unihub"
	cfgMu.Unlock()
	defer func() { cfgMu.Lock(); cfg = old; cfgMu.Unlock() }()
	cases := []struct {
		login, assoc string
		want         bool
	}{{"friend", "NONE", true}, {"owner1", "OWNER", true}, {"helper", "COLLABORATOR", true}, {"spammer", "NONE", false}, {"spammer", "CONTRIBUTOR", false}}
	for _, c := range cases {
		if got := trustedAuthor(c.login, c.assoc); got != c.want {
			t.Errorf("%s/%s = %v", c.login, c.assoc, got)
		}
	}
	cfgMu.Lock()
	cfg.GHLogin = "Owner1" // the owner sees everyone's notes
	cfgMu.Unlock()
	if !trustedAuthor("spammer", "NONE") {
		t.Error("owner should see all")
	}
}
