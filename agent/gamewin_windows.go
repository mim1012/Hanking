//go:build windows

package main

import (
	"strings"
	"syscall"
	"unsafe"
)

// windowTitleForPID returns the longest visible top-level window title that
// belongs to pid ("" when none). Used by scanGames to classify the Hangame
// Unity client's card game type from its window title.

var (
	winUser32                    = syscall.NewLazyDLL("user32.dll")
	procEnumWindows              = winUser32.NewProc("EnumWindows")
	procGetWindowTextW           = winUser32.NewProc("GetWindowTextW")
	procGetWindowTextLengthW     = winUser32.NewProc("GetWindowTextLengthW")
	procGetWindowThreadProcessID = winUser32.NewProc("GetWindowThreadProcessId")
	procIsWindowVisible          = winUser32.NewProc("IsWindowVisible")
)

var (
	winEnumPID  uint32
	winEnumBest string
	winEnumCB   = syscall.NewCallback(winEnumProc)
)

func winEnumProc(hwnd, lparam uintptr) uintptr {
	if v, _, _ := procIsWindowVisible.Call(hwnd); v == 0 {
		return 1
	}
	var pid uint32
	procGetWindowThreadProcessID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	if pid != winEnumPID {
		return 1
	}
	n, _, _ := procGetWindowTextLengthW.Call(hwnd)
	if n == 0 {
		return 1
	}
	buf := make([]uint16, int(n)+1)
	if r, _, _ := procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf))); r == 0 {
		return 1
	}
	t := strings.TrimSpace(syscall.UTF16ToString(buf))
	if t != "" && len([]rune(t)) > len([]rune(winEnumBest)) {
		winEnumBest = t
	}
	return 1
}

func windowTitleForPID(pid int) string {
	if pid <= 0 {
		return ""
	}
	winEnumPID = uint32(pid)
	winEnumBest = ""
	procEnumWindows.Call(winEnumCB, 0)
	return winEnumBest
}
