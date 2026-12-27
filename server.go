package main

import (
	"crypto/rand"
	"embed"
	"encoding/hex"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
)

//go:embed web/*
var webFS embed.FS

var apiToken = func() string {
	b := make([]byte, 16)
	rand.Read(b)
	return hex.EncodeToString(b)
}()

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(emptyLists(v))
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func readBody(r *http.Request, v any) error {
	return json.NewDecoder(http.MaxBytesReader(nil, r.Body, 20<<20)).Decode(v)
}

// allowedPath makes sure we only open files inside the user's folders.
func allowedPath(p string) bool {
	p = filepath.Clean(p)
	c := getConfig()
	for _, root := range append([]string{c.RootDir}, c.ExtraDirs...) {
		if root == "" {
			continue
		}
		root = filepath.Clean(root)
		if p == root || strings.HasPrefix(p, root+string(filepath.Separator)) {
			return true
		}
	}
	return false
}

func newServer(port int) http.Handler {
	mux := http.NewServeMux()

	page := func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		if name == "" {
			name = "index.html"
		}
		b, err := webFS.ReadFile("web/" + name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		switch filepath.Ext(name) {
		case ".html":
			if !hostPageAllowed(w, r) {
				http.Error(w, "forbidden", 403)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			b = []byte(strings.Replace(string(b), "__API_TOKEN__", apiToken, 1))
		case ".js":
			w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
		case ".css":
			w.Header().Set("Content-Type", "text/css; charset=utf-8")
		case ".svg":
			w.Header().Set("Content-Type", "image/svg+xml")
		case ".woff":
			w.Header().Set("Content-Type", "font/woff")
			w.Header().Set("Cache-Control", "public, max-age=86400")
			w.Write(b)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Write(b)
	}
	mux.HandleFunc("/", page)

	mux.HandleFunc("/api/state", func(w http.ResponseWriter, r *http.Request) {
		c := getConfig()
		vw, va := videoCounts() // before stMu.RLock: it takes the lock itself
		stMu.RLock()
		var recent []*FileRec
		for _, f := range st.Files {
			recent = append(recent, f)
		}
		sort.Slice(recent, func(i, j int) bool { return recent[i].Downloaded > recent[j].Downloaded })
		if len(recent) > 25 {
			recent = recent[:25]
		}
		newNotif := 0
		for _, n := range st.Notifications {
			if n.IsNew {
				newNotif++
			}
		}
		resp := map[string]any{
			"linked":        c.Token != "",
			"moodleUrl":     c.MoodleURL,
			"fullName":      c.FullName,
			"siteName":      c.SiteName,
			"username":      c.Username,
			"rootDir":       c.RootDir,
			"extraDirs":     c.ExtraDirs,
			"syncMinutes":   c.SyncMinutes,
			"toasts":        c.Toasts,
			"hidden":        c.HiddenCourses,
			"autostart":     getAutostart(),
			"courses":       st.Courses,
			"assignments":   st.Assignments,
			"notifications": st.Notifications,
			"newNotif":      newNotif,
			"events":        st.Events,
			"lastSync":      st.LastSync,
			"gpa":           pickGPA(c, st.GPA),
			"gradeAvg":      st.GradeAvg,
			"lastError":     st.LastError,
			"offlineErr":    st.OfflineErr,
			"authErr":       st.AuthErr,
			"canSavePass":   canSavePass(),
			"tokenLogin":    c.TokenLogin,
			"savedPass":     c.Pass != "",
			"recent":        recent,
			"sync":          getStatus(),
			"index":         indexer.Status(),
			"now":           time.Now().Unix(),
			"isWindows":     isWindows,
			"platform":      runtime.GOOS,
			"version":       Version,
			"bootId":        bootID,
			"update":        getUpdateState(),
			"installed":     isInstalled(),
			"canInstall":    canInstall(),
			"hideInstall":   c.HideInstall,
			"videos":        videoMode(c),
			"videosWaiting": vw,
			"videosActive":  va,
			"perf":          c.Perf,
			"theme":         c.Theme,
			"palette":       c.Palette,
			"font":          c.Font,
			"fontScale":     c.FontScale,
			"lineHeight":    c.LineHeight,
			"videoQuality":  videoQuality(c),
			"ytSupported":   ytdlpSupported(),
			"autoUpdate":    c.AutoUpdate,
			"repo":          currentRepo(),
			"repoBuiltIn":   UpdateRepo != "",
			"ghLogin":       c.GHLogin,
			"hasGH":         c.GHToken != "",
			"fbUnread":      unreadFeedback(),
			"links":         c.Links,
		}
		stMu.RUnlock()
		writeJSON(w, resp)
	})

	mux.HandleFunc("/api/login", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			URL, Username, Password, Token string
			Remember                       bool
		}
		if readBody(r, &req) != nil {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		base := normalizeBaseURL(req.URL)
		if base == "" {
			writeErr(w, 400, "أدخل رابط موقع المودل")
			return
		}
		token := strings.TrimSpace(req.Token)
		if token == "" {
			t, err := GetToken(base, strings.TrimSpace(req.Username), req.Password)
			if err != nil {
				writeErr(w, 400, err.Error())
				return
			}
			token = t
		}
		info, err := NewMoodle(base, token).SiteInfo()
		if err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		updateConfig(func(c *Config) {
			if c.MoodleURL != base || c.UserID != info.UserID {
				// different account: start fresh
				stMu.Lock()
				st = State{Files: map[string]*FileRec{}, SeenNotif: map[int]bool{}, Reminded: map[int]bool{}}
				stMu.Unlock()
			}
			c.MoodleURL, c.Token, c.UserID, c.FullName, c.SiteName = base, token, info.UserID, info.FullName, info.SiteName
			c.Username = info.Username
			// keep the password (encrypted) only when the user agreed and it can really be encrypted
			c.Pass = ""
			c.TokenLogin = strings.TrimSpace(req.Token) != ""
			if req.Remember && strings.TrimSpace(req.Token) == "" && canSavePass() {
				c.Pass = req.Password
			}
		})
		saveState()
		go runSync()
		writeJSON(w, map[string]any{"ok": true, "fullName": info.FullName, "siteName": info.SiteName})
	})

	mux.HandleFunc("/api/logout", func(w http.ResponseWriter, r *http.Request) {
		updateConfig(func(c *Config) { c.Token, c.Pass = "", "" })
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("/api/forgetpass", func(w http.ResponseWriter, r *http.Request) {
		updateConfig(func(c *Config) { c.Pass = "" })
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("/api/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, statusReport())
	})

	mux.HandleFunc("/api/settings", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			RootDir     *string  `json:"rootDir"`
			ExtraDirs   []string `json:"extraDirs"`
			SyncMinutes *int     `json:"syncMinutes"`
			Toasts      *bool    `json:"toasts"`
			Hidden      []int    `json:"hidden"`
			Autostart   *bool    `json:"autostart"`
			Theme       *string  `json:"theme"`
			AutoUpdate  *bool    `json:"autoUpdate"`
			Repo        *string  `json:"repo"`
			Links       *[]Link  `json:"links"`
			HideInstall *bool    `json:"hideInstall"`
			Videos      *string  `json:"videos"`
			Perf        *string  `json:"perf"`
			Quality     *string  `json:"videoQuality"`
			Palette     *string  `json:"palette"`
			Font        *string  `json:"font"`
			FontScale   *int     `json:"fontScale"`
			LineHeight  *string  `json:"lineHeight"`
		}
		if readBody(r, &req) != nil {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		if req.RootDir != nil {
			p := strings.TrimSpace(*req.RootDir)
			if p == "" || !filepath.IsAbs(p) {
				writeErr(w, 400, "مسار مجلد غير صالح")
				return
			}
			// a whole drive or the home folder would let the app open any file on it
			if cl := filepath.Clean(p); filepath.Dir(cl) == cl || isHomeDir(cl) {
				writeErr(w, 400, "اختر مجلداً داخل القرص، لا القرص كله أو مجلد المستخدم كله")
				return
			}
			if err := os.MkdirAll(p, 0o755); err != nil {
				writeErr(w, 400, "لا يمكن إنشاء المجلد: "+err.Error())
				return
			}
		}
		for _, d := range req.ExtraDirs {
			if fi, err := os.Stat(d); err != nil || !fi.IsDir() {
				writeErr(w, 400, "المجلد غير موجود: "+d)
				return
			}
			if cl := filepath.Clean(d); filepath.Dir(cl) == cl || isHomeDir(cl) {
				writeErr(w, 400, "اختر مجلداً محدداً، لا القرص كله أو مجلد المستخدم كله: "+d)
				return
			}
		}
		if req.Autostart != nil {
			setAutostart(*req.Autostart)
		}
		var links []Link
		if req.Links != nil {
			var err error
			if links, err = cleanLinks(*req.Links); err != nil {
				writeErr(w, 400, err.Error())
				return
			}
		}
		var repo string
		if req.Repo != nil && strings.TrimSpace(*req.Repo) != "" {
			if repo = normalizeRepo(*req.Repo); repo == "" {
				writeErr(w, 400, "اكتب المستودع بالشكل: اسم-المستخدم/اسم-المستودع")
				return
			}
		}
		updateConfig(func(c *Config) {
			if req.RootDir != nil {
				c.RootDir = filepath.Clean(strings.TrimSpace(*req.RootDir))
			}
			if req.ExtraDirs != nil {
				c.ExtraDirs = nil
				for _, d := range req.ExtraDirs {
					c.ExtraDirs = append(c.ExtraDirs, filepath.Clean(d))
				}
			}
			if req.SyncMinutes != nil && *req.SyncMinutes >= 5 {
				c.SyncMinutes = *req.SyncMinutes
			}
			if req.Toasts != nil {
				c.Toasts = *req.Toasts
			}
			if req.Hidden != nil {
				c.HiddenCourses = req.Hidden
			}
			if req.Theme != nil && (*req.Theme == "auto" || *req.Theme == "light" || *req.Theme == "dark") {
				c.Theme = *req.Theme
			}
			if req.AutoUpdate != nil {
				c.AutoUpdate = *req.AutoUpdate
			}
			if req.Repo != nil {
				c.Repo = repo
			}
			if req.Links != nil {
				c.Links = links
			}
			if req.HideInstall != nil {
				c.HideInstall = *req.HideInstall
			}
			if req.Videos != nil && (*req.Videos == "auto" || *req.Videos == "manual" || *req.Videos == "off") {
				c.Videos = *req.Videos
			}
			if req.Perf != nil && (*req.Perf == "auto" || *req.Perf == "full" || *req.Perf == "lite") {
				c.Perf = *req.Perf
			}
			if req.Quality != nil && (*req.Quality == "360" || *req.Quality == "720" || *req.Quality == "1080") {
				c.VideoQuality = *req.Quality
			}
			if req.Palette != nil && len(*req.Palette) <= 24 && safeKey(*req.Palette) {
				c.Palette = *req.Palette
			}
			if req.Font != nil && len(*req.Font) <= 24 && safeKey(*req.Font) {
				c.Font = *req.Font
			}
			if req.FontScale != nil && *req.FontScale >= 80 && *req.FontScale <= 140 {
				c.FontScale = *req.FontScale
			}
			if req.LineHeight != nil && (*req.LineHeight == "" || *req.LineHeight == "relaxed" || *req.LineHeight == "compact") {
				c.LineHeight = *req.LineHeight
			}
		})
		if req.RootDir != nil || req.ExtraDirs != nil {
			go indexer.Rescan()
		}
		if req.Videos != nil {
			switch *req.Videos {
			case "auto":
				go queueVideos(nil, false)
			case "off":
				go stopVideos(false)
			}
		}
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("/api/sync", func(w http.ResponseWriter, r *http.Request) {
		go runSync()
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("/api/search", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		t0 := time.Now()
		hits, total := indexer.Search(q.Get("q"), q.Get("course"), q.Get("type"), 60)
		writeJSON(w, map[string]any{"hits": hits, "total": total, "ms": float64(time.Since(t0).Microseconds()) / 1000})
	})

	mux.HandleFunc("/api/searchable", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		limit, _ := strconv.Atoi(q.Get("limit"))
		if limit <= 0 {
			limit = 100
		}
		writeJSON(w, indexer.Browse(q.Get("course"), q.Get("type"), q.Get("only") == "name", limit))
	})

	mux.HandleFunc("/api/courses-index", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, indexer.Courses())
	})

	mux.HandleFunc("/api/course", func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.Atoi(r.URL.Query().Get("id"))
		stMu.RLock()
		var course *CourseRec
		for i := range st.Courses {
			if st.Courses[i].ID == id {
				c := st.Courses[i]
				course = &c
			}
		}
		var assigns []AssignRec
		for _, a := range st.Assignments {
			if a.CourseID == id {
				assigns = append(assigns, a)
			}
		}
		stMu.RUnlock()
		if course == nil {
			writeErr(w, 404, "المادة غير موجودة")
			return
		}
		files := indexer.FilesUnder(course.Folder)
		if files == nil {
			files = []SearchHit{} // an empty course must be [] not null, or the page breaks
		}
		writeJSON(w, map[string]any{"course": course, "files": files, "assignments": assigns})
	})

	mux.HandleFunc("/api/folder-files", func(w http.ResponseWriter, r *http.Request) {
		dir := r.URL.Query().Get("dir")
		if !allowedPath(dir) {
			writeErr(w, 403, "غير مسموح")
			return
		}
		writeJSON(w, indexer.FilesUnder(dir))
	})

	registerCalendarRoutes(mux)
	registerVideoLinkRoutes(mux)
	mux.HandleFunc("/api/videos", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"mode": videoMode(getConfig()), "items": videoList(), "folders": driveFolderList(), "progress": getVideoProgress(), "resolving": linksBusy.Load(), "tools": ytToolsInfo()})
	})
	mux.HandleFunc("/api/videos/get", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Keys []string `json:"keys"`
		}
		readBody(r, &req)
		n := queueVideos(req.Keys, true)
		writeJSON(w, map[string]any{"queued": n})
	})
	mux.HandleFunc("/api/videos/pause", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Key    string `json:"key"`
			Cancel bool   `json:"cancel"`
		}
		if readBody(r, &req) != nil || req.Key == "" {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		pauseVideo(req.Key, req.Cancel)
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/gpa", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Value float64 `json:"value"`
			Scale float64 `json:"scale"`
		}
		readBody(r, &req)
		var g *GPAInfo
		if req.Value > 0 { // 0 = remove the manual entry
			if req.Scale != 4 && req.Scale != 5 && req.Scale != 100 {
				req.Scale = guessScale(req.Value)
			}
			if req.Value > req.Scale || req.Scale == 0 {
				writeErr(w, 400, "المعدل خارج المجال المسموح")
				return
			}
			g = &GPAInfo{Value: req.Value, Scale: req.Scale, Source: "manual"}
		}
		updateConfig(func(c *Config) { c.GPAManual = g })
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/videos/stop", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Cancel bool `json:"cancel"`
		}
		readBody(r, &req)
		stopVideos(req.Cancel)
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/videos/hide", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Keys []string `json:"keys"`
			Hide bool     `json:"hide"`
		}
		if readBody(r, &req) != nil || len(req.Keys) == 0 {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		setVideosHidden(req.Keys, req.Hide)
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/open", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Path   string `json:"path"`
			Reveal bool   `json:"reveal"`
		}
		if readBody(r, &req) != nil || !allowedPath(req.Path) {
			writeErr(w, 403, "لا يمكن فتح هذا المسار")
			return
		}
		if _, err := os.Stat(req.Path); err != nil {
			writeErr(w, 404, "الملف لم يعد موجوداً (ربما نُقل أو حُذف)")
			return
		}
		var err error
		if req.Reveal {
			err = revealPath(req.Path)
		} else {
			err = openPath(req.Path)
		}
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("/api/openurl", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ URL string }
		if readBody(r, &req) != nil || !(strings.HasPrefix(req.URL, "https://") || strings.HasPrefix(req.URL, "http://")) {
			writeErr(w, 400, "رابط غير صالح")
			return
		}
		openURL(req.URL)
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("/api/pickfolder", func(w http.ResponseWriter, r *http.Request) {
		p, err := pickFolder()
		if err != nil {
			writeJSON(w, map[string]any{"path": ""})
			return
		}
		writeJSON(w, map[string]any{"path": p})
	})

	mux.HandleFunc("/api/import/preview", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Src, Course string }
		if readBody(r, &req) != nil || req.Src == "" || strings.TrimSpace(req.Course) == "" {
			writeErr(w, 400, "اختر المجلد واكتب اسم المادة")
			return
		}
		if fi, err := os.Stat(req.Src); err != nil || !fi.IsDir() {
			writeErr(w, 400, "المجلد غير موجود")
			return
		}
		items, err := previewImport(req.Src, req.Course)
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		writeJSON(w, map[string]any{"items": items})
	})

	mux.HandleFunc("/api/import/run", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Items []ImportItem }
		if readBody(r, &req) != nil {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		n, errs := runImport(req.Items)
		writeJSON(w, map[string]any{"copied": n, "errors": errs})
	})

	mux.HandleFunc("/api/notifications/seen", func(w http.ResponseWriter, r *http.Request) {
		stMu.Lock()
		for i := range st.Notifications {
			st.Notifications[i].IsNew = false
		}
		stMu.Unlock()
		saveState()
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("/api/rescan", func(w http.ResponseWriter, r *http.Request) {
		go indexer.Rescan()
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("/api/quit", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"ok": true})
		hostSend(hostCmd{Op: "quit"})
		go func() {
			time.Sleep(300 * time.Millisecond)
			indexer.Save()
			saveState()
			os.Exit(0)
		}()
	})

	mux.HandleFunc("/api/ping", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"app": "unihub", "version": Version, "bootId": bootID})
	})

	// ----- updates & install -----
	mux.HandleFunc("/api/update/check", func(w http.ResponseWriter, r *http.Request) {
		info, err := checkUpdate()
		if err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		writeJSON(w, map[string]any{"available": info})
	})
	mux.HandleFunc("/api/update/apply", func(w http.ResponseWriter, r *http.Request) {
		go func() {
			if err := applyUpdate(); err != nil {
				log.Println("update:", err)
			}
		}()
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/update/dismiss-notes", func(w http.ResponseWriter, r *http.Request) {
		setUpd(func(u *UpdateState) { u.JustUpdated = ""; u.Notes = "" })
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/install", func(w http.ResponseWriter, r *http.Request) {
		if err := installSelf(); err != nil {
			writeErr(w, 500, "تعذر التثبيت: "+err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})
	// ----- images gallery -----
	mux.HandleFunc("/api/images", func(w http.ResponseWriter, r *http.Request) {
		items, cats := listImages()
		writeJSON(w, map[string]any{"items": items, "categories": cats, "root": imagesRoot()})
	})
	mux.HandleFunc("/api/images/raw", serveImage)
	mux.HandleFunc("/api/images/upload", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			writeErr(w, 405, "POST")
			return
		}
		mr, err := r.MultipartReader()
		if err != nil {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		cat := "أخرى"
		var saved []string
		var errs []string
		for {
			part, err := mr.NextPart()
			if err != nil {
				break
			}
			if part.FormName() == "category" {
				b, _ := io.ReadAll(io.LimitReader(part, 200))
				cat = string(b)
				continue
			}
			if part.FileName() == "" {
				continue
			}
			p, err := saveUploadedImage(cat, part.FileName(), part)
			if err != nil {
				errs = append(errs, err.Error())
				continue
			}
			saved = append(saved, relOf(p))
		}
		if len(saved) > 0 {
			go indexer.Rescan()
		}
		writeJSON(w, map[string]any{"saved": saved, "errors": errs})
	})
	mux.HandleFunc("/api/images/edit", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Rel, Name, Category string }
		if readBody(r, &req) != nil {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		rel, err := renameImage(req.Rel, req.Name, req.Category)
		if err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true, "rel": rel})
	})
	mux.HandleFunc("/api/images/pin", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Rel    string `json:"rel"`
			Pinned bool   `json:"pinned"`
		}
		if readBody(r, &req) != nil {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		if _, err := imagePath(req.Rel); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		pinImage(filepath.ToSlash(filepath.Clean(filepath.FromSlash(req.Rel))), req.Pinned)
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/images/delete", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Rel string }
		if readBody(r, &req) != nil {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		if err := removeImage(req.Rel); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/images/category", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Name string }
		if readBody(r, &req) != nil || strings.TrimSpace(req.Name) == "" {
			writeErr(w, 400, "اكتب اسم التصنيف")
			return
		}
		name := cleanCategory(req.Name)
		if err := os.MkdirAll(filepath.Join(imagesRoot(), name), 0o755); err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true, "name": name})
	})

	mux.HandleFunc("/api/backup", func(w http.ResponseWriter, r *http.Request) {
		backupData(Version)
		dir := filepath.Join(dataDir, "backups")
		revealPath(dir)
		writeJSON(w, map[string]any{"ok": true, "dir": dir})
	})

	// ----- technical feedback -----
	mux.HandleFunc("/api/feedback", func(w http.ResponseWriter, r *http.Request) {
		snap := feedbackSnapshot()
		c := getConfig()
		writeJSON(w, map[string]any{"outbox": snap.Outbox, "threads": snap.Threads, "unread": snap.Unread,
			"lastFetch": snap.LastFetch, "lastError": snap.LastError, "repo": currentRepo(),
			"login": c.GHLogin, "hasToken": c.GHToken != ""})
	})
	mux.HandleFunc("/api/feedback/connect", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Token, Repo string }
		if readBody(r, &req) != nil {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		repo := normalizeRepo(req.Repo)
		if repo == "" {
			repo = currentRepo()
		}
		if repo == "" {
			writeErr(w, 400, "اكتب اسم المستودع بالشكل: اسم-المستخدم/اسم-المستودع")
			return
		}
		token := strings.TrimSpace(req.Token)
		if token == "" {
			writeErr(w, 400, "الصق مفتاح GitHub")
			return
		}
		login, canManage, err := verifyGitHub(token, repo)
		if err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		updateConfig(func(c *Config) {
			c.GHToken, c.GHLogin, c.GHManage = token, login, canManage
			if repo != UpdateRepo || c.Repo != "" {
				c.Repo = repo
			}
		})
		go func() { refreshThreads(); flushOutbox() }()
		writeJSON(w, map[string]any{"ok": true, "login": login, "canManage": canManage})
	})
	mux.HandleFunc("/api/feedback/disconnect", func(w http.ResponseWriter, r *http.Request) {
		updateConfig(func(c *Config) { c.GHToken, c.GHLogin = "", "" })
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/feedback/send", func(w http.ResponseWriter, r *http.Request) {
		var it FBItem
		if readBody(r, &it) != nil || strings.TrimSpace(it.Title) == "" || strings.TrimSpace(it.Body) == "" {
			writeErr(w, 400, "اكتب عنواناً ووصفاً للملاحظة")
			return
		}
		it.Title = truncate(strings.TrimSpace(it.Title), 120)
		if it.Kind == "" {
			it.Kind = "اقتراح"
		}
		if it.Priority == "" {
			it.Priority = "عادية"
		}
		queueFeedback(it)
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/feedback/discard", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ LocalID string }
		readBody(r, &req)
		fbMu.Lock()
		for i, it := range fb.Outbox {
			if it.LocalID == req.LocalID {
				fb.Outbox = append(fb.Outbox[:i], fb.Outbox[i+1:]...)
				break
			}
		}
		fbMu.Unlock()
		saveFeedback()
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/feedback/retry", func(w http.ResponseWriter, r *http.Request) {
		fbMu.Lock()
		for i := range fb.Outbox {
			fb.Outbox[i].Status, fb.Outbox[i].Error = "pending", ""
		}
		fbMu.Unlock()
		n := flushOutbox()
		writeJSON(w, map[string]any{"sent": n})
	})
	mux.HandleFunc("/api/feedback/refresh", func(w http.ResponseWriter, r *http.Request) {
		flushOutbox()
		if err := refreshThreads(); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/feedback/thread", func(w http.ResponseWriter, r *http.Request) {
		n, _ := strconv.Atoi(r.URL.Query().Get("n"))
		cs, err := threadComments(n)
		if err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		writeJSON(w, map[string]any{"comments": cs})
	})
	mux.HandleFunc("/api/feedback/reply", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			N    int
			Body string
		}
		if readBody(r, &req) != nil || strings.TrimSpace(req.Body) == "" {
			writeErr(w, 400, "اكتب الرد")
			return
		}
		if err := replyThread(req.N, strings.TrimSpace(req.Body)); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/feedback/state", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			N     int
			State string
		}
		if readBody(r, &req) != nil || (req.State != "open" && req.State != "closed") {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		if err := setThreadState(req.N, req.State); err != nil {
			writeErr(w, 400, err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/feedback/export", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"text": exportForClaude()})
	})

	// security: only accept requests addressed to localhost, and API calls carrying our token
	hostOK := map[string]bool{
		"127.0.0.1:" + strconv.Itoa(port): true,
		"localhost:" + strconv.Itoa(port): true,
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !hostOK[r.Host] {
			http.Error(w, "forbidden", 403)
			return
		}
		if r.URL.Path == "/api/host/poll" {
			if !hasHost() || !keyEqual(r.Header.Get("X-UniHub-Host"), hostKey) {
				http.Error(w, "forbidden", 403)
				return
			}
			hostPoll(w, r)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") && r.URL.Path != "/api/ping" {
			// <img> tags can't send headers, so the image endpoint takes the token in the URL
			tok := r.Header.Get("X-UniHub-Token")
			if r.URL.Path == "/api/images/raw" && r.Method == "GET" {
				tok = r.URL.Query().Get("t")
			}
			if tok != apiToken {
				writeErr(w, 403, "انتهت الجلسة، أعد تحميل الصفحة")
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}

func listen(port int) (net.Listener, error) {
	return net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(port))
}

func isHomeDir(p string) bool {
	h, err := os.UserHomeDir()
	return err == nil && strings.EqualFold(filepath.Clean(h), p)
}

// safeKey: theme and font names are short ASCII keys chosen from the page's lists.
func safeKey(s string) bool {
	for _, r := range s {
		if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-') {
			return false
		}
	}
	return true
}
