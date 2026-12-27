package main

import (
	"fmt"
	"runtime"
	"strings"
	"time"
)

// statusReport: the «حالة البرنامج» page. Nothing here identifies the user (see private()).
func statusReport() map[string]any {
	c := getConfig()
	stMu.RLock()
	lastErr, lastSync, courses, authErr, offline := st.LastError, st.LastSync, len(st.Courses), st.AuthErr, st.OfflineErr
	stMu.RUnlock()
	u := getUpdateState()
	ix := indexer.Status()
	login := "غير مربوط"
	switch {
	case c.Token == "":
	case c.TokenLogin:
		login = "مربوط بمفتاح (لا يُجدَّد تلقائياً)"
	case c.Pass != "":
		login = "مربوط، وتجديد الدخول التلقائي مفعّل"
	default:
		login = "مربوط، بدون تجديد تلقائي (كلمة المرور غير محفوظة)"
	}
	if authErr {
		login = "المودل رفض مفتاح الدخول: سجّل الدخول من جديد"
	}
	rows := [][2]string{
		{"الإصدار", Version},
		{"النظام", osVersion() + " (" + runtime.GOARCH + ")"},
		{"حساب المودل", login},
		{"عدد المواد", fmt.Sprint(courses)},
		{"الملفات المفهرسة", fmt.Sprintf("%d (منها %d يمكن البحث داخل محتواها)", ix.Docs, ix.Text)},
		{"المزامنة كل", fmt.Sprintf("%d دقيقة", c.SyncMinutes)},
	}
	if lastSync > 0 {
		rows = append(rows, [2]string{"آخر مزامنة", time.Unix(lastSync, 0).Format("2006-01-02 15:04")})
	}
	switch {
	case lastErr == "":
		rows = append(rows, [2]string{"حالة المزامنة", "ناجحة"})
	case offline:
		rows = append(rows, [2]string{"حالة المزامنة", "لا يوجد اتصال: " + private(lastErr)})
	default:
		rows = append(rows, [2]string{"حالة المزامنة", "فشلت: " + private(lastErr)})
	}
	if u.Error != "" {
		rows = append(rows, [2]string{"آخر خطأ تحديث", private(u.Error)})
	}
	if v := videoDiag(); v != "" {
		rows = append(rows, [2]string{"الفيديوهات", v})
	}
	var sb strings.Builder
	for _, r := range rows {
		sb.WriteString(r[0] + ": " + r[1] + "\n")
	}
	if t := logTail(20); t != "" {
		sb.WriteString("\nآخر سطور السجل:\n" + t + "\n")
	}
	items := make([]map[string]string, 0, len(rows))
	for _, r := range rows {
		items = append(items, map[string]string{"k": r[0], "v": r[1]})
	}
	return map[string]any{"items": items, "text": sb.String(), "bad": authErr || (lastErr != "" && !offline)}
}
