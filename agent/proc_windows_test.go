//go:build windows

package main

import "testing"

func TestListProcessImagesNative(t *testing.T) {
	m, err := listProcessImagesNative()
	if err != nil {
		t.Fatalf("native enum err: %v", err)
	}
	if len(m) < 5 {
		t.Fatalf("too few processes: %d", len(m))
	}
}
