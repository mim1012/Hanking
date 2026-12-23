//go:build windows

package main

// stream_windows.go — native in-process GDI screen capture (no PowerShell spawn).
// Captures the primary screen via StretchBlt into a 32bpp top-down DIB section
// (downscaled to streamMaxWidth), converts BGRA->RGBA in place and JPEG-encodes
// with image/jpeg. Wire contract unchanged: legacy JPEG stream_frame.

import (
	"bytes"
	"fmt"
	"image"
	"image/jpeg"
	"sync/atomic"
	"syscall"
	"unsafe"
)

var (
	sgdi32  = syscall.NewLazyDLL("gdi32.dll")
	suser32 = syscall.NewLazyDLL("user32.dll")

	pGetDC          = suser32.NewProc("GetDC")
	pReleaseDC      = suser32.NewProc("ReleaseDC")
	pGetSysMetrics  = suser32.NewProc("GetSystemMetrics")
	pCreateCompatDC = sgdi32.NewProc("CreateCompatibleDC")
	pCreateDIBSect  = sgdi32.NewProc("CreateDIBSection")
	pSelectObject   = sgdi32.NewProc("SelectObject")
	pDeleteObject   = sgdi32.NewProc("DeleteObject")
	pDeleteDC       = sgdi32.NewProc("DeleteDC")
	pStretchBlt     = sgdi32.NewProc("StretchBlt")
	pSetStretchMode = sgdi32.NewProc("SetStretchBltMode")
	pSetBrushOrgEx  = sgdi32.NewProc("SetBrushOrgEx")
	pGdiFlush       = sgdi32.NewProc("GdiFlush")
)

type sBitmapInfoHeader struct {
	biSize          uint32
	biWidth         int32
	biHeight        int32
	biPlanes        uint16
	biBitCount      uint16
	biCompression   uint32
	biSizeImage     uint32
	biXPelsPerMeter int32
	biYPelsPerMeter int32
	biClrUsed       uint32
	biClrImportant  uint32
}

// captureFrameWinNative captures the primary screen and returns one JPEG frame.
func captureFrameWinNative() ([]byte, error) {
	sw, _, _ := pGetSysMetrics.Call(0) // SM_CXSCREEN
	sh, _, _ := pGetSysMetrics.Call(1) // SM_CYSCREEN
	if sw == 0 || sh == 0 {
		return nil, fmt.Errorf("native capture: no screen metrics")
	}
	dstW, dstH := int(sw), int(sh)
	maxW := int(atomic.LoadInt32(&streamMaxWidth))
	if maxW <= 0 {
		maxW = 1024
	}
	if dstW > maxW {
		dstH = dstH * maxW / dstW
		dstW = maxW
	}
	if dstW < 16 || dstH < 16 {
		return nil, fmt.Errorf("native capture: bad dims %dx%d", dstW, dstH)
	}
	screenDC, _, _ := pGetDC.Call(0)
	if screenDC == 0 {
		return nil, fmt.Errorf("native capture: GetDC failed")
	}
	defer pReleaseDC.Call(0, screenDC)
	memDC, _, _ := pCreateCompatDC.Call(0)
	if memDC == 0 {
		return nil, fmt.Errorf("native capture: CreateCompatibleDC failed")
	}
	defer pDeleteDC.Call(memDC)

	bih := sBitmapInfoHeader{
		biSize:        40,
		biWidth:       int32(dstW),
		biHeight:      -int32(dstH), // top-down
		biPlanes:      1,
		biBitCount:    32,
		biCompression: 0, // BI_RGB
	}
	var bits uintptr
	hbm, _, _ := pCreateDIBSect.Call(memDC, uintptr(unsafe.Pointer(&bih)), 0, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if hbm == 0 || bits == 0 {
		return nil, fmt.Errorf("native capture: CreateDIBSection failed")
	}
	defer pDeleteObject.Call(hbm)
	old, _, _ := pSelectObject.Call(memDC, hbm)
	defer pSelectObject.Call(memDC, old)

	pSetStretchMode.Call(memDC, 4) // HALFTONE
	pSetBrushOrgEx.Call(memDC, 0, 0, 0)
	r, _, _ := pStretchBlt.Call(memDC, 0, 0, uintptr(dstW), uintptr(dstH),
		screenDC, 0, 0, sw, sh, 0x00CC0020) // SRCCOPY
	if r == 0 {
		return nil, fmt.Errorf("native capture: StretchBlt failed")
	}
	pGdiFlush.Call()

	n := dstW * dstH * 4
	pix := unsafe.Slice((*byte)(unsafe.Pointer(bits)), n)
	// BGRA -> RGBA in place, alpha = 255
	for i := 0; i < n; i += 4 {
		pix[i], pix[i+2] = pix[i+2], pix[i]
		pix[i+3] = 255
	}
	img := &image.RGBA{Pix: pix, Stride: dstW * 4, Rect: image.Rect(0, 0, dstW, dstH)}
	q := int(atomic.LoadInt32(&streamJPEGQuality))
	if q <= 0 || q > 100 {
		q = 60
	}
	var buf bytes.Buffer
	buf.Grow(65536)
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: q}); err != nil {
		return nil, fmt.Errorf("native capture: jpeg: %w", err)
	}
	return buf.Bytes(), nil
}
