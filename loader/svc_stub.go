//go:build !windows

package main

// runAsService stub for non-service builds
func runAsService() bool {
	return false
}
