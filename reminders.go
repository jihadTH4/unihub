package main

import "time"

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
