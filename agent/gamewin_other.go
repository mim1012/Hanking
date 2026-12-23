//go:build !windows

package main

// windowTitleForPID is a no-op on non-Windows builds (lab/linux smoke).
func windowTitleForPID(pid int) string { return "" }
