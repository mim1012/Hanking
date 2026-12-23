//go:build !windows

package main

import (
	"os"
	"strings"
)

// machineGUID is a best-effort fallback on non-Windows hosts (lab/linux smoke).
func machineGUID() string {
	b, err := os.ReadFile("/etc/machine-id")
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}
