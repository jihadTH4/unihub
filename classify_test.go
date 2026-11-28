package main

import "testing"

func TestClassifyWrapped(t *testing.T) {
	cases := map[string]string{
		"https://www.youtube.com/watch?v=dQw4w9WgXcQ":                                                           "yt:dQw4w9WgXcQ",
		"https://www.youtube.com/embed/videoseries?list=PLabcdefghijkl":                                         "ytl:PLabcdefghijkl",
		"https://www.youtube-nocookie.com/embed/videoseries?si=x&list=PLabcdefghijkl":                           "ytl:PLabcdefghijkl",
		"https://www.google.com/url?q=https://youtu.be/dQw4w9WgXcQ&sa=D&source=editors":                         "yt:dQw4w9WgXcQ",
		"https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ&data=1":       "yt:dQw4w9WgXcQ",
		"https://l.facebook.com/l.php?u=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ&h=AT":           "yt:dQw4w9WgXcQ",
		"https://www.youtube.com/redirect?q=https%3A%2F%2Fdrive.google.com%2Ffile%2Fd%2F1AbCdEfGhIjKlMn%2Fview": "gd:1AbCdEfGhIjKlMn",
		"https://moodle.uni.edu/local/x/redirect.php?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ":                  "yt:dQw4w9WgXcQ",
		"https://www.youtube.com/attribution_link?a=x&u=%2Fwatch%3Fv%3DdQw4w9WgXcQ%26feature%3Dshare":           "yt:dQw4w9WgXcQ",
		"https://www.google.com/url?q=https://www.google.com/url?q%3Dhttps://youtu.be/dQw4w9WgXcQ":              "yt:dQw4w9WgXcQ",
	}
	for in, want := range cases {
		li, ok := classifyLink(in)
		if !ok || li.key() != want {
			t.Errorf("%s → %v %q, want %q", in, ok, li.key(), want)
		}
	}
	for _, bad := range []string{"https://www.youtube.com/embed/live_stream?channel=UCx", "https://www.google.com/url?q=https://example.com/page"} {
		if li, ok := classifyLink(bad); ok {
			t.Errorf("%s should not be a video, got %q", bad, li.key())
		}
	}
}
