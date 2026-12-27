package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"html"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The calendar («التقويم») shows three kinds of dates together:
//   - assignments and their due dates (already in State.Assignments),
//   - all Moodle calendar events of the user's courses (quizzes, course and site events…),
//   - the user's own appointments: lectures (usually weekly), exams, study sessions…
//     kept in Config.MyEvents on this device and reminded before they start.

type CalItem struct {
	ID       int    `json:"id"`
	Name     string `json:"name"`
	Desc     string `json:"desc"`
	CourseID int    `json:"courseId"`
	Course   string `json:"course"`
	Module   string `json:"module"`
	Type     string `json:"type"` // Moodle eventtype: course, site, user, group, due, open, close…
	Start    int64  `json:"start"`
	Duration int64  `json:"duration"`
	URL      string `json:"url"`
	Instance int    `json:"instance,omitempty"` // id of the activity: links a quiz's open and close events
}

type MyEvent struct {
	ID      string  `json:"id"`
	Title   string  `json:"title"`
	Kind    string  `json:"kind"` // lecture | exam | study | other
	Course  string  `json:"course"`
	Start   int64   `json:"start"`          // first occurrence (unix seconds)
	Minutes int     `json:"minutes"`        // length
	Repeat  string  `json:"repeat"`         // none | weekly
	Until   int64   `json:"until"`          // last day of a weekly repeat (0 = no end)
	Skip    []int64 `json:"skip,omitempty"` // starts of single weekly occurrences the user removed
	Place   string  `json:"place"`
	Note    string  `json:"note"`
	Remind  int     `json:"remind"` // minutes before (0 = no reminder)
}

// ---------- Moodle ----------

type moodleCalEvent struct {
	ID           int    `json:"id"`
	Name         string `json:"name"`
	Description  string `json:"description"`
	CourseID     int    `json:"courseid"`
	ModuleName   string `json:"modulename"`
	Instance     int    `json:"instance"`
	EventType    string `json:"eventtype"`
	TimeStart    int64  `json:"timestart"`
	TimeDuration int64  `json:"timeduration"`
}

func (m *Moodle) CalendarEvents(courseIDs []int, from, to int64) ([]moodleCalEvent, error) {
	p := map[string]string{
		"options[userevents]": "1", "options[siteevents]": "1",
		"options[timestart]": strconv.FormatInt(from, 10), "options[timeend]": strconv.FormatInt(to, 10),
		"options[ignorehidden]": "1",
	}
	for i, id := range courseIDs {
		p[fmt.Sprintf("events[courseids][%d]", i)] = strconv.Itoa(id)
	}
	var r struct {
		Events []moodleCalEvent `json:"events"`
	}
	err := m.call("core_calendar_get_calendar_events", p, &r)
	return r.Events, err
}

var (
	calTagRe   = regexp.MustCompile(`(?s)<(script|style)[^>]*>.*?</(script|style)>|<[^>]+>`)
	calBlockRe = regexp.MustCompile(`(?i)<(br|/p|/div|/li|/h[1-6])\s*/?>`)
	calSpaceRe = regexp.MustCompile(`[ \t\r\f]+`)
	calNlRe    = regexp.MustCompile(`\n{3,}`)
)

// plainText turns Moodle HTML into readable text (the page escapes it again when showing it).
func plainText(h string) string {
	h = calBlockRe.ReplaceAllString(h, "\n")
	h = calTagRe.ReplaceAllString(h, "")
	h = html.UnescapeString(h)
	h = calSpaceRe.ReplaceAllString(h, " ")
	lines := strings.Split(h, "\n")
	for i := range lines {
		lines[i] = strings.TrimSpace(lines[i])
	}
	return strings.TrimSpace(calNlRe.ReplaceAllString(strings.Join(lines, "\n"), "\n\n"))
}

// syncCalendar keeps Moodle events from 60 days ago to 180 days ahead.
func syncCalendar(m *Moodle, courses []CourseRec) error {
	var ids []int
	names := map[int]string{}
	for _, c := range courses {
		ids = append(ids, c.ID)
		names[c.ID] = c.Name
	}
	now := time.Now()
	evs, err := m.CalendarEvents(ids, now.AddDate(0, 0, -60).Unix(), now.AddDate(0, 0, 180).Unix())
	if err != nil {
		return err
	}
	var out []CalItem
	for _, e := range evs {
		// assignment due dates come from the assignments list (with status and folder);
		// grading reminders are for teachers
		if e.ModuleName == "assign" && (e.EventType == "due" || e.EventType == "gradingdue") {
			continue
		}
		if e.EventType == "gradingdue" {
			continue
		}
		it := CalItem{ID: e.ID, Name: html.UnescapeString(e.Name), Desc: plainText(e.Description), CourseID: e.CourseID,
			Course: names[e.CourseID], Module: e.ModuleName, Type: e.EventType, Start: e.TimeStart, Duration: e.TimeDuration, Instance: e.Instance}
		it.URL = fmt.Sprintf("%s/calendar/view.php?view=day&time=%d", m.Base, e.TimeStart)
		out = append(out, it)
	}
	// action events carry a direct link to the activity
	stMu.Lock()
	links := map[int]string{}
	for _, e := range st.Events {
		links[e.ID] = e.URL
	}
	for i := range out {
		if u := links[out[i].ID]; u != "" {
			out[i].URL = u
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Start < out[j].Start })
	st.Calendar = out
	stMu.Unlock()
	return nil
}

// ---------- the user's own appointments ----------

var myEvMu sync.Mutex

func newEventID() string {
	b := make([]byte, 6)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func validMyEvent(e *MyEvent) error {
	e.Title = strings.TrimSpace(e.Title)
	e.Course = strings.TrimSpace(e.Course)
	e.Place = strings.TrimSpace(e.Place)
	e.Note = strings.TrimSpace(e.Note)
	if e.Title == "" && e.Course == "" {
		return errors.New("اكتب عنواناً للموعد")
	}
	if len([]rune(e.Title)) > 120 || len([]rune(e.Place)) > 120 || len([]rune(e.Note)) > 2000 || len([]rune(e.Course)) > 200 {
		return errors.New("النص طويل جداً")
	}
	if e.Start <= 0 {
		return errors.New("اختر التاريخ والوقت")
	}
	switch e.Kind {
	case "lecture", "exam", "study", "other":
	default:
		e.Kind = "other"
	}
	if e.Repeat != "weekly" {
		e.Repeat, e.Until = "none", 0
	}
	if e.Minutes < 0 || e.Minutes > 24*60 {
		e.Minutes = 60
	}
	if e.Remind < 0 || e.Remind > 7*24*60 {
		e.Remind = 0
	}
	return nil
}

// occurrences lists the starts of an appointment between from and to.
func (e MyEvent) occurrences(from, to int64) []int64 {
	var out []int64
	skip := map[int64]bool{}
	for _, s := range e.Skip {
		skip[s] = true
	}
	if e.Repeat != "weekly" {
		if e.Start >= from && e.Start <= to {
			out = append(out, e.Start)
		}
		return out
	}
	t := time.Unix(e.Start, 0)
	for i := 0; i < 600; i++ { // ~11 years at most
		s := t.AddDate(0, 0, 7*i).Unix() // AddDate keeps the local clock time across DST
		if s > to || (e.Until > 0 && s > e.Until+86399) {
			break
		}
		if s >= from && !skip[s] {
			out = append(out, s)
		}
	}
	return out
}

// reminderLoop notifies before the user's own appointments (and lectures) start.
func reminderLoop() {
	sent := map[string]bool{}
	for {
		time.Sleep(30 * time.Second)
		c := getConfig()
		if !c.Toasts {
			continue
		}
		assignReminders()
		quizReminders()
		now := time.Now().Unix()
		for _, e := range c.MyEvents {
			if e.Remind <= 0 {
				continue
			}
			for _, s := range e.occurrences(now, now+int64(e.Remind)*60) {
				key := e.ID + "@" + strconv.FormatInt(s, 10)
				if sent[key] {
					continue
				}
				sent[key] = true
				title := e.Title
				if title == "" {
					title = e.Course
				}
				mins := (s - now + 59) / 60
				when := "يبدأ الآن"
				if mins > 0 {
					unit := " دقيقة"
					if mins >= 3 && mins <= 10 {
						unit = " دقائق"
					}
					when = "بعد " + strconv.FormatInt(mins, 10) + unit
				}
				body := when + "، " + time.Unix(s, 0).Format("15:04")
				if e.Place != "" {
					body += " — " + e.Place
				}
				notify(kindName(e.Kind)+": "+title, body)
			}
		}
		if len(sent) > 2000 {
			sent = map[string]bool{}
		}
	}
}

func kindName(k string) string {
	switch k {
	case "lecture":
		return "محاضرة"
	case "exam":
		return "امتحان"
	case "study":
		return "دراسة"
	}
	return "موعد"
}

func registerCalendarRoutes(mux *http.ServeMux) {
	mux.HandleFunc("/api/calendar", func(w http.ResponseWriter, r *http.Request) {
		c := getConfig()
		stMu.RLock()
		as := append([]AssignRec(nil), st.Assignments...)
		cal := append([]CalItem(nil), st.Calendar...)
		stMu.RUnlock()
		mine := c.MyEvents
		if mine == nil {
			mine = []MyEvent{}
		}
		writeJSON(w, map[string]any{"assignments": as, "moodle": cal, "mine": mine, "moodleUrl": c.MoodleURL})
	})
	mux.HandleFunc("/api/calendar/save", func(w http.ResponseWriter, r *http.Request) {
		var e MyEvent
		if readBody(r, &e) != nil {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		if err := validMyEvent(&e); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		myEvMu.Lock()
		defer myEvMu.Unlock()
		err := updateConfig(func(c *Config) {
			if e.ID != "" {
				for i := range c.MyEvents {
					if c.MyEvents[i].ID == e.ID {
						c.MyEvents[i] = e
						return
					}
				}
			}
			e.ID = newEventID()
			c.MyEvents = append(c.MyEvents, e)
		})
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true, "id": e.ID})
	})
	mux.HandleFunc("/api/calendar/delete", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ID   string `json:"id"`
			Only int64  `json:"only"` // remove just this occurrence of a weekly appointment
		}
		if readBody(r, &req) != nil || req.ID == "" {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		myEvMu.Lock()
		defer myEvMu.Unlock()
		err := updateConfig(func(c *Config) {
			for i := range c.MyEvents {
				if c.MyEvents[i].ID != req.ID {
					continue
				}
				if req.Only > 0 && c.MyEvents[i].Repeat == "weekly" {
					c.MyEvents[i].Skip = append(c.MyEvents[i].Skip, req.Only)
				} else {
					c.MyEvents = append(c.MyEvents[:i], c.MyEvents[i+1:]...)
				}
				return
			}
		})
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})
}
