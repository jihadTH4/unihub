package main

import "testing"

func TestHashFor(t *testing.T) {
	h := "3cbcfddec145e3382d592266be193e5be53443138ee6ab6ca09ff20df609e268"
	o := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	cases := []string{
		h + "  deno.zip\n",
		o + "  other.zip\n" + h + " *deno.zip\n",
		o + "  ./other.zip\n" + h + "  ./deno.zip\n",
		"\r\nAlgorithm : SHA256\r\nHash      : 3CBCFDDEC145E3382D592266BE193E5BE53443138EE6AB6CA09FF20DF609E268\r\nPath      : D:\\a\\deno\\target\\release\\deno.zip\r\n\r\n",
		"Algorithm Hash Path\n--------- ---- ----\nSHA256 " + h + " C:\\x\\deno.zip\n",
		h + "\n",
	}
	for i, c := range cases {
		if got, err := hashFor(c, "deno.zip"); err != nil || got != h {
			t.Errorf("case %d: %q %v", i, got, err)
		}
	}
	if _, err := hashFor(o+"  a.zip\n"+h+"  b.zip\n", "deno.zip"); err == nil {
		t.Error("expected no match")
	}
}
