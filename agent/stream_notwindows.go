//go:build !windows

package main

import "fmt"

// captureFrameWinNative is a non-Windows stub so linux builds/tests compile.
func captureFrameWinNative() ([]byte, error) {
	return nil, fmt.Errorf("native capture: not windows")
}
