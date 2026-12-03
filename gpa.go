package main

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

// GPAInfo is the cumulative GPA shown on the home page. Moodle rarely stores it, so it comes from
// (in this order): the user's own entry, a profile field whose name looks like "GPA / المعدل".
type GPAInfo struct {
	Value  float64 `json:"value"`
	Scale  float64 `json:"scale,omitempty"`  // e.g. 4 or 100 (0 = unknown)
	Source string  `json:"source,omitempty"` // "manual" | "profile"
	Label  string  `json:"label,omitempty"`  // the profile field's name
}

// GradeAvg is the mean of the course totals Moodle currently shows (not credit-weighted).
type GradeAvg struct {
	Percent float64 `json:"percent"`
	Courses int     `json:"courses"`
	At      int64   `json:"at"`
}

var (
	gpaNameRe = regexp.MustCompile(`(?i)gpa|cumulative|cgpa|معدل|تراكم`)
	numRe     = regexp.MustCompile(`\d+(?:[.,٫]\d+)?`)
	arDigits  = strings.NewReplacer("٠", "0", "١", "1", "٢", "2", "٣", "3", "٤", "4", "٥", "5", "٦", "6", "٧", "7", "٨", "8", "٩", "9", "٫", ".", ",", ".")
)

// firstNumber pulls the first number out of text such as "3.45", "٣٫٤٥" or "<p>GPA: 3.45 / 4</p>".
func firstNumber(s string) (float64, bool) {
	s = arDigits.Replace(tagRe.ReplaceAllString(s, " "))
	m := numRe.FindString(s)
	if m == "" {
		return 0, false
	}
	v, err := strconv.ParseFloat(m, 64)
	return v, err == nil
}

// guessScale: a GPA up to 4.3 is on the 4 scale, up to 5 on the 5 scale, up to 100 a percentage.
func guessScale(v float64) float64 {
	switch {
	case v <= 0 || v > 100:
		return 0
	case v <= 4.3:
		return 4
	case v <= 5:
		return 5
	}
	return 100
}

// fetchProfileGPA looks for a GPA-like custom field in the user's Moodle profile.
func fetchProfileGPA(m *Moodle, userID int) (*GPAInfo, error) {
	var users []struct {
		CustomFields []struct {
			Name      string `json:"name"`
			ShortName string `json:"shortname"`
			Value     string `json:"value"`
		} `json:"customfields"`
	}
	if err := m.call("core_user_get_users_by_field", map[string]string{"field": "id", "values[0]": strconv.Itoa(userID)}, &users); err != nil {
		return nil, err
	}
	for _, u := range users {
		for _, f := range u.CustomFields {
			if !gpaNameRe.MatchString(f.Name + " " + f.ShortName) {
				continue
			}
			if v, ok := firstNumber(f.Value); ok && v > 0 && v <= 100 {
				return &GPAInfo{Value: v, Scale: guessScale(v), Source: "profile", Label: strings.TrimSpace(f.Name)}, nil
			}
		}
	}
	return nil, nil
}

// fetchGradeAvg averages the course-total percentages of the given courses (those with a grade).
func fetchGradeAvg(m *Moodle, userID int, courseIDs []int) (*GradeAvg, error) {
	var sum float64
	n := 0
	for _, id := range courseIDs {
		var r struct {
			UserGrades []struct {
				GradeItems []struct {
					ItemType   string `json:"itemtype"`
					Percentage string `json:"percentageformatted"`
				} `json:"gradeitems"`
			} `json:"usergrades"`
		}
		err := m.call("gradereport_user_get_grade_items", map[string]string{"courseid": strconv.Itoa(id), "userid": strconv.Itoa(userID)}, &r)
		if err != nil {
			if isNetErr(err) {
				return nil, err
			}
			continue // grades are not exposed for this course: skip it
		}
		for _, ug := range r.UserGrades {
			for _, it := range ug.GradeItems {
				if it.ItemType != "course" {
					continue
				}
				if v, ok := firstNumber(it.Percentage); ok && v >= 0 && v <= 100 && strings.Contains(it.Percentage, "%") {
					sum += v
					n++
				}
			}
		}
	}
	if n == 0 {
		return nil, nil
	}
	return &GradeAvg{Percent: sum / float64(n), Courses: n}, nil
}

// syncGPA runs after the main sync; it never fails the sync (these functions may be disabled on the site).
func syncGPA(m *Moodle, userID int, courseIDs []int) {
	g, gerr := fetchProfileGPA(m, userID)
	a, aerr := fetchGradeAvg(m, userID, courseIDs)
	stMu.Lock()
	defer stMu.Unlock()
	if gerr == nil {
		st.GPA = g
	}
	if aerr == nil {
		if a != nil {
			a.At = time.Now().Unix()
		}
		st.GradeAvg = a
	}
}

// pickGPA: what the user typed wins over what was read from Moodle.
func pickGPA(c Config, fromMoodle *GPAInfo) *GPAInfo {
	if c.GPAManual != nil {
		return c.GPAManual
	}
	return fromMoodle
}
