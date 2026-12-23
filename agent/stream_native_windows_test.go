//go:build windows

package main

import (
	"sync/atomic"
	"testing"
	"time"
)

func TestNativeCaptureSpeed(t *testing.T) {
	atomic.StoreInt32(&streamMaxWidth, 1024)
	atomic.StoreInt32(&streamJPEGQuality, 55)
	for i := 0; i < 8; i++ {
		st := time.Now()
		b, err := captureFrameWinNative()
		if err != nil {
			t.Fatalf("capture: %v", err)
		}
		if i == 0 || i == 7 {
			t.Logf("frame %d bytes=%d ms=%d", i, len(b), time.Since(st).Milliseconds())
		}
	}
}
