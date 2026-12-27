package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func put(ix *Index, path, course, text string) {
	ix.addLocked(&Doc{Path: path, Name: filepath.Base(path), Ext: filepath.Ext(path), Course: course, Text: text, Ver: extractVersion})
}

func TestBrowse(t *testing.T) {
	ix := &Index{byPath: map[string]int{}, post: map[string][]posting{}}
	put(ix, "/a/1.pdf", "A", "الأشجار الثنائية")
	put(ix, "/a/scan.pdf", "A", "\n\n \n")
	put(ix, "/b/2.docx", "B", "binary tree")
	put(ix, "/b/pic.png", "B", "")
	if r := ix.Browse("", "", false, 10); r.Total != 2 || r.Text != 2 || r.Name != 2 || len(r.Hits) != 2 || !r.Hits[0].Text {
		t.Fatalf("searchable list: %+v", r)
	}
	r := ix.Browse("A", "pdf", true, 10)
	if r.Total != 1 || r.Hits[0].Name != "scan.pdf" || r.Hits[0].Why == "" {
		t.Fatalf("name-only list: %+v", r)
	}
	if r := ix.Browse("", "", false, 1); len(r.Hits) != 1 || r.Total != 2 {
		t.Fatalf("limit: %+v", r)
	}
	put(ix, "/a/1.pdf", "A", "") // replaced by a version without text
	ix.removeLocked("/b/2.docx")
	if s := ix.Status(); s.Docs != 3 || s.Text != 0 {
		t.Fatalf("counts after changes: %+v", s)
	}
	ix.compactLocked()
	put(ix, "/c/3.txt", "C", "hello world")
	if s := ix.Status(); s.Docs != 4 || s.Text != 1 {
		t.Fatalf("counts after compact: %+v", s)
	}
}

func TestReread(t *testing.T) {
	if (&Doc{Ext: ".pdf"}).current() || !(&Doc{Ext: ".docx"}).current() || !(&Doc{Ext: ".pdf", Ver: extractVersion}).current() {
		t.Error("only old PDF/RTF/legacy Office files are read again")
	}
}

func TestArabicOrder(t *testing.T) {
	lig := markCluster("لأ") // one glyph in the PDF
	cases := []struct{ in, want string }{
		{"ةيئانثلا راجش" + lig + "ا", "الأشجار الثنائية"},
		{markLigatures("ةيئانثلا راجش\uFEF7ا"), "الأشجار الثنائية"},
		{"ا" + lig + "شجار الثنائية", "الأشجار الثنائية"},
		{"ةنس ةعماجلا ٢٠٢٦ Tree", "Tree ٢٠٢٦ الجامعة سنة"},
		{"plain English text", "plain English text"},
		{"مثلا كلا هذا نص عادي", "مثلا كلا هذا نص عادي"},
	}
	for _, c := range cases {
		if got := fixArabicOrder(foldPresentation(c.in)); got != c.want {
			t.Errorf("%q: got %q want %q", c.in, got, c.want)
		}
	}
}

func TestRTF(t *testing.T) {
	src := `{\rtf1\ansi\ansicpg1256\uc1{\fonttbl{\f0 Arial;}}{\*\generator Riched20;}\pard \'c7\'e1\'d4\'cc\'d1\'c9\par \u1575?\u1604?\u1593? {\b Tree} \{x\}\par}`
	if got := rtfText([]byte(src)); got != "الشجرة\nالع Tree {x}\n" {
		t.Errorf("got %q", got)
	}
	if got := rtfText([]byte("{\\rtf1\\ansi\\ansicpg1256 \xc7\xe1\xd4\xcc\xd1\xc9}")); got != "الشجرة" { // raw bytes, not escapes
		t.Errorf("raw bytes: got %q", got)
	}
	for _, bad := range []string{`{\rtf1 \'`, `{\rtf1 \'z`, `}}}\`, `{\bin99999 x`, `{\u-`} {
		rtfText([]byte(bad)) // must not panic
	}
}

func TestLegacyOffice(t *testing.T) {
	p := filepath.Join(t.TempDir(), "old.ppt")
	arabic := []byte{0} // text can start at an odd position
	for _, r := range "التطبيع" {
		arabic = append(arabic, byte(r), byte(r>>8))
	}
	os.WriteFile(p, append(append(arabic, 0, 0, 0), "\x01\x02Normalization of tables\x00"...), 0o600)
	got := extractLegacyOffice(p)
	if !strings.Contains(got, "التطبيع") || !strings.Contains(got, "Normalization of tables") {
		t.Errorf("got %q", got)
	}
}

// PDFs made by real programs: visual-order Arabic with only a title, and letters placed one by one.
func TestPDFWords(t *testing.T) {
	for file, want := range map[string][]string{
		"arabic-slide.pdf": {"التطبيع في قواعد البيانات", "Normalization"},
		"kerned.pdf":       {"Binary search trees and heaps", "First line\nSecond line", "Kerned words"},
	} {
		got := extractText(filepath.Join("testdata", file))
		for _, w := range want {
			if !strings.Contains(got, w) {
				t.Errorf("%s: %q not found in %q", file, w, got)
			}
		}
	}
}
