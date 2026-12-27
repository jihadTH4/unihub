package main

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"encoding/xml"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

const maxTextBytes = 3 << 20
const maxExtractFile = 150 << 20

var plainExts = map[string]bool{
	".txt": true, ".md": true, ".csv": true, ".json": true, ".xml": true, ".py": true, ".java": true,
	".c": true, ".cpp": true, ".h": true, ".cs": true, ".js": true, ".ts": true, ".sql": true, ".m": true,
	".r": true, ".tex": true, ".log": true, ".ini": true, ".yaml": true, ".yml": true, ".go": true, ".kt": true,
	".php": true, ".css": true, ".asm": true, ".vhd": true, ".v": true,
}

// extractable: file types whose text the program knows how to read.
func extractable(ext string) bool {
	switch ext {
	case ".pdf", ".docx", ".docm", ".dotx", ".pptx", ".ppsx", ".pptm", ".xlsx", ".xlsm", ".odt", ".odp", ".ods",
		".doc", ".ppt", ".xls", ".rtf", ".html", ".htm":
		return true
	}
	return plainExts[ext]
}

// extractText returns searchable text for a file (empty if the type is not supported).
func extractText(path string) string {
	fi, err := os.Stat(path)
	if err != nil || fi.Size() > maxExtractFile {
		return ""
	}
	ext := strings.ToLower(filepath.Ext(path))
	var text string
	func() {
		defer func() { recover() }() // a broken file must never crash the program
		switch {
		case ext == ".pdf":
			text = extractPDF(path)
		case ext == ".docx" || ext == ".docm" || ext == ".dotx":
			text = extractZipXML(path, func(n string) bool {
				return strings.HasPrefix(n, "word/") && strings.HasSuffix(n, ".xml") &&
					(strings.Contains(n, "document") || strings.Contains(n, "footnotes") || strings.Contains(n, "endnotes"))
			})
		case ext == ".pptx" || ext == ".ppsx" || ext == ".pptm":
			text = extractZipXML(path, func(n string) bool {
				return (strings.HasPrefix(n, "ppt/slides/slide") || strings.HasPrefix(n, "ppt/notesSlides/")) && strings.HasSuffix(n, ".xml")
			})
		case ext == ".xlsx" || ext == ".xlsm":
			text = extractZipXML(path, func(n string) bool { return n == "xl/sharedStrings.xml" })
		case ext == ".odt" || ext == ".odp" || ext == ".ods":
			text = extractZipXML(path, func(n string) bool { return n == "content.xml" })
		case ext == ".doc" || ext == ".ppt" || ext == ".xls":
			text = extractLegacyOffice(path)
		case ext == ".rtf":
			b, _ := os.ReadFile(path)
			text = rtfText(b)
		case ext == ".html" || ext == ".htm":
			b, _ := os.ReadFile(path)
			text = stripHTML(string(b))
		case plainExts[ext]:
			b, _ := os.ReadFile(path)
			if len(b) > maxTextBytes {
				b = b[:maxTextBytes]
			}
			text = decodeTextBytes(b)
		}
	}()
	if len(text) > maxTextBytes {
		text = text[:maxTextBytes]
		for !utf8.ValidString(text) && len(text) > 0 {
			text = text[:len(text)-1]
		}
	}
	return text
}

func decodeTextBytes(b []byte) string {
	if len(b) >= 2 && b[0] == 0xFF && b[1] == 0xFE {
		return decodeUTF16LE(b[2:])
	}
	b = bytes.TrimPrefix(b, []byte{0xEF, 0xBB, 0xBF})
	if utf8.Valid(b) {
		return string(b)
	}
	// Windows-1256 (Arabic) fallback
	return decodeCP1256(b)
}

func decodeUTF16LE(b []byte) string {
	u := make([]uint16, len(b)/2)
	for i := range u {
		u[i] = binary.LittleEndian.Uint16(b[2*i:])
	}
	return string(utf16.Decode(u))
}

var cp1256High = []rune("€پ‚ƒ„…†‡ˆ‰ٹ‹Œچژڈگ‘’“”•–—ک™ڑ›œ‌‍ں ،¢£¤¥¦§¨©ھ«¬­®¯°±²³´µ¶·¸¹؛»¼½¾؟ہءآأؤإئابةتثجحخدذرزسشصض×طظعغـفقكàلâمنهوçèéêëىيîïًٌٍَôُِ÷ّùْûü‎‏ے")

func decodeCP1256(b []byte) string {
	var sb strings.Builder
	for _, c := range b {
		if c < 0x80 {
			sb.WriteByte(c)
		} else if int(c-0x80) < len(cp1256High) {
			sb.WriteRune(cp1256High[c-0x80])
		}
	}
	return sb.String()
}

func numInName(n string) int {
	m := regexp.MustCompile(`(\d+)\.xml$`).FindStringSubmatch(n)
	if m == nil {
		return 0
	}
	v, _ := strconv.Atoi(m[1])
	return v
}

func extractZipXML(path string, want func(string) bool) string {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return ""
	}
	defer zr.Close()
	var files []*zip.File
	for _, f := range zr.File {
		if want(f.Name) {
			files = append(files, f)
		}
	}
	sort.Slice(files, func(i, j int) bool {
		di, dj := filepath.Dir(files[i].Name), filepath.Dir(files[j].Name)
		if di != dj {
			return di > dj // slides before notes
		}
		return numInName(files[i].Name) < numInName(files[j].Name)
	})
	var sb strings.Builder
	for _, f := range files {
		rc, err := f.Open()
		if err != nil {
			continue
		}
		xmlText(io.LimitReader(rc, 64<<20), &sb)
		rc.Close()
		sb.WriteString("\n")
		if sb.Len() > maxTextBytes {
			break
		}
	}
	return sb.String()
}

// xmlText collects the text of <w:t>/<a:t> (Office) and <text:p> (OpenDocument) elements.
func xmlText(r io.Reader, sb *strings.Builder) {
	const odf = "urn:oasis:names:tc:opendocument:xmlns:text:1.0"
	d := xml.NewDecoder(r)
	d.Strict = false
	tDepth, pDepth := 0, 0
	for {
		tok, err := d.Token()
		if err != nil {
			return
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch {
			case t.Name.Local == "t" && t.Name.Space != odf:
				tDepth++
			case (t.Name.Local == "p" || t.Name.Local == "h") && t.Name.Space == odf:
				pDepth++
			case t.Name.Local == "tab" || t.Name.Local == "s":
				sb.WriteString(" ")
			case t.Name.Local == "br" || t.Name.Local == "line-break":
				sb.WriteString("\n")
			}
		case xml.EndElement:
			switch {
			case t.Name.Local == "t" && t.Name.Space != odf:
				if tDepth > 0 {
					tDepth--
				}
			case (t.Name.Local == "p" || t.Name.Local == "h") && t.Name.Space == odf:
				if pDepth > 0 {
					pDepth--
				}
				sb.WriteString("\n")
			case t.Name.Local == "p" || t.Name.Local == "si" || t.Name.Local == "tr":
				sb.WriteString("\n")
			case t.Name.Local == "tc":
				sb.WriteString(" ")
			}
		case xml.CharData:
			if tDepth > 0 || pDepth > 0 {
				sb.Write(t)
			}
		}
	}
}

// legacyNoise: names of internal streams, present in every old Office file.
var legacyNoise = map[string]bool{"Root Entry": true, "WordDocument": true, "Workbook": true, "CompObj": true, "ObjectPool": true,
	"SummaryInformation": true, "DocumentSummaryInformation": true, "PowerPoint Document": true, "Current User": true, "Pictures": true,
	"1Table": true, "0Table": true, "Data": true}

// extractLegacyOffice pulls readable text runs out of old .doc/.ppt/.xls files: UTF-16 (Arabic,
// at even or odd positions) and 8-bit (how these programs store text that is only English).
func extractLegacyOffice(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	var sb strings.Builder
	var run []rune
	flush := func(minLen int) {
		letters := 0
		for _, r := range run {
			if unicode.IsLetter(r) {
				letters++
			}
		}
		if s := strings.TrimSpace(string(run)); len(run) >= minLen && letters*3 >= len(run)*2 && !legacyNoise[s] {
			sb.WriteString(s)
			sb.WriteString("\n")
		}
		run = run[:0]
	}
	for start := 0; start < 2; start++ {
		for i := start; i+1 < len(b) && sb.Len() <= maxTextBytes; i += 2 {
			r := rune(binary.LittleEndian.Uint16(b[i:]))
			if r == '\r' {
				r = '\n'
			}
			if (r >= 0x20 && r < 0x7F) || (r >= 0x0600 && r <= 0x06FF) || (r >= 0xA0 && r < 0x250 && r != 0x100) || r == '\n' { // 0x100 is the string header in .xls
				run = append(run, r)
			} else {
				flush(4)
			}
		}
		flush(4)
	}
	for _, c := range b {
		if sb.Len() > maxTextBytes {
			break
		}
		if c == '\r' {
			c = '\n'
		}
		if (c >= 0x20 && c < 0x7F) || c == '\n' {
			run = append(run, rune(c))
		} else {
			flush(8)
		}
	}
	flush(8)
	return sb.String()
}

// rtfSkip: RTF groups that hold formatting data, not text.
var rtfSkip = map[string]bool{"fonttbl": true, "colortbl": true, "stylesheet": true, "info": true, "pict": true, "object": true,
	"themedata": true, "colorschememapping": true, "latentstyles": true, "datastore": true, "listtable": true, "listoverridetable": true,
	"generator": true, "xmlnstbl": true, "rsidtbl": true, "fldinst": true}

// rtfText returns the text of an RTF document (Arabic is stored as \'xx or \uN codes).
func rtfText(b []byte) string {
	type group struct {
		skip bool
		uc   int
	}
	arabic := bytes.Contains(b, []byte("\\ansicpg1256")) || bytes.Contains(b, []byte("\\fcharset178"))
	var sb strings.Builder
	g, stack := group{uc: 1}, []group{}
	char := func(c byte) string {
		if arabic && c >= 0x80 {
			return decodeCP1256([]byte{c})
		}
		return string(rune(c))
	}
	pending := 0 // fallback characters to ignore after \uN
	emit := func(s string) {
		if pending > 0 {
			pending--
		} else if !g.skip {
			sb.WriteString(s)
		}
	}
	for i := 0; i < len(b); {
		c := b[i]
		i++
		switch {
		case c == '{':
			stack = append(stack, g)
			pending = 0
		case c == '}':
			if len(stack) > 0 {
				g, stack = stack[len(stack)-1], stack[:len(stack)-1]
			}
			pending = 0
		case c == '\r' || c == '\n':
		case c != '\\' || i >= len(b):
			emit(char(c))
		case b[i] == '\'':
			if i+3 > len(b) {
				return sb.String()
			}
			if v, err := strconv.ParseUint(string(b[i+1:i+3]), 16, 8); err == nil {
				emit(char(byte(v)))
			}
			i += 3
		case b[i] == '*':
			g.skip = true
			i++
		case b[i] >= 'a' && b[i] <= 'z' || b[i] >= 'A' && b[i] <= 'Z':
			j := i
			for j < len(b) && (b[j] >= 'a' && b[j] <= 'z' || b[j] >= 'A' && b[j] <= 'Z') {
				j++
			}
			word := string(b[i:j])
			k := j
			if k < len(b) && b[k] == '-' {
				k++
			}
			for k < len(b) && b[k] >= '0' && b[k] <= '9' {
				k++
			}
			n, _ := strconv.Atoi(string(b[j:k]))
			if i = k; i < len(b) && b[i] == ' ' {
				i++
			}
			switch {
			case word == "bin": // raw bytes follow
				if n > 0 {
					i += min(n, len(b)-i)
				}
			case rtfSkip[word]:
				g.skip = true
			case word == "uc":
				g.uc = n
			case word == "u":
				pending = 0
				emit(string(rune(uint16(n))))
				pending = g.uc
			case word == "par" || word == "line" || word == "row" || word == "sect" || word == "page":
				pending = 0
				emit("\n")
			case word == "tab" || word == "cell":
				pending = 0
				emit(" ")
			}
		default: // escaped symbol
			switch b[i] {
			case '~':
				emit(" ")
			case '\\', '{', '}':
				emit(string(rune(b[i])))
			}
			i++
		}
	}
	return sb.String()
}
