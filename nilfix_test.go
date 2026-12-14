package main

import (
	"encoding/json"
	"testing"
	"time"
)

func TestEmptyListsTurnsNullIntoArray(t *testing.T) {
	type row struct {
		Name string    `json:"name"`
		Tags []string  `json:"tags"`
		When time.Time `json:"when"`
		Opt  *row      `json:"opt"`
	}
	var nilRows []row
	in := map[string]any{
		"files":  nilRows,
		"nested": map[string]any{"x": []int(nil)},
		"rows":   []row{{Name: "a"}},
		"raw":    []byte("hi"),
		"n":      nil,
	}
	b, err := json.Marshal(emptyLists(in))
	if err != nil {
		t.Fatal(err)
	}
	var back map[string]json.RawMessage
	json.Unmarshal(b, &back)
	if string(back["files"]) != "[]" {
		t.Fatalf("files = %s", back["files"])
	}
	if string(back["nested"]) != `{"x":[]}` {
		t.Fatalf("nested = %s", back["nested"])
	}
	var rows []row
	json.Unmarshal(back["rows"], &rows)
	if len(rows) != 1 || rows[0].Tags == nil {
		t.Fatalf("rows = %s", back["rows"])
	}
	if string(back["n"]) != "null" || string(back["raw"]) != `"aGk="` {
		t.Fatalf("n=%s raw=%s", back["n"], back["raw"])
	}
}
