package main

import "testing"

func TestOwnerClass(t *testing.T) {
	cases := []struct {
		ourOnline, peak24, broker int
		want                      string
	}{
		{2, 2, 0, "ours"},
		{1, 2, 0, "ours"},  // closed now, reached 2 within 24h
		{2, 2, 5, "both"},  // our agents + onpxe seats
		{0, 0, 5, "onpxe"}, // onpxe only
		{1, 1, 0, ""},      // not enough evidence
		{0, 1, 3, "onpxe"}, // onpxe present, our peak only 1
		{3, 0, 1, "both"},
	}
	for _, c := range cases {
		if got := ownerClass(c.ourOnline, c.peak24, c.broker); got != c.want {
			t.Errorf("ownerClass(%d,%d,%d)=%q want %q", c.ourOnline, c.peak24, c.broker, got, c.want)
		}
	}
}
