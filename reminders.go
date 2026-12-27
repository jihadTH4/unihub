package main

import (
	"strconv"
	"time"
)

// assignReminders announces unsubmitted assignments twice: once when less than 24 hours are left
// and once when less than 3 hours are left (a single «urgent» message if the app first sees it
// that late). Runs every 30 s from reminderLoop, so it works without an internet connection.
func assignReminders() {
	c := getConfig()
	if !c.Toasts {
		return
	}
	now := time.Now().Unix()
	type msg struct {
		title string
		a     AssignRec
	}
	var out []msg
	stMu.Lock()
	if st.Reminded == nil {
		st.Reminded = map[int]bool{}
	}
	if st.Reminded3 == nil {
		st.Reminded3 = map[int]bool{}
	}
	for _, a := range st.Assignments {
		if a.Due <= now || a.Status == "submitted" {
			continue
		}
		left := a.Due - now
		switch {
		case left < 3*3600 && !st.Reminded3[a.ID]:
			st.Reminded3[a.ID], st.Reminded[a.ID] = true, true
			out = append(out, msg{"🔥 باقي أقل من 3 ساعات على التسليم", a})
		case left < 24*3600 && !st.Reminded[a.ID]:
			st.Reminded[a.ID] = true
			out = append(out, msg{"⏰ موعد تسليم قريب", a})
		}
	}
	stMu.Unlock()
	if len(out) == 0 {
		return
	}
	saveState()
	for _, m := range out {
		notify(m.title, m.a.Name+" - "+m.a.Course+"\nالتسليم: "+time.Unix(m.a.Due, 0).Format("2006-01-02 15:04"))
	}
}

// quizReminders announces Moodle quizzes with the same two stages as assignments (24 h, 3 h):
//   - before a quiz opens (State.Calendar has the "open" events);
//   - before it closes, once it is open. State.Events holds only events that still need an action
//     from the student, so a quiz Moodle no longer asks for is not announced.
//
// The announced time is remembered, so a quiz moved to another time is announced again.
func quizReminders() {
	c := getConfig()
	if !c.Toasts {
		return
	}
	hidden := map[int]bool{}
	for _, id := range c.HiddenCourses {
		hidden[id] = true
	}
	now := time.Now().Unix()
	type msg struct{ title, body string }
	var out []msg
	changed := false
	stMu.Lock()
	if st.QuizReminded == nil {
		st.QuizReminded = map[string]int64{}
	}
	for k, t := range st.QuizReminded {
		if t < now-7*24*3600 {
			delete(st.QuizReminded, k)
			changed = true
		}
	}
	announce := func(id int, name, course, what string, at int64) {
		left := at - now
		if left <= 0 || left >= 24*3600 {
			return
		}
		day, urgent := strconv.Itoa(id)+":24", strconv.Itoa(id)+":3"
		title := ""
		switch {
		case left < 3*3600 && st.QuizReminded[urgent] != at:
			st.QuizReminded[urgent], st.QuizReminded[day] = at, at
			title = "اختبار " + what + " خلال أقل من 3 ساعات"
		case left >= 3*3600 && st.QuizReminded[day] != at:
			st.QuizReminded[day] = at
			title = "اختبار " + what + " خلال 24 ساعة"
		default:
			return
		}
		if course != "" {
			name += " - " + course
		}
		out = append(out, msg{title, name + "\nالموعد: " + time.Unix(at, 0).Format("2006-01-02 15:04")})
	}
	byID := map[int]CalItem{}
	opens := map[int]int64{} // quiz instance → opening time
	for _, e := range st.Calendar {
		if e.Module != "quiz" {
			continue
		}
		byID[e.ID] = e
		if e.Type != "open" {
			continue
		}
		if e.Instance != 0 {
			opens[e.Instance] = e.Start
		}
		if !hidden[e.CourseID] {
			announce(e.ID, e.Name, e.Course, "يبدأ", e.Start)
		}
	}
	for _, e := range st.Events {
		item := byID[e.ID] // zero when the calendar does not have it
		if e.Kind != "quiz" || item.Type == "open" || hidden[item.CourseID] || opens[item.Instance] > now {
			continue
		}
		announce(e.ID, e.Name, e.Course, "يُغلق", e.Time)
	}
	stMu.Unlock()
	if changed || len(out) > 0 {
		saveState()
	}
	for _, m := range out {
		notify(m.title, m.body)
	}
}
