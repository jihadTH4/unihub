package main

import (
	"errors"
	"net"
	"net/url"
	"strings"
	"testing"
)

func TestFriendlyNet(t *testing.T) {
	dns := &url.Error{Op: "Post", URL: "https://moodle.example/x", Err: &net.OpError{Op: "dial", Err: &net.DNSError{Err: "no such host", Name: "moodle.example"}}}
	for _, e := range []error{dns, errors.New(`Get "https://x/y": Forbidden (agent proxy: no rule)`), &url.Error{Op: "Get", URL: "https://x", Err: errors.New("weird")}} {
		w := netWrap(e, "المودل")
		if !isNetErr(w) {
			t.Fatalf("not a NetError: %v", e)
		}
		if strings.Contains(w.Error(), "dial tcp") || strings.Contains(w.Error(), "https://") {
			t.Fatalf("raw text leaked: %s", w)
		}
	}
	if isNetErr(netWrap(errors.New("خطأ عادي"), "x")) {
		t.Fatal("ordinary error must stay ordinary")
	}
}

func TestGPAParse(t *testing.T) {
	for in, want := range map[string]float64{"3.45": 3.45, "٣٫٤٥": 3.45, "<p>GPA: 3,8 / 4</p>": 3.8, "87": 87} {
		if v, ok := firstNumber(in); !ok || v != want {
			t.Fatalf("%q -> %v %v", in, v, ok)
		}
	}
	if guessScale(3.4) != 4 || guessScale(4.8) != 5 || guessScale(88) != 100 || guessScale(0) != 0 {
		t.Fatal("scale")
	}
}
