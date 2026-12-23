//go:build windows

package main

import (
	"syscall"
	"unsafe"
)

// Native process enumeration via CreateToolhelp32Snapshot. Avoids spawning
// tasklist.exe every poll (a tasklist spawn costs ~1s CPU on a busy seat and
// flashes a console process in the seat's process list).
var (
	k32toolhelp = syscall.NewLazyDLL("kernel32.dll")
	procSnap    = k32toolhelp.NewProc("CreateToolhelp32Snapshot")
	procFirstW  = k32toolhelp.NewProc("Process32FirstW")
	procNextW   = k32toolhelp.NewProc("Process32NextW")
)

const th32csSnapProcess = 0x00000002

type processEntry32 struct {
	Size            uint32
	CntUsage        uint32
	ProcessID       uint32
	DefaultHeapID   uintptr
	ModuleID        uint32
	Threads         uint32
	ParentProcessID uint32
	PriClassBase    int32
	Flags           uint32
	ExeFile         [260]uint16
}

func listProcessImagesNative() (map[string]int, error) {
	out := map[string]int{}
	h, _, err := procSnap.Call(th32csSnapProcess, 0)
	if h == uintptr(syscall.InvalidHandle) {
		return nil, err
	}
	defer syscall.CloseHandle(syscall.Handle(h))
	var pe processEntry32
	pe.Size = uint32(unsafe.Sizeof(pe))
	r, _, _ := procFirstW.Call(h, uintptr(unsafe.Pointer(&pe)))
	for r != 0 {
		if name := syscall.UTF16ToString(pe.ExeFile[:]); name != "" && pe.ProcessID > 0 {
			if img := normalizeImageName(name); img != "" {
				if _, ok := out[img]; !ok {
					out[img] = int(pe.ProcessID)
				}
			}
		}
		pe.Size = uint32(unsafe.Sizeof(pe))
		r, _, _ = procNextW.Call(h, uintptr(unsafe.Pointer(&pe)))
	}
	return out, nil
}
