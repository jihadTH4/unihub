package main

import (
	"archive/zip"
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// YouTube, Vimeo and Zoom videos are downloaded on the computer with yt-dlp, the open-source
// downloader that keeps up with YouTube's changes. UniHub fetches the tools it needs by itself
// the first time (from their official GitHub releases, each checked against the published
// SHA-256), keeps them in <data>/tools and refreshes yt-dlp once a day:
//   - yt-dlp           the downloader (onedir build: no temporary unpacking on every run)
//   - deno             JavaScript runtime YouTube now needs (yt-dlp solves its challenges with it)
//   - ffmpeg           joins the separate HD video and audio streams (only for 720p and up)
// Phones keep these videos as links to watch online.

type ytTool struct {
	Name   string // folder under tools/
	Exe    string // file to look for inside the folder
	Zip    string // download URL
	Sums   string // checksum list URL
	Asset  string // name of the zip in the checksum list
	Every  time.Duration
	Title  string
	Approx int64 // shown before the size is known
}

var (
	toolsBase = "https://github.com"
	toolYTDLP = ytTool{Name: "yt-dlp", Exe: "yt-dlp.exe", Zip: "/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_win.zip",
		Sums: "/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS", Asset: "yt-dlp_win.zip", Every: 24 * time.Hour,
		Title: "أداة التنزيل yt-dlp", Approx: 25 << 20}
	toolDeno = ytTool{Name: "deno", Exe: "deno.exe", Zip: "/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip",
		Sums: "/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip.sha256sum", Asset: "deno-x86_64-pc-windows-msvc.zip",
		Every: 30 * 24 * time.Hour, Title: "مكوّن يوتيوب (Deno)", Approx: 45 << 20}
	toolFFmpeg = ytTool{Name: "ffmpeg", Exe: "ffmpeg.exe", Zip: "/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl-shared.zip",
		Sums: "/yt-dlp/FFmpeg-Builds/releases/download/latest/checksums.sha256", Asset: "ffmpeg-master-latest-win64-gpl-shared.zip",
		Every: 0, Title: "أداة دمج الصوت والصورة (FFmpeg)", Approx: 90 << 20}

	toolsMu   sync.Mutex
	tMu       sync.Mutex
	toolsBusy string // title of the tool being prepared (for the page)
	toolsErr  string
)

func init() {
	if b := os.Getenv("UNIHUB_TOOLS_BASE"); b != "" { // tests: a local copy of the release files
		toolsBase = strings.TrimRight(b, "/")
	}
}

// ytdlpSupported: the computer app downloads these videos; phones open them online.
func ytdlpSupported() bool {
	return os.Getenv("UNIHUB_YTDLP") != "" || runtime.GOOS == "windows" || os.Getenv("UNIHUB_TOOLS_BASE") != ""
}

// ytSource: sources yt-dlp can download.
func ytSource(src string) bool {
	return src == SrcYouTube || src == SrcVimeo || src == SrcZoom
}

func toolsDir() string { return filepath.Join(dataDir, "tools") }

type toolState struct {
	Hash    string `json:"hash"`
	Checked int64  `json:"checked"`
}

func loadToolStates() map[string]toolState {
	m := map[string]toolState{}
	if b, err := os.ReadFile(filepath.Join(toolsDir(), "tools.json")); err == nil {
		_ = json.Unmarshal(b, &m)
	}
	return m
}

func saveToolStates(m map[string]toolState) {
	b, _ := json.MarshalIndent(m, "", "  ")
	_ = os.WriteFile(filepath.Join(toolsDir(), "tools.json"), b, 0o644)
}

// findExe looks for the program inside a tool folder (zips keep it in a subfolder).
func findExe(dir, exe string) string {
	found := ""
	filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err != nil || found != "" {
			return nil
		}
		if !d.IsDir() && strings.EqualFold(d.Name(), exe) {
			found = p
		}
		return nil
	})
	return found
}

// toolReady: path of an installed tool, or "".
func toolReady(t ytTool) string {
	return findExe(filepath.Join(toolsDir(), t.Name), t.Exe)
}

var hexRe = regexp.MustCompile(`(?i)\b[0-9a-f]{64}\b`)

// expectedHash reads the published SHA-256 of the asset.
func expectedHash(ctx context.Context, t ytTool) (string, error) {
	req, _ := http.NewRequestWithContext(ctx, "GET", toolsBase+t.Sums, nil)
	resp, err := (&http.Client{Timeout: 40 * time.Second}).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return hashFor(string(b), t.Asset)
}

// hashFor reads a checksum file in any of the usual layouts: "<hash>  <file>" lists (sha256sum,
// with or without "*" or a folder), or a file holding the hash of this one asset only
// (also PowerShell's "Hash : …" output).
func hashFor(text, asset string) (string, error) {
	base := func(s string) string {
		s = strings.Trim(s, "*\"'")
		if i := strings.LastIndexAny(s, "/\\"); i >= 0 {
			s = s[i+1:]
		}
		return s
	}
	for _, l := range strings.Split(text, "\n") {
		h := hexRe.FindString(l)
		if h == "" {
			continue
		}
		for _, f := range strings.Fields(l) {
			if base(f) == asset {
				return strings.ToLower(h), nil
			}
		}
	}
	all := map[string]bool{}
	for _, h := range hexRe.FindAllString(text, -1) {
		all[strings.ToLower(h)] = true
	}
	if len(all) == 1 {
		for h := range all {
			return h, nil
		}
	}
	return "", errors.New("لم يُعثر على بصمة الملف")
}

// ensureTool installs or refreshes one tool and returns the program's path.
func ensureTool(ctx context.Context, t ytTool, progress func(done, total int64)) (string, error) {
	exe := toolReady(t)
	states := loadToolStates()
	s := states[t.Name]
	if exe != "" && (t.Every == 0 || time.Since(time.Unix(s.Checked, 0)) < t.Every) {
		return exe, nil
	}
	want, err := expectedHash(ctx, t)
	if err != nil {
		if exe != "" {
			return exe, nil // offline: keep using the copy we have
		}
		return "", fmt.Errorf("تعذر تجهيز %s: %v", t.Title, err)
	}
	if exe != "" && want == s.Hash {
		s.Checked = time.Now().Unix()
		states[t.Name] = s
		saveToolStates(states)
		return exe, nil
	}
	if err := installTool(ctx, t, want, progress); err != nil {
		if exe != "" {
			log.Println("tools: update failed, keeping the old copy:", t.Name, err)
			return exe, nil
		}
		return "", fmt.Errorf("تعذر تجهيز %s: %v", t.Title, err)
	}
	states = loadToolStates()
	states[t.Name] = toolState{Hash: want, Checked: time.Now().Unix()}
	saveToolStates(states)
	if exe = toolReady(t); exe == "" {
		return "", fmt.Errorf("تعذر تجهيز %s", t.Title)
	}
	return exe, nil
}

func installTool(ctx context.Context, t ytTool, want string, progress func(done, total int64)) error {
	dir := toolsDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp := filepath.Join(dir, t.Name+".zip.tmp")
	defer os.Remove(tmp)
	req, _ := http.NewRequestWithContext(ctx, "GET", toolsBase+t.Zip, nil)
	resp, err := (&http.Client{}).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	h := sha256.New()
	total := resp.ContentLength
	if total <= 0 {
		total = t.Approx
	}
	var done int64
	buf := make([]byte, 256<<10)
	stall := time.AfterFunc(90*time.Second, func() { resp.Body.Close() })
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			stall.Reset(90 * time.Second)
			f.Write(buf[:n])
			h.Write(buf[:n])
			done += int64(n)
			if progress != nil {
				progress(done, total)
			}
		}
		if rerr != nil {
			if rerr != io.EOF {
				stall.Stop()
				f.Close()
				return errors.New("انقطع الاتصال أثناء التنزيل")
			}
			break
		}
	}
	stall.Stop()
	f.Close()
	if got := hex.EncodeToString(h.Sum(nil)); got != want {
		return errors.New("الملف المنزّل لا يطابق البصمة المنشورة، لم يُستخدم")
	}
	newDir := filepath.Join(dir, t.Name+".new")
	os.RemoveAll(newDir)
	if err := unzipTo(tmp, newDir); err != nil {
		os.RemoveAll(newDir)
		return err
	}
	cur, old := filepath.Join(dir, t.Name), filepath.Join(dir, t.Name+".old")
	os.RemoveAll(old)
	if _, err := os.Stat(cur); err == nil {
		if err := retryRename(cur, old); err != nil {
			os.RemoveAll(newDir)
			return err // in use right now: try again next time
		}
	}
	if err := retryRename(newDir, cur); err != nil {
		os.Rename(old, cur)
		return err
	}
	os.RemoveAll(old)
	return nil
}

// retryRename: antivirus programs briefly lock files that were just written.
func retryRename(a, b string) (err error) {
	for i := 0; i < 10; i++ {
		if err = os.Rename(a, b); err == nil {
			return nil
		}
		time.Sleep(time.Duration(300*(i+1)) * time.Millisecond)
	}
	return err
}

// unzipTo extracts a zip, refusing paths that would leave the target folder.
func unzipTo(zipPath, dst string) error {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return err
	}
	defer zr.Close()
	for _, zf := range zr.File {
		p := filepath.Join(dst, filepath.FromSlash(zf.Name))
		if rel, err := filepath.Rel(dst, p); err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return errors.New("ملف مضغوط غير صالح")
		}
		if zf.FileInfo().IsDir() {
			os.MkdirAll(p, 0o755)
			continue
		}
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return err
		}
		rc, err := zf.Open()
		if err != nil {
			return err
		}
		out, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
		if err != nil {
			rc.Close()
			return err
		}
		_, err = io.Copy(out, rc)
		rc.Close()
		out.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

// ytTools prepares what this download needs; HD needs ffmpeg (if it can't be had, the best
// single-file quality is used instead).
func ytTools(ctx context.Context, src, quality string) (ytdlp, deno, ffmpeg string, err error) {
	toolsMu.Lock()
	defer toolsMu.Unlock()
	setBusy := func(t ytTool) func(done, total int64) {
		return func(done, total int64) {
			vpMu.Lock()
			vidProg.Stage, vidProg.Name, vidProg.Done, vidProg.Total = "tools", t.Title, done, total
			vpMu.Unlock()
		}
	}
	defer func() {
		vpMu.Lock()
		vidProg.Stage = ""
		vpMu.Unlock()
		setTools("", "-")
	}()
	if p := os.Getenv("UNIHUB_YTDLP"); p != "" { // tests and developers: a yt-dlp already installed
		return p, "", os.Getenv("UNIHUB_FFMPEG"), nil
	}
	setTools(toolYTDLP.Title, "-")
	if ytdlp, err = ensureTool(ctx, toolYTDLP, setBusy(toolYTDLP)); err != nil {
		log.Println("tools:", err)
		setTools("-", err.Error())
		return
	}
	if src == SrcYouTube {
		setTools(toolDeno.Title, "-")
		if deno, err = ensureTool(ctx, toolDeno, setBusy(toolDeno)); err != nil {
			log.Println("tools:", err) // older formats may still work without it
			err = nil
		}
	}
	if quality != "360" {
		setTools(toolFFmpeg.Title, "-")
		var e error
		if ffmpeg, e = ensureTool(ctx, toolFFmpeg, setBusy(toolFFmpeg)); e != nil {
			log.Println("tools:", e)
		}
	}
	setTools("-", "")
	return
}

// videoQuality: 360 | 720 | 1080 (default 720: slides stay readable).
func videoQuality(c Config) string {
	switch c.VideoQuality {
	case "360", "720", "1080":
		return c.VideoQuality
	}
	return "720"
}

func ytFormat(q string, merge bool) string {
	if !merge {
		return fmt.Sprintf("b[height<=%s][ext=mp4]/b[height<=%s]/b[ext=mp4]/b", q, q)
	}
	return fmt.Sprintf("bv*[height<=%s][ext=mp4]+ba[ext=m4a]/bv*[height<=%s]+ba/b[height<=%s]/bv*+ba/b", q, q, q)
}

var (
	ytFinalExt = map[string]bool{"mp4": true, "mkv": true, "webm": true, "m4a": true, "mov": true, "mp3": true, "opus": true, "flv": true, "3gp": true}
	ytFmtRe    = regexp.MustCompile(`^f[\w-]+\.\w+(\.part)?$`)
)

// ytPartials: our unfinished pieces of one download (base = folder + file name without extension).
func ytPartials(base string) []string {
	dir, prefix := filepath.Dir(base), filepath.Base(base)+"."
	ents, _ := os.ReadDir(dir)
	var out []string
	for _, e := range ents {
		n := e.Name()
		if e.IsDir() || !strings.HasPrefix(n, prefix) {
			continue
		}
		rest := n[len(prefix):]
		if strings.HasSuffix(rest, ".part") || strings.HasSuffix(rest, ".ytdl") || strings.Contains(rest, ".part-Frag") ||
			ytFmtRe.MatchString(rest) || strings.HasPrefix(rest, "temp.") {
			out = append(out, filepath.Join(dir, n))
		}
	}
	return out
}

// ytFinal: the finished file of a download, if there is one.
func ytFinal(base string) string {
	dir, prefix := filepath.Dir(base), filepath.Base(base)+"."
	ents, _ := os.ReadDir(dir)
	for _, e := range ents {
		n := e.Name()
		if !e.IsDir() && strings.HasPrefix(n, prefix) && ytFinalExt[strings.ToLower(n[len(prefix):])] {
			return filepath.Join(dir, n)
		}
	}
	return ""
}

func ytCleanup(base string) {
	for _, p := range ytPartials(base) {
		os.Remove(p)
	}
}

// partSize: bytes already downloaded of an unfinished download.
func partSize(r *VideoRec) int64 {
	if strings.HasSuffix(r.Part, ".yt") {
		var n int64
		for _, p := range ytPartials(strings.TrimSuffix(r.Part, ".yt")) {
			if fi, err := os.Stat(p); err == nil {
				n += fi.Size()
			}
		}
		return n
	}
	if fi, err := os.Stat(r.Part); err == nil {
		return fi.Size()
	}
	return 0
}

func ytMessage(lines []string) string {
	msg := ""
	for _, l := range lines {
		if strings.HasPrefix(l, "ERROR:") {
			msg = strings.TrimSpace(strings.TrimPrefix(l, "ERROR:"))
		}
	}
	low := strings.ToLower(msg)
	switch {
	case msg == "":
		if len(lines) > 0 {
			msg = lines[len(lines)-1]
		}
	case strings.Contains(low, "private video"):
		return "الفيديو خاص، لا يمكن تنزيله"
	case strings.Contains(low, "confirm your age") || strings.Contains(low, "members-only") || strings.Contains(low, "join this channel"):
		return "الفيديو يحتاج تسجيل دخول في يوتيوب، افتحه من المتصفح"
	case strings.Contains(low, "not a bot"):
		return "طلب يوتيوب التحقق مؤقتاً، ستُعاد المحاولة لاحقاً"
	case strings.Contains(low, "video unavailable") || strings.Contains(low, "has been removed") || strings.Contains(low, "does not exist"):
		return "الفيديو لم يعد متاحاً على الموقع"
	case strings.Contains(low, "live event") || strings.Contains(low, "premieres in"):
		return "البث لم يبدأ بعد، سيُنزّل بعد انتهائه"
	case strings.Contains(low, "unable to download") || strings.Contains(low, "timed out") || strings.Contains(low, "connection"):
		return "انقطع الاتصال أثناء التنزيل، سيُستكمل لاحقاً"
	case strings.Contains(low, "passcode") || strings.Contains(low, "password"):
		return "التسجيل محمي بكلمة مرور، افتحه من المتصفح"
	}
	if len([]rune(msg)) > 160 {
		msg = string([]rune(msg)[:160]) + "…"
	}
	return "تعذر تنزيل الفيديو: " + redact(msg)
}

func ytNum(s string) int64 {
	f, err := strconv.ParseFloat(s, 64)
	if err != nil || f < 0 {
		return 0
	}
	return int64(f)
}

// downloadYT downloads one YouTube / Vimeo / Zoom video into dir.
func downloadYT(r *VideoRec, dir string, t int64) error {
	c := getConfig()
	q := videoQuality(c)
	name := strings.TrimSpace(r.Name)
	if ext := filepath.Ext(name); ytFinalExt[strings.TrimPrefix(strings.ToLower(ext), ".")] {
		name = strings.TrimSuffix(name, ext)
	}
	id := r.Key[strings.Index(r.Key, ":")+1:]
	if name == "" && r.Source == SrcYouTube {
		if tt, err := youtubeTitle(id); err == nil && tt != "" {
			name = tt
			stMu.Lock()
			if x := st.Videos[r.Key]; x != nil {
				x.Name, x.Resolved = sanitizeName(tt), true
			}
			stMu.Unlock()
		}
	}
	if name == "" {
		name = sourceName(r.Source) + " " + id
	}
	base := filepath.Join(dir, datePrefix(t)+sanitizeName(name))
	if len(ytPartials(base)) == 0 && ytFinal(base) != "" {
		for i := 2; ; i++ { // a different file already has this name
			b := fmt.Sprintf("%s (%d)", base, i)
			if ytFinal(b) == "" {
				base = b
				break
			}
		}
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	vpMu.Lock()
	vidStopped.Store(false)
	vidAction = ""
	vidCancel = cancel
	vidProg = VideoProgress{Running: true, Key: r.Key, Name: r.Name}
	vpMu.Unlock()
	defer func() { vpMu.Lock(); vidCancel = nil; vpMu.Unlock() }()

	stopped := func() bool { return ctx.Err() != nil && vidStopped.Load() }
	ytdlp, deno, ffmpeg, err := ytTools(ctx, r.Source, q)
	if err != nil {
		if stopped() {
			return context.Canceled
		}
		return err
	}
	vpMu.Lock()
	vidProg = VideoProgress{Running: true, Key: r.Key, Name: r.Name}
	vpMu.Unlock()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	stMu.Lock()
	if x := st.Videos[r.Key]; x != nil {
		x.Part = base + ".yt"
	}
	stMu.Unlock()

	link := r.Link
	if link == "" {
		link = r.URL
	}
	cache := filepath.Join(toolsDir(), "cache")
	args := []string{"--ignore-config", "--no-playlist", "--newline", "--progress", "--no-mtime", "--encoding", "utf-8",
		"--retries", "10", "--fragment-retries", "10", "--cache-dir", cache,
		"--progress-template", "download:UHP %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s",
		"--print", "after_move:UHF %(filepath)s",
		"-f", ytFormat(q, ffmpeg != ""), "-o", base + ".%(ext)s"}
	if deno != "" {
		args = append(args, "--js-runtimes", "deno:"+deno)
	}
	if ffmpeg != "" {
		args = append(args, "--ffmpeg-location", filepath.Dir(ffmpeg), "--merge-output-format", "mp4")
	}
	args = append(args, "--", link)
	cmd := hidden(exec.CommandContext(ctx, ytdlp, args...))
	cmd.Cancel = func() error { return killTree(cmd) }
	cmd.WaitDelay = 8 * time.Second
	cmd.Env = append(os.Environ(), "PYTHONIOENCODING=utf-8", "PYTHONUTF8=1")
	pr, pw := io.Pipe()
	cmd.Stdout, cmd.Stderr = pw, pw
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("تعذر تشغيل أداة التنزيل: %v", err)
	}
	waitErr := make(chan error, 1)
	go func() { waitErr <- cmd.Wait(); pw.Close() }()

	// a download that shows no progress for 3 minutes is stopped; the next try continues it
	var stalled bool
	var smu sync.Mutex
	stall := time.AfterFunc(3*time.Minute, func() { smu.Lock(); stalled = true; smu.Unlock(); cancel() })
	defer stall.Stop()

	var tail []string
	final := ""
	var base0, prevDone, prevTotal int64
	sc := bufio.NewScanner(pr)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		stall.Reset(3 * time.Minute)
		switch {
		case strings.HasPrefix(line, "UHP "):
			f := strings.Fields(line)
			if len(f) < 5 {
				continue
			}
			done, total, est, speed := ytNum(f[1]), ytNum(f[2]), ytNum(f[3]), ytNum(f[4])
			if total == 0 {
				total = est
			}
			if prevDone > 1<<20 && done < prevDone/2 { // the next stream (audio after video) started
				base0 += prevTotal
			}
			prevDone, prevTotal = done, total
			vpMu.Lock()
			vidProg.Done, vidProg.Total, vidProg.Speed = base0+done, base0+total, speed
			vpMu.Unlock()
		case strings.HasPrefix(line, "UHF "):
			final = strings.TrimSpace(strings.TrimPrefix(line, "UHF "))
		default:
			tail = append(tail, line)
			if len(tail) > 30 {
				tail = tail[1:]
			}
		}
	}
	err = <-waitErr
	if stopped() {
		return context.Canceled // paused or cancelled by the user
	}
	smu.Lock()
	st0 := stalled
	smu.Unlock()
	if st0 {
		return errors.New("توقف التنزيل عن التقدم، سيُستكمل لاحقاً")
	}
	if err != nil {
		n := len(tail)
		log.Println("yt-dlp failed:", r.Key, err, "|", redact(strings.Join(tail[max(0, n-6):], " | ")))
		return errors.New(ytMessage(tail))
	}
	if final == "" || !strings.HasPrefix(filepath.Clean(final), filepath.Clean(dir)) {
		final = ytFinal(base)
	}
	fi, err := os.Stat(final)
	if final == "" || err != nil {
		return errors.New(ytMessage(append(tail, "ERROR: لم يُعثر على الملف بعد التنزيل")))
	}
	markFromWeb(final, link)
	stMu.Lock()
	if x := st.Videos[r.Key]; x != nil {
		x.Status, x.LocalPath, x.Error, x.Updated, x.Part = "done", final, "", false, ""
		x.Name = name + filepath.Ext(final)
		x.Size = fi.Size()
	}
	st.Files[r.Key] = &FileRec{Key: r.Key, LocalPath: final, CourseID: r.CourseID, Course: r.Course, Category: CatVideos,
		Name: filepath.Base(final), Section: r.Section, TimeModified: r.TimeModified, Size: fi.Size(), Downloaded: time.Now().Unix()}
	stMu.Unlock()
	return nil
}

// expandPlaylists lists the videos of YouTube playlists (a teacher often shares one playlist for
// the whole course): each video then appears on its own and can be downloaded. Re-read every 12 h.
func expandPlaylists() {
	if !ytdlpSupported() {
		return
	}
	type pl struct {
		key, link, course, section string
		courseID                   int
		manual                     bool
	}
	var list []pl
	stMu.RLock()
	for k, r := range st.Videos {
		if strings.HasPrefix(k, "ytl:") && r.Status != "hidden" && time.Since(time.Unix(r.Checked, 0)) > 12*time.Hour {
			list = append(list, pl{k, r.Link, r.Course, r.Section, r.CourseID, r.Manual})
		}
	}
	stMu.RUnlock()
	if len(list) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	exe := os.Getenv("UNIHUB_YTDLP")
	if exe == "" {
		toolsMu.Lock()
		var err error
		exe, err = ensureTool(ctx, toolYTDLP, nil)
		toolsMu.Unlock()
		if err != nil {
			log.Println("playlists:", err)
			return
		}
	}
	for _, p := range list {
		c, cancel1 := context.WithTimeout(ctx, 90*time.Second)
		cmd := hidden(exec.CommandContext(c, exe, "--ignore-config", "--flat-playlist", "--encoding", "utf-8", "--playlist-end", "300",
			"--print", "UHL %(id)s\t%(playlist_title)s\t%(title)s", "--", p.link))
		cmd.Cancel = func() error { return killTree(cmd) }
		cmd.Env = append(os.Environ(), "PYTHONIOENCODING=utf-8", "PYTHONUTF8=1")
		out, err := cmd.Output()
		cancel1()
		title, n := "", 0
		for _, line := range strings.Split(string(out), "\n") {
			f := strings.SplitN(strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line), "UHL ")), "\t", 3)
			if !strings.HasPrefix(strings.TrimSpace(line), "UHL ") || len(f) < 3 || !ytVideoID(f[0]) {
				continue
			}
			if title == "" && f[1] != "NA" {
				title = f[1]
			}
			vt := f[2]
			if vt == "NA" || vt == "[Private video]" || vt == "[Deleted video]" {
				continue
			}
			sec := "قائمة تشغيل"
			if title != "" {
				sec += ": " + title
			}
			addLink(p.courseID, p.course, sec, vt, "https://www.youtube.com/watch?v="+f[0], p.manual)
			stMu.Lock()
			if r := st.Videos["yt:"+f[0]]; r != nil && !r.Resolved {
				r.Name, r.Resolved = sanitizeName(vt), true
			}
			stMu.Unlock()
			n++
		}
		stMu.Lock()
		if r := st.Videos[p.key]; r != nil {
			r.Checked = time.Now().Unix()
			if n > 0 {
				r.Count, r.Error = n, ""
				if title != "" {
					r.Name = sanitizeName(title)
				}
			} else if err != nil {
				r.Error = "تعذرت قراءة قائمة التشغيل، ستُعاد المحاولة لاحقاً"
				r.Checked = time.Now().Add(-11 * time.Hour).Unix() // retry in an hour
			}
		}
		stMu.Unlock()
		log.Printf("playlist %s: %d videos", p.key, n)
	}
	saveState()
}

// enableYTDownloads turns the YouTube / Vimeo / Zoom links found before this version into
// downloadable videos (they used to be watch-only).
func enableYTDownloads() {
	stMu.Lock()
	n := 0
	// before 1.9.2, embedded playlists ("embed/videoseries") and live embeds were read as videos
	// with the id "videoseries" / "live_stream", whose link led to YouTube's home page
	for _, bad := range []string{"yt:videoseries", "yt:live_stream"} {
		if r := st.Videos[bad]; r != nil && r.Status != "done" && r.Status != "downloading" {
			delete(st.Videos, bad)
			n++
		}
	}
	n += repairVideoLinks()
	for _, r := range st.Videos {
		if !ytdlpSupported() || !ytSource(r.Source) || strings.HasPrefix(r.Key, "ytl:") {
			continue
		}
		if r.Status == "link" {
			r.Status = "new"
			n++
		} else if r.Status == "hidden" && r.Prev == "link" {
			r.Prev = "new"
		}
	}
	stMu.Unlock()
	if n > 0 {
		saveState()
	}
}

// repairVideoLinks fills in the page address and source of link items that lost them: a «مشاهدة»
// button with an empty address opened the app's own page instead of the video. The key keeps the id.
// Caller holds stMu.
func repairVideoLinks() int {
	n := 0
	for _, r := range st.Videos {
		if r.Link != "" && r.Source != "" {
			continue
		}
		var li linkInfo
		ok := false
		if strings.HasPrefix(r.URL, "http") {
			li, ok = classifyLink(r.URL)
		}
		if !ok {
			k, id, _ := strings.Cut(r.Key, ":")
			if id == "" || strings.HasPrefix(id, "/") {
				continue // a Moodle file (its key is an address)
			}
			switch k {
			case "yt":
				li, ok = ytInfo(id), true
			case "ytl":
				li, ok = linkInfo{Src: SrcYouTube, Kind: "playlist", ID: id, URL: "https://www.youtube.com/playlist?list=" + id}, true
			case "vimeo":
				li, ok = linkInfo{Src: SrcVimeo, ID: id, URL: "https://vimeo.com/" + id}, true
			case "gd":
				li, ok = linkInfo{Src: SrcDrive, Kind: "file", ID: id, URL: "https://drive.google.com/file/d/" + id + "/view"}, true
			}
		}
		if !ok || li.key() != r.Key && !strings.HasPrefix(r.Key, li.Src+":") {
			continue
		}
		if r.Source == "" {
			r.Source = li.Src
		}
		if r.Link == "" {
			r.Link = li.URL
		}
		n++
	}
	if n > 0 {
		log.Printf("video links repaired: %d", n)
	}
	return n
}

// ytToolsInfo is shown on the videos page (polled every second, so it never walks folders).
func ytToolsInfo() map[string]any {
	tMu.Lock()
	defer tMu.Unlock()
	return map[string]any{"supported": ytdlpSupported(), "busy": toolsBusy, "error": toolsErr, "quality": videoQuality(getConfig())}
}

// setTools updates what the page shows; "-" keeps a value as it is.
func setTools(busy, err string) {
	tMu.Lock()
	defer tMu.Unlock()
	if busy != "-" {
		toolsBusy = busy
	}
	if err != "-" {
		toolsErr = err
	}
}

// videoDiag summarizes the videos for a technical note: counts per source and status, and the tools.
func videoDiag() string {
	m := map[string]int{}
	stMu.RLock()
	for _, r := range st.Videos {
		src := r.Source
		if src == "" {
			src = "moodle"
		}
		m[src+"/"+r.Status]++
		if r.Source != "" && r.Link == "" {
			m["بلا-رابط"]++
		}
	}
	stMu.RUnlock()
	var parts []string
	for k, n := range m {
		parts = append(parts, fmt.Sprintf("%s=%d", k, n))
	}
	sortStrings(parts)
	ready := []string{}
	for _, t := range []ytTool{toolYTDLP, toolDeno, toolFFmpeg} {
		if toolReady(t) != "" {
			ready = append(ready, t.Name)
		}
	}
	tMu.Lock()
	te := toolsErr
	tMu.Unlock()
	out := strings.Join(parts, " ") + " · الأدوات الجاهزة: " + strings.Join(ready, ",")
	if te != "" {
		out += " · خطأ الأدوات: " + te
	}
	return out
}

func sortStrings(a []string) {
	for i := 1; i < len(a); i++ {
		for j := i; j > 0 && a[j] < a[j-1]; j-- {
			a[j], a[j-1] = a[j-1], a[j]
		}
	}
}
