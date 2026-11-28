package main

import (
	"os"
	"testing"
)

func TestLatestFromWebLive(t *testing.T) {
	if os.Getenv("UNIHUB_LIVE") == "" {
		t.Skip("network")
	}
	info, err := latestFromWeb("jihadTH4/unihub")
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%s %s %s notes=%d", info.Version, info.exeURL, info.sumURL, len(info.Notes))
}
