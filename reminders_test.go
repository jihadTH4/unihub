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

func TestQuizReminders(t *testing.T) {
	dataDir = t.TempDir()
	cfgMu.Lock()
	cfg = Config{Toasts: true, HiddenCourses: []int{9}}
	cfgMu.Unlock()
	now := time.Now().Unix()
	const h = 3600
	stMu.Lock()
	st = State{Files: map[string]*FileRec{}, Calendar: []CalItem{
		{ID: 1, Module: "quiz", Type: "open", Start: now + 20*h, Instance: 1},
		{ID: 2, Module: "quiz", Type: "close", Start: now + 22*h, Instance: 1}, // not open yet: only its opening counts
		{ID: 3, Module: "quiz", Type: "open", Start: now + 2*h, Instance: 2},
		{ID: 4, Module: "quiz", Type: "open", Start: now - h, Instance: 3},
		{ID: 5, Module: "quiz", Type: "close", Start: now + 2*h, Instance: 3},
		{ID: 6, Module: "quiz", Type: "close", Start: now + 2*h, Instance: 4}, // no action needed: not in Events
		{ID: 7, Module: "quiz", Type: "open", Start: now + 2*h, Instance: 5, CourseID: 9},
		{ID: 8, Module: "quiz", Type: "open", Start: now + 48*h, Instance: 6},
		{ID: 9, Module: "lesson", Type: "open", Start: now + 2*h, Instance: 7},
	}, Events: []EventRec{
		{ID: 2, Kind: "quiz", Time: now + 22*h},
		{ID: 5, Kind: "quiz", Time: now + 2*h},
	}, QuizReminded: map[string]int64{"99:24": now - 30*24*h}}
	stMu.Unlock()
	check := func(step string, want map[string]int64) {
		t.Helper()
		quizReminders()
		stMu.RLock()
		defer stMu.RUnlock()
		if len(st.QuizReminded) != len(want) {
			t.Fatalf("%s: got %v, want %v", step, st.QuizReminded, want)
		}
		for k, v := range want {
			if st.QuizReminded[k] != v {
				t.Fatalf("%s: %s = %d, want %d", step, k, st.QuizReminded[k], v)
			}
		}
	}
	want := map[string]int64{"1:24": now + 20*h, "3:24": now + 2*h, "3:3": now + 2*h, "5:24": now + 2*h, "5:3": now + 2*h}
	check("first", want)
	stMu.Lock()
	st.Calendar[0].Start = now + 10*h // the teacher moved it
	stMu.Unlock()
	want["1:24"] = now + 10*h
	check("moved", want)
}
