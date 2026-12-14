package main

import (
	"testing"
	"time"
)

func TestAssignRemindersTwoStages(t *testing.T) {
	dataDir = t.TempDir()
	cfgMu.Lock()
	cfg = Config{Toasts: true}
	cfgMu.Unlock()
	now := time.Now().Unix()
	stMu.Lock()
	st = State{Files: map[string]*FileRec{}, Assignments: []AssignRec{
		{ID: 1, Name: "a", Due: now + 20*3600},
		{ID: 2, Name: "b", Due: now + 2*3600},
		{ID: 3, Name: "c", Due: now + 2*3600, Status: "submitted"},
		{ID: 4, Name: "d", Due: now + 48*3600},
	}}
	stMu.Unlock()
	assignReminders()
	stMu.RLock()
	defer stMu.RUnlock()
	if !st.Reminded[1] || st.Reminded3[1] {
		t.Fatal("20h left: only the 24h reminder")
	}
	if !st.Reminded3[2] || !st.Reminded[2] {
		t.Fatal("2h left: urgent reminder, and no second one for the 24h stage")
	}
	if st.Reminded[3] || st.Reminded[4] {
		t.Fatal("submitted or far assignments must not be announced")
	}
}
