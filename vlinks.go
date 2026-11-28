package main

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// Lecture videos are often not uploaded to Moodle but shared as links: YouTube, a Google
// Drive file or a whole Google Drive folder, Vimeo, Zoom or Microsoft Stream recordings.
// These are picked out of course text, pages and URL activities (and can be added by hand).
//   - Google Drive files and public folders are downloaded like Moodle videos (folders are
//     re-read on every sync, so new lectures added to the folder appear by themselves).
//   - Direct links to a video file on another site are downloaded too.
//   - YouTube, Vimeo, Zoom and Stream can only be watched online: they are listed with a
//     «مشاهدة» button, a "watched" mark and (on Windows) an Internet shortcut in the course folder.
// The Moodle token is never sent anywhere but the Moodle site.

// Video link sources (VideoRec.Source); "" is a file on the Moodle site.
const (
	SrcDrive   = "gdrive"
	SrcYouTube = "youtube"
	SrcVimeo   = "vimeo"
	SrcZoom    = "zoom"
	SrcStream  = "stream"
	SrcWeb     = "web" // direct link to a media file on another site
	SrcLink    = "link"
)

// DriveFolder is a shared Google Drive folder whose files are listed on the videos page.
type DriveFolder struct {
	ID       string `json:"id"`
	RK       string `json:"rk,omitempty"` // resource key of older shared links
	Name     string `json:"name"`
	CourseID int    `json:"courseId"`
	Course   string `json:"course"`
	Section  string `json:"section"`
	Link     string `json:"link"`
	Files    int    `json:"files"`
	Error    string `json:"error,omitempty"`
	Checked  int64  `json:"checked"`
	Found    int64  `json:"found"`
	Manual   bool   `json:"manual,omitempty"`
}

// VideoLink is a link the user added by hand (from WhatsApp, the course group…).
type VideoLink struct {
	URL      string `json:"url"`
	Title    string `json:"title"`
	CourseID int    `json:"courseId"`
	Course   string `json:"course"`
	Added    int64  `json:"added"`
}

type linkInfo struct {
	Src  string // SrcDrive… ; for Drive also Kind
	Kind string // drive: file | folder
	ID   string
	RK   string
	URL  string // canonical page to open
}

var (
	ytIDRe    = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)
	driveIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{10,}$`)
	vimeoIDRe = regexp.MustCompile(`^\d{5,}$`)
	hrefRe    = regexp.MustCompile(`(?is)<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>(.*?)</a>`)
	srcRe     = regexp.MustCompile(`(?is)<(?:iframe|video|source|embed)\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>`)
	titleAtRe = regexp.MustCompile(`(?is)\btitle\s*=\s*["']([^"']+)["']`)
	bareURLRe = regexp.MustCompile(`https?://[^\s"'<>()]+`)
)

// classifyLink recognizes the video links UniHub can list or download.
func classifyLink(raw string) (linkInfo, bool) {
	raw = strings.TrimSpace(html.UnescapeString(raw))
	if strings.HasPrefix(raw, "//") {
		raw = "https:" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return linkInfo{}, false
	}
	host := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	host = strings.TrimPrefix(host, "m.")
	segs := strings.Split(strings.Trim(u.Path, "/"), "/")
	q := u.Query()
	switch {
	case host == "youtu.be":
		if id := segs[0]; ytVideoID(id) {
			return ytInfo(id), true
		}
	case host == "youtube.com" || host == "youtube-nocookie.com" || host == "music.youtube.com":
		if id := q.Get("v"); ytVideoID(id) {
			return ytInfo(id), true
		}
		// embed/videoseries?list=… is a whole playlist, not a video called "videoseries"
		if len(segs) >= 2 && (segs[0] == "embed" || segs[0] == "shorts" || segs[0] == "live" || segs[0] == "v") && ytVideoID(segs[1]) {
			return ytInfo(segs[1]), true
		}
		if segs[0] == "attribution_link" { // youtube.com/attribution_link?u=/watch%3Fv%3D…
			if u := q.Get("u"); strings.HasPrefix(u, "/") {
				return classifyLink("https://www.youtube.com" + u)
			}
		}
		if l := q.Get("list"); l != "" && regexp.MustCompile(`^[A-Za-z0-9_-]{10,}$`).MatchString(l) {
			return linkInfo{Src: SrcYouTube, Kind: "playlist", ID: l, URL: "https://www.youtube.com/playlist?list=" + l}, true
		}
	case host == "drive.google.com" || host == "docs.google.com" || host == "drive.usercontent.google.com":
		rk := q.Get("resourcekey")
		var id string
		kind := "file"
		for i, s := range segs {
			if s == "folders" && i+1 < len(segs) {
				id, kind = segs[i+1], "folder"
				break
			}
			if s == "d" && i+1 < len(segs) && i > 0 && segs[i-1] == "file" {
				id = segs[i+1]
				break
			}
		}
		if id == "" && (strings.HasSuffix(u.Path, "/embeddedfolderview") || strings.HasSuffix(u.Path, "/folderview")) {
			id, kind = q.Get("id"), "folder"
		}
		if id == "" && (strings.HasSuffix(u.Path, "/open") || strings.HasSuffix(u.Path, "/uc") || strings.HasSuffix(u.Path, "/download")) {
			id = q.Get("id")
		}
		if !driveIDRe.MatchString(id) {
			return linkInfo{}, false
		}
		li := linkInfo{Src: SrcDrive, Kind: kind, ID: id, RK: rk}
		if kind == "folder" {
			li.URL = "https://drive.google.com/drive/folders/" + id
		} else {
			li.URL = "https://drive.google.com/file/d/" + id + "/view"
		}
		if rk != "" {
			li.URL += "?resourcekey=" + url.QueryEscape(rk)
		}
		return li, true
	case host == "vimeo.com" || host == "player.vimeo.com":
		for _, s := range segs {
			if vimeoIDRe.MatchString(s) {
				return linkInfo{Src: SrcVimeo, ID: s, URL: "https://vimeo.com/" + s}, true
			}
		}
	case strings.HasSuffix(host, "zoom.us") && len(segs) > 0 && (segs[0] == "rec" || segs[0] == "recording"):
		return linkInfo{Src: SrcZoom, ID: shortHash(raw), URL: raw}, true
	case host == "web.microsoftstream.com" || (strings.HasSuffix(host, "sharepoint.com") && (strings.Contains(u.Path, "stream.aspx") || strings.HasPrefix(u.Path, "/:v:/"))) ||
		(host == "1drv.ms" && len(segs) > 0 && segs[0] == "v"):
		return linkInfo{Src: SrcStream, ID: shortHash(raw), URL: raw}, true
	}
	if isMedia(path.Base(u.Path)) {
		return linkInfo{Src: SrcWeb, ID: shortHash(raw), URL: raw}, true
	}
	// a link that only forwards to the video: Google/Outlook/Facebook redirects, Moodle
	// "redirect.php?url=", youtube.com/redirect?q=… — look inside its parameters
	return nestedLink(u, 0)
}

// ytVideoID: an 11-character YouTube id (not one of YouTube's own path words of that length).
func ytVideoID(id string) bool {
	return ytIDRe.MatchString(id) && id != "videoseries" && id != "live_stream"
}

// nestedLink finds a video link carried inside another link's parameters.
func nestedLink(u *url.URL, depth int) (linkInfo, bool) {
	if depth > 3 {
		return linkInfo{}, false
	}
	vals := u.Query()
	if u.Fragment != "" { // some wrappers keep it after #
		if fq, err := url.ParseQuery(u.Fragment); err == nil {
			for k, v := range fq {
				vals[k] = append(vals[k], v...)
			}
		}
	}
	for _, vs := range vals {
		for _, v := range vs {
			v = strings.TrimSpace(v)
			if strings.HasPrefix(v, "//") {
				v = "https:" + v
			}
			if !strings.HasPrefix(v, "http://") && !strings.HasPrefix(v, "https://") {
				continue
			}
			if li, ok := classifyLink(v); ok {
				return li, true
			}
			if inner, err := url.Parse(v); err == nil {
				if li, ok := nestedLink(inner, depth+1); ok {
					return li, true
				}
			}
		}
	}
	return linkInfo{}, false
}

// Short links (bit.ly…) hide where they lead: they are followed once and remembered.
var shortHosts = map[string]bool{"bit.ly": true, "bitly.com": true, "tinyurl.com": true, "t.ly": true, "rb.gy": true, "cutt.ly": true,
	"shorturl.at": true, "goo.gl": true, "ow.ly": true, "is.gd": true, "s.id": true, "t.co": true, "buff.ly": true, "rebrand.ly": true,
	"tiny.cc": true, "shorturl.me": true, "v.gd": true, "lnkd.in": true, "qrco.de": true, "linktr.ee": false}

var shortTest = "" // tests: a local server stands in for the short-link site

func expandShort(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return raw
	}
	host := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	if !shortHosts[host] && !(shortTest != "" && strings.HasPrefix(raw, shortTest)) {
		return raw
	}
	stMu.RLock()
	to, ok := st.ShortLinks[raw]
	stMu.RUnlock()
	if ok {
		if to == "" {
			return raw
		}
		return to
	}
	final := ""
	cl := &http.Client{Timeout: 12 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		// stop at the first hop that is a link we know (YouTube, Drive...): no need to load that site
		if li, ok := classifyLink(req.URL.String()); ok && li.Src != SrcWeb {
			final = req.URL.String()
			return http.ErrUseLastResponse
		}
		if len(via) >= 8 {
			return http.ErrUseLastResponse
		}
		return nil
	}}
	req, err := http.NewRequest("GET", raw, nil)
	if err != nil {
		return raw
	}
	req.Header.Set("User-Agent", uaBrowser)
	resp, err := cl.Do(req)
	if err == nil {
		if final == "" {
			final = resp.Request.URL.String()
		}
		resp.Body.Close()
	} else if final == "" {
		return raw // offline: try again next time
	}
	if final == raw {
		final = ""
	}
	stMu.Lock()
	st.ShortLinks[raw] = final
	stMu.Unlock()
	if final == "" {
		return raw
	}
	return final
}

func ytInfo(id string) linkInfo {
	return linkInfo{Src: SrcYouTube, Kind: "video", ID: id, URL: "https://www.youtube.com/watch?v=" + id}
}

func shortHash(s string) string {
	h := sha1.Sum([]byte(s))
	return hex.EncodeToString(h[:8])
}

func (li linkInfo) key() string {
	switch li.Src {
	case SrcDrive:
		if li.Kind == "folder" {
			return "gdf:" + li.ID
		}
		return "gd:" + li.ID
	case SrcYouTube:
		if li.Kind == "playlist" {
			return "ytl:" + li.ID
		}
		return "yt:" + li.ID
	}
	return li.Src + ":" + li.ID
}

// downloadable: Drive files and direct media links; the rest are watched online.
func (li linkInfo) downloadable() bool {
	if ytSource(li.Src) && li.Kind != "playlist" {
		return ytdlpSupported() // computer: yt-dlp; phone: watch online
	}
	return (li.Src == SrcDrive && li.Kind == "file") || li.Src == SrcWeb
}

func sourceName(src string) string {
	switch src {
	case SrcDrive:
		return "Google Drive"
	case SrcYouTube:
		return "يوتيوب"
	case SrcVimeo:
		return "Vimeo"
	case SrcZoom:
		return "تسجيل Zoom"
	case SrcStream:
		return "Microsoft Stream"
	}
	return "رابط"
}

// linksInHTML returns the links of a piece of course HTML with their visible text.
func linksInHTML(h string) [][2]string {
	var out [][2]string
	seen := map[string]bool{}
	add := func(u, t string) {
		u = strings.TrimSpace(html.UnescapeString(u))
		if u == "" || seen[u] {
			return
		}
		seen[u] = true
		out = append(out, [2]string{u, strings.TrimSpace(plainText(t))})
	}
	for _, m := range hrefRe.FindAllStringSubmatch(h, -1) {
		add(m[1], m[2])
	}
	for _, m := range srcRe.FindAllStringSubmatch(h, -1) {
		t := ""
		if tm := titleAtRe.FindStringSubmatch(m[0]); tm != nil {
			t = tm[1]
		}
		add(m[1], t)
	}
	for _, u := range bareURLRe.FindAllString(calTagRe.ReplaceAllString(h, " "), -1) {
		add(strings.TrimRight(u, ".,;:!؟،"), "")
	}
	return out
}

// addLink records one external video link found in a course (or added by hand).
func addLink(courseID int, course, section, title, raw string, manual bool) bool {
	li, ok := classifyLink(raw)
	if !ok {
		if to := expandShort(raw); to != raw {
			li, ok = classifyLink(to)
		}
		if !ok {
			return false
		}
	}
	title = strings.TrimSpace(title)
	if t := strings.ToLower(title); t == strings.ToLower(raw) || strings.HasPrefix(t, "http") {
		title = ""
	}
	now := time.Now().Unix()
	stMu.Lock()
	defer stMu.Unlock()
	if li.Src == SrcDrive && li.Kind == "folder" {
		if st.DriveFolders == nil {
			st.DriveFolders = map[string]*DriveFolder{}
		}
		if f := st.DriveFolders[li.ID]; f != nil {
			if f.Name == "" && title != "" {
				f.Name = title
			}
			return true
		}
		st.DriveFolders[li.ID] = &DriveFolder{ID: li.ID, RK: li.RK, Name: title, CourseID: courseID, Course: course, Section: section,
			Link: li.URL, Found: now, Manual: manual}
		return true
	}
	key := li.key()
	if r := st.Videos[key]; r != nil {
		if r.Name == "" && title != "" {
			r.Name = sanitizeName(title)
		}
		return true
	}
	r := &VideoRec{Key: key, URL: li.URL, CourseID: courseID, Course: course, Section: section, Name: sanitizeName(title),
		Found: now, Source: li.Src, Link: li.URL, Manual: manual, Status: "link"}
	if li.Src == SrcDrive {
		r.URL = li.ID
		if li.RK != "" {
			r.URL += "?" + li.RK
		}
	}
	if li.downloadable() {
		r.Status = "new"
		if li.Src == SrcWeb && r.Name == "" {
			if pu, err := url.Parse(li.URL); err == nil {
				r.Name, _ = url.PathUnescape(path.Base(pu.Path))
				r.Name = sanitizeName(r.Name)
			}
			r.Resolved = true
		}
		if li.Src == SrcWeb && !isMedia(r.Name) {
			if pu, err := url.Parse(li.URL); err == nil {
				r.Name += filepath.Ext(pu.Path)
			}
		}
		if ytSource(li.Src) {
			if li.Src != SrcYouTube || (manual && title != "") {
				r.Resolved = true // YouTube titles come from oEmbed unless the user typed one
			}
			if r.Name == "" && li.Src != SrcYouTube {
				r.Name = sourceName(li.Src)
			}
		}
	} else if li.Src == SrcYouTube && manual && title != "" {
		r.Resolved = true // keep the title the user typed
	} else if li.Kind == "playlist" {
		r.Resolved = true
		if r.Name == "" {
			r.Name = "قائمة تشغيل على يوتيوب"
		}
	} else if li.Src != SrcYouTube {
		r.Resolved = true
		if r.Name == "" {
			r.Name = sourceName(li.Src)
		}
	}
	st.Videos[key] = r
	return true
}

// ---------- resolving names, sizes and folder contents (after each sync) ----------

var linksBusy atomic.Bool

var webClient = &http.Client{Timeout: 25 * time.Second}

const uaBrowser = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"

func webGet(ctx context.Context, u string, hdr map[string]string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", uaBrowser)
	req.Header.Set("Accept-Language", "ar,en;q=0.8")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	return webClient.Do(req)
}

// resolveLinks fills in titles (YouTube), names and sizes (Drive files) and the contents
// of Drive folders. It runs after every sync and right after a link is added by hand.
func resolveLinks() {
	resolveMu.Lock()
	defer resolveMu.Unlock()
	linksBusy.Store(true)
	defer linksBusy.Store(false)
	var yt, gd []string
	var folders []DriveFolder
	stMu.RLock()
	for k, r := range st.Videos {
		if r.Resolved {
			continue
		}
		switch r.Source {
		case SrcYouTube:
			yt = append(yt, k)
		case SrcDrive:
			if r.FolderID == "" {
				gd = append(gd, k)
			}
		}
	}
	for _, f := range st.DriveFolders {
		folders = append(folders, *f)
	}
	stMu.RUnlock()

	for i, k := range yt {
		if i >= 60 {
			break // the rest next time
		}
		t, err := youtubeTitle(strings.TrimPrefix(k, "yt:"))
		stMu.Lock()
		if r := st.Videos[k]; r != nil {
			if err == nil && t != "" {
				r.Name, r.Resolved = sanitizeName(t), true
			} else if r.Name == "" {
				r.Name = "فيديو على يوتيوب"
			}
			if err == nil {
				r.Resolved = true
			}
		}
		stMu.Unlock()
	}
	for i, k := range gd {
		if i >= 60 {
			break
		}
		stMu.RLock()
		id, rk := driveIDRK(st.Videos[k])
		stMu.RUnlock()
		name, size, err := driveFileInfo(id, rk)
		stMu.Lock()
		if r := st.Videos[k]; r != nil {
			switch {
			case err == nil:
				if name != "" {
					if r.Name == "" || !isMedia(r.Name) {
						r.Name = sanitizeName(name)
					}
					r.Doc = !isMedia(name)
				}
				if size > 0 {
					r.Size = size
				}
				r.Resolved, r.Error = true, ""
				if r.Status == "link" {
					r.Status = "new"
				}
			case errors.Is(err, errDrivePrivate):
				r.Resolved, r.Status, r.Error = true, "link", "الملف غير مشارك للعموم، افتحه من المتصفح"
				if r.Name == "" {
					r.Name = "ملف على Google Drive"
				}
			}
		}
		stMu.Unlock()
	}
	for _, f := range folders {
		if time.Since(time.Unix(f.Checked, 0)) < 20*time.Minute && f.Error == "" {
			continue
		}
		syncDriveFolder(f)
	}
	stMu.Lock()
	// Drive files that turned out to be documents (not videos) and are not in a folder are not lectures to watch
	for k, r := range st.Videos {
		if r.Source == SrcDrive && r.Doc && r.FolderID == "" && r.Status == "new" && !r.Manual {
			delete(st.Videos, k)
		}
	}
	stMu.Unlock()
	saveState()
	writeShortcuts()
	expandPlaylists()
}

func driveIDRK(r *VideoRec) (string, string) {
	if r == nil {
		return "", ""
	}
	id, rk, _ := strings.Cut(r.URL, "?")
	return id, rk
}

func youtubeTitle(id string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	resp, err := webGet(ctx, ytOembed+"?format=json&url="+url.QueryEscape("https://www.youtube.com/watch?v="+id), nil)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var o struct {
		Title string `json:"title"`
	}
	err = json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&o)
	return o.Title, err
}

// Endpoints (variables so tests can point them at a local server).
var (
	ytOembed       = "https://www.youtube.com/oembed"
	driveDLBase    = "https://drive.usercontent.google.com/download"
	driveFolderURL = "https://drive.google.com/embeddedfolderview"
)

func init() {
	// test hook: a local server that imitates YouTube and Google Drive
	if b := os.Getenv("UNIHUB_WEB_TEST"); b != "" {
		ytOembed, driveDLBase, driveFolderURL = b+"/oembed", b+"/download", b+"/embeddedfolderview"
		shortTest = b + "/s/"
	}
}

var errDrivePrivate = errors.New("private")

var (
	formRe   = regexp.MustCompile(`(?is)<form[^>]*id="download-form"[^>]*action="([^"]+)"[^>]*>(.*?)</form>`)
	hiddenRe = regexp.MustCompile(`(?is)<input[^>]*type="hidden"[^>]*name="([^"]+)"[^>]*value="([^"]*)"`)
	ucNameRe = regexp.MustCompile(`(?is)class="uc-name-size"[^>]*>\s*<a[^>]*>(.*?)</a>\s*\(([\d.]+)([KMG])\)`)
)

// driveOpen requests a public Drive file, passing the "can't scan for viruses" page of big
// files. It returns the response of the file itself.
func driveOpen(ctx context.Context, id, rk string, from int64, rangeEnd string) (*http.Response, string, error) {
	q := url.Values{"id": {id}, "export": {"download"}, "confirm": {"t"}}
	if rk != "" {
		q.Set("resourcekey", rk)
	}
	u := driveDLBase + "?" + q.Encode()
	hdr := map[string]string{}
	if from > 0 || rangeEnd != "" {
		hdr["Range"] = fmt.Sprintf("bytes=%d-%s", from, rangeEnd)
	}
	var page string
	for try := 0; try < 2; try++ {
		resp, err := webGet(ctx, u, hdr)
		if err != nil {
			return nil, "", err
		}
		if strings.Contains(resp.Request.URL.Host, "accounts.google.com") || resp.StatusCode == 401 || resp.StatusCode == 403 {
			resp.Body.Close()
			return nil, "", errDrivePrivate
		}
		if resp.StatusCode == 404 {
			resp.Body.Close()
			return nil, "", errors.New("الملف غير موجود على Google Drive (ربما حذفه الدكتور)")
		}
		if !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/html") {
			return resp, page, nil
		}
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		resp.Body.Close()
		page = string(b)
		fm := formRe.FindStringSubmatch(page)
		if fm == nil {
			break
		}
		fq := url.Values{}
		for _, h := range hiddenRe.FindAllStringSubmatch(fm[2], -1) {
			fq.Set(html.UnescapeString(h[1]), html.UnescapeString(h[2]))
		}
		action := html.UnescapeString(fm[1])
		if strings.Contains(action, "?") {
			u = action + "&" + fq.Encode()
		} else {
			u = action + "?" + fq.Encode()
		}
	}
	low := strings.ToLower(page)
	switch {
	case strings.Contains(low, "too many users") || strings.Contains(low, "quota"):
		return nil, page, errors.New("تجاوز الملف حد التنزيل اليومي في جوجل، ستُعاد المحاولة لاحقاً")
	case strings.Contains(low, "accounts.google.com") || strings.Contains(low, "servicelogin") || strings.Contains(low, "request access"):
		return nil, page, errDrivePrivate
	}
	return nil, page, errors.New("لم يسمح Google Drive بتنزيل الملف")
}

// driveFileInfo reads the name and size of a public Drive file without downloading it.
func driveFileInfo(id, rk string) (string, int64, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	resp, page, err := driveOpen(ctx, id, rk, 0, "0")
	if err != nil {
		// the virus-scan page of big files already tells the name and size
		if m := ucNameRe.FindStringSubmatch(page); m != nil {
			n, _ := strconv.ParseFloat(m[2], 64)
			mult := map[string]float64{"K": 1 << 10, "M": 1 << 20, "G": 1 << 30}[strings.ToUpper(m[3])]
			return html.UnescapeString(plainText(m[1])), int64(n * mult), nil
		}
		return "", 0, err
	}
	defer resp.Body.Close()
	name := dispositionName(resp.Header.Get("Content-Disposition"))
	var size int64
	if cr := resp.Header.Get("Content-Range"); cr != "" {
		if i := strings.LastIndex(cr, "/"); i >= 0 {
			size, _ = strconv.ParseInt(cr[i+1:], 10, 64)
		}
	} else if resp.ContentLength > 1 {
		size = resp.ContentLength
	}
	return name, size, nil
}

func dispositionName(cd string) string {
	if cd == "" {
		return ""
	}
	if _, p, err := mime.ParseMediaType(cd); err == nil && p["filename"] != "" {
		return p["filename"]
	}
	if i := strings.Index(strings.ToLower(cd), "filename*=utf-8''"); i >= 0 {
		v := cd[i+len("filename*=utf-8''"):]
		v, _, _ = strings.Cut(v, ";")
		if s, err := url.PathUnescape(v); err == nil {
			return s
		}
	}
	return ""
}

// ---------- Google Drive folders ----------

type driveEntry struct {
	ID, Name string
	Folder   bool
	GDoc     bool // a Google Docs/Slides/Sheets document: opened online only
	Link     string
}

var (
	entrySplitRe = regexp.MustCompile(`(?i)<div[^>]*class="flip-entry"`)
	entryIDRe    = regexp.MustCompile(`(?i)id="entry-([A-Za-z0-9_-]+)"`)
	entryHrefRe  = regexp.MustCompile(`(?i)<a[^>]*href="([^"]+)"`)
	entryTitleRe = regexp.MustCompile(`(?is)class="flip-entry-title"[^>]*>(.*?)</div>`)
	pageTitleRe  = regexp.MustCompile(`(?is)<title>(.*?)</title>`)
)

// listDriveFolder reads a public folder through Google's embeddable folder view.
func listDriveFolder(id, rk string) (string, []driveEntry, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	q := url.Values{"id": {id}}
	if rk != "" {
		q.Set("resourcekey", rk)
	}
	resp, err := webGet(ctx, driveFolderURL+"?"+q.Encode(), nil)
	if err != nil {
		return "", nil, errors.New("تعذر الاتصال بـ Google Drive")
	}
	defer resp.Body.Close()
	if strings.Contains(resp.Request.URL.Host, "accounts.google.com") || resp.StatusCode == 401 || resp.StatusCode == 403 {
		return "", nil, errDrivePrivate
	}
	if resp.StatusCode == 404 {
		return "", nil, errors.New("المجلد غير موجود على Google Drive")
	}
	if resp.StatusCode != 200 {
		return "", nil, fmt.Errorf("Google Drive: HTTP %d", resp.StatusCode)
	}
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	page := string(b)
	title := ""
	if m := pageTitleRe.FindStringSubmatch(page); m != nil {
		title = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(html.UnescapeString(m[1])), "- Google Drive"))
		title = strings.TrimSpace(strings.TrimSuffix(title, "– Google Drive"))
	}
	if !strings.Contains(page, "flip-entry") && (strings.Contains(page, "ServiceLogin") || strings.Contains(page, "accounts.google.com")) {
		return "", nil, errDrivePrivate
	}
	var out []driveEntry
	parts := entrySplitRe.Split(page, -1)
	for _, p := range parts[1:] {
		m := entryIDRe.FindStringSubmatch(p)
		if m == nil {
			continue
		}
		e := driveEntry{ID: m[1]}
		if t := entryTitleRe.FindStringSubmatch(p); t != nil {
			e.Name = strings.TrimSpace(html.UnescapeString(calTagRe.ReplaceAllString(t[1], "")))
		}
		if h := entryHrefRe.FindStringSubmatch(p); h != nil {
			e.Link = html.UnescapeString(h[1])
			low := strings.ToLower(e.Link)
			e.Folder = strings.Contains(low, "/folders/") || strings.Contains(low, "folderview")
			e.GDoc = strings.Contains(low, "docs.google.com/document") || strings.Contains(low, "docs.google.com/presentation") ||
				strings.Contains(low, "docs.google.com/spreadsheets") || strings.Contains(low, "docs.google.com/forms")
		}
		if e.Name == "" {
			continue
		}
		out = append(out, e)
	}
	return title, out, nil
}

// syncDriveFolder lists a folder (and its subfolders) and records its files.
func syncDriveFolder(f DriveFolder) {
	type job struct {
		id, rk, rel string
		depth       int
	}
	queue := []job{{f.ID, f.RK, "", 0}}
	files := 0
	var ferr error
	title := ""
	seen := map[string]bool{}
	for len(queue) > 0 && files < 800 {
		j := queue[0]
		queue = queue[1:]
		if seen[j.id] {
			continue
		}
		seen[j.id] = true
		t, entries, err := listDriveFolder(j.id, j.rk)
		if err != nil {
			if j.depth == 0 {
				ferr = err
				break
			}
			continue
		}
		if j.depth == 0 {
			title = t
		}
		for _, e := range entries {
			if e.Folder {
				if j.depth < 4 {
					queue = append(queue, job{e.ID, "", path.Join(j.rel, sanitizeName(e.Name)), j.depth + 1})
				}
				continue
			}
			files++
			addDriveFolderFile(f, e, j.rel)
		}
	}
	stMu.Lock()
	if x := st.DriveFolders[f.ID]; x != nil {
		x.Checked = time.Now().Unix()
		switch {
		case ferr == nil:
			x.Error, x.Files = "", files
			if title != "" && (x.Name == "" || strings.HasPrefix(strings.ToLower(x.Name), "http")) {
				x.Name = title
			}
		case errors.Is(ferr, errDrivePrivate):
			x.Error = "المجلد غير مشارك للعموم، افتحه من المتصفح بحساب جوجل"
		default:
			x.Error = ferr.Error()
		}
	}
	stMu.Unlock()
	if ferr != nil && !errors.Is(ferr, errDrivePrivate) {
		log.Println("drive folder:", ferr)
	}
}

func addDriveFolderFile(f DriveFolder, e driveEntry, rel string) {
	key := "gd:" + e.ID
	stMu.Lock()
	defer stMu.Unlock()
	if r := st.Videos[key]; r != nil {
		if r.FolderID == "" {
			r.FolderID, r.Folder = f.ID, rel
		}
		if r.Name == "" || r.Name == "ملف على Google Drive" {
			r.Name = sanitizeName(e.Name)
		}
		return
	}
	r := &VideoRec{Key: key, URL: e.ID, CourseID: f.CourseID, Course: f.Course, Section: f.Section, Name: sanitizeName(e.Name),
		Found: time.Now().Unix(), Source: SrcDrive, Link: e.Link, FolderID: f.ID, Folder: rel, Status: "new", Doc: !isMedia(e.Name)}
	if r.Link == "" {
		r.Link = "https://drive.google.com/file/d/" + e.ID + "/view"
	}
	if e.GDoc {
		r.Status, r.Resolved = "link", true // Google Docs can't be downloaded as a file here; open them online
	}
	st.Videos[key] = r
}

// writeShortcuts puts an Internet shortcut for every watch-online lecture into the course's
// videos folder on Windows, so the folder tree has them too. Existing files are never touched.
func writeShortcuts() {
	if runtime.GOOS != "windows" {
		return
	}
	type sc struct{ dir, name, link string }
	var list []sc
	stMu.Lock()
	folders := map[int]string{}
	for _, cr := range st.Courses {
		folders[cr.ID] = cr.Folder
	}
	for _, r := range st.Videos {
		if r.Status != "link" || r.Link == "" || r.Shortcut || r.Name == "" || folders[r.CourseID] == "" {
			continue
		}
		if r.Source == SrcYouTube && !r.Resolved {
			continue // wait for the real title
		}
		r.Shortcut = true
		list = append(list, sc{filepath.Join(folders[r.CourseID], CatVideos, "روابط للمشاهدة"), r.Name, r.Link})
	}
	stMu.Unlock()
	for _, s := range list {
		os.MkdirAll(s.dir, 0o755)
		p := filepath.Join(s.dir, sanitizeName(strings.TrimSuffix(s.name, ".url"))+".url")
		if _, err := os.Stat(p); err == nil {
			continue
		}
		os.WriteFile(p, []byte("[InternetShortcut]\r\nURL="+s.link+"\r\n"), 0o644)
	}
}

func applyManualLinks(c Config) {
	for _, l := range c.VideoLinks {
		addLink(l.CourseID, l.Course, "روابط أضفتها", l.Title, l.URL, true)
	}
}

func setWatched(keys []string, on bool) {
	want := map[string]bool{}
	for _, k := range keys {
		want[k] = true
	}
	stMu.Lock()
	for _, r := range st.Videos {
		if want[r.Key] {
			r.Watched = on
		}
	}
	stMu.Unlock()
	saveState()
}

// driveFolderList is what the videos page shows for each shared folder.
func driveFolderList() []DriveFolder {
	stMu.RLock()
	defer stMu.RUnlock()
	out := make([]DriveFolder, 0, len(st.DriveFolders))
	for _, f := range st.DriveFolders {
		out = append(out, *f)
	}
	return out
}

func registerVideoLinkRoutes(mux *http.ServeMux) {
	mux.HandleFunc("/api/videos/addlink", func(w http.ResponseWriter, r *http.Request) {
		var req VideoLink
		if readBody(r, &req) != nil {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		req.URL, req.Title = strings.TrimSpace(req.URL), strings.TrimSpace(req.Title)
		li, ok := classifyLink(req.URL)
		if !ok {
			writeErr(w, 400, "هذا الرابط ليس فيديو أو مجلد Google Drive معروفاً. الروابط المدعومة: يوتيوب، Google Drive (ملف أو مجلد)، Vimeo، Zoom، Microsoft Stream، أو رابط مباشر لملف فيديو")
			return
		}
		if len([]rune(req.Title)) > 200 {
			req.Title = string([]rune(req.Title)[:200])
		}
		stMu.RLock()
		req.Course = ""
		for _, cr := range st.Courses {
			if cr.ID == req.CourseID {
				req.Course = cr.Name
			}
		}
		stMu.RUnlock()
		if req.Course == "" {
			req.CourseID, req.Course = 0, "روابط عامة"
		}
		req.Added = time.Now().Unix()
		dup := false
		err := updateConfig(func(c *Config) {
			for _, l := range c.VideoLinks {
				if l2, ok := classifyLink(l.URL); ok && l2.key() == li.key() {
					dup = true
					return
				}
			}
			c.VideoLinks = append(c.VideoLinks, req)
		})
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		addLink(req.CourseID, req.Course, "روابط أضفتها", req.Title, req.URL, true)
		saveState()
		go func() {
			resolveLinks()
			if videoMode(getConfig()) == "auto" {
				queueVideos(nil, false)
			}
		}()
		writeJSON(w, map[string]any{"ok": true, "dup": dup, "folder": li.Kind == "folder" && li.Src == SrcDrive, "key": li.key()})
	})
	mux.HandleFunc("/api/videos/removelink", func(w http.ResponseWriter, r *http.Request) {
		// removes a link the user added (and what was listed from it); downloaded files stay on disk
		var req struct {
			Key string `json:"key"`
		}
		if readBody(r, &req) != nil || req.Key == "" {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		err := updateConfig(func(c *Config) {
			out := c.VideoLinks[:0]
			for _, l := range c.VideoLinks {
				if li, ok := classifyLink(l.URL); ok && li.key() == req.Key {
					continue
				}
				out = append(out, l)
			}
			c.VideoLinks = out
		})
		if err != nil {
			writeErr(w, 500, err.Error())
			return
		}
		stMu.Lock()
		if strings.HasPrefix(req.Key, "gdf:") {
			id := strings.TrimPrefix(req.Key, "gdf:")
			if f := st.DriveFolders[id]; f != nil && f.Manual {
				delete(st.DriveFolders, id)
				for k, v := range st.Videos {
					if v.FolderID == id && v.Status != "done" && v.Status != "downloading" {
						delete(st.Videos, k)
					}
				}
			}
		} else if v := st.Videos[req.Key]; v != nil && v.Manual && v.Status != "done" && v.Status != "downloading" {
			delete(st.Videos, req.Key)
		}
		stMu.Unlock()
		saveState()
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/videos/watched", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Keys []string `json:"keys"`
			On   bool     `json:"on"`
		}
		if readBody(r, &req) != nil || len(req.Keys) == 0 {
			writeErr(w, 400, "طلب غير صالح")
			return
		}
		setWatched(req.Keys, req.On)
		writeJSON(w, map[string]any{"ok": true})
	})
	mux.HandleFunc("/api/videos/refresh", func(w http.ResponseWriter, r *http.Request) {
		// re-read the Drive folders now
		stMu.Lock()
		for _, f := range st.DriveFolders {
			f.Checked = 0
		}
		stMu.Unlock()
		go resolveLinks()
		writeJSON(w, map[string]any{"ok": true})
	})
}
