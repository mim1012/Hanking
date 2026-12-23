package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestAnnexBParamSetAndIDRHelpers(t *testing.T) {
	spsAU := []byte{0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1e, 0, 0, 0, 1, 0x68, 0xce, 0, 0, 0, 1, 0x65, 0x88}
	pFrameAU := []byte{0, 0, 0, 1, 0x41, 0x9a, 0x01}
	idrOnlyAU := []byte{0, 0, 0, 1, 0x65, 0x88, 0x84}

	if !auStartsWithParamSet(spsAU) {
		t.Fatalf("expected SPS AU to start with param set")
	}
	if auStartsWithParamSet(pFrameAU) {
		t.Fatalf("expected P-frame AU not to start with param set")
	}
	if !auHasIDR(spsAU) {
		t.Fatalf("expected SPS+PPS+IDR AU to contain IDR")
	}
	if !auHasIDR(idrOnlyAU) {
		t.Fatalf("expected IDR-only AU to contain IDR")
	}
	if auHasIDR(pFrameAU) {
		t.Fatalf("expected P-frame AU not to contain IDR")
	}
}

func TestWSStreamImmediateWarmPush(t *testing.T) {
	agentID := "test-warm-ws-seat"
	streamMu.Lock()
	streamInit[agentID] = &StreamInit{
		AgentID:    agentID,
		Stream:     7,
		MIME:       "video/mp4",
		Codec:      "avc1.42E01E",
		Size:       8,
		Raw:        []byte{0, 0, 0, 8, 'f', 't', 'y', 'p'},
		ReceivedAt: time.Now().UTC(),
	}
	streamSegs[agentID] = []*StreamSeg{{
		AgentID:    agentID,
		Stream:     7,
		Seq:        1,
		Size:       8,
		MIME:       "video/mp4",
		Raw:        []byte{0, 0, 0, 8, 'm', 'o', 'o', 'f'},
		ReceivedAt: time.Now().UTC(),
	}}
	streamMu.Unlock()
	defer func() {
		streamMu.Lock()
		delete(streamInit, agentID)
		delete(streamSegs, agentID)
		streamMu.Unlock()
	}()

	srv := httptest.NewServer(http.HandlerFunc(handleAdminWSStream))
	defer srv.Close()

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/admin/wsstream?agent_id=" + agentID
	start := time.Now()
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial wsstream: %v", err)
	}
	defer conn.Close()

	_ = conn.SetReadDeadline(time.Now().Add(400 * time.Millisecond))
	mt1, b1, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("expected immediate warm init frame (<400ms), got err: %v", err)
	}
	mt2, b2, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("expected immediate warm media frame (<400ms), got err: %v", err)
	}
	elapsed := time.Since(start)
	if mt1 != websocket.BinaryMessage || len(b1) < 22 || b1[0] != 1 {
		t.Fatalf("unexpected init record: mt=%d len=%d kind=%v", mt1, len(b1), b1[0])
	}
	if mt2 != websocket.BinaryMessage || len(b2) < 22 || b2[0] != 2 {
		t.Fatalf("unexpected media record: mt=%d len=%d kind=%v", mt2, len(b2), b2[0])
	}
	if elapsed > 350*time.Millisecond {
		t.Fatalf("warm WS push took too long: %v (regression to 1s wait)", elapsed)
	}
}

func TestAgentSelfReportedIPs(t *testing.T) {
	a := &Agent{ID: "agent-test-ips"}
	applyGamePresence(a, map[string]interface{}{
		"game_active": true,
		"game_id":     "baduki",
		"ips":         []interface{}{"192.168.0.66", "210.120.95.66", ""},
	})
	if len(a.IPs) != 2 || a.IPs[0] != "192.168.0.66" || a.IPs[1] != "210.120.95.66" {
		t.Fatalf("expected 2 non-empty IPs, got %#v", a.IPs)
	}
}

func makeFakeFMP4Mdat(nalByte byte) []byte {
	// mdat box: size(4) + "mdat"(4) + avccLen(4=3) + [nalByte, 0x88, 0x84]
	return []byte{0, 0, 0, 15, 'm', 'd', 'a', 't', 0, 0, 0, 3, nalByte, 0x88, 0x84}
}

func TestFMP4HasIDRAndWSStreamSkipsOldBacklog(t *testing.T) {
	idrSeg := makeFakeFMP4Mdat(0x65) // NAL type 5 (IDR)
	pSeg := makeFakeFMP4Mdat(0x41)   // NAL type 1 (non-IDR)
	if !fmp4HasIDR(idrSeg) {
		t.Fatalf("expected IDR fMP4 to be detected")
	}
	if fmp4HasIDR(pSeg) {
		t.Fatalf("expected P-frame fMP4 not to be detected as IDR")
	}

	agentID := "test-idr-skip-seat"
	streamMu.Lock()
	streamInit[agentID] = &StreamInit{
		AgentID:    agentID,
		Stream:     9,
		MIME:       "video/mp4",
		Codec:      "avc1.42E01E",
		Size:       8,
		Raw:        []byte{0, 0, 0, 8, 'f', 't', 'y', 'p'},
		ReceivedAt: time.Now().UTC(),
	}
	streamSegs[agentID] = []*StreamSeg{
		{AgentID: agentID, Stream: 9, Seq: 1, Raw: idrSeg, HasIDR: true},
		{AgentID: agentID, Stream: 9, Seq: 2, Raw: pSeg, HasIDR: false},
		{AgentID: agentID, Stream: 9, Seq: 3, Raw: idrSeg, HasIDR: true},
		{AgentID: agentID, Stream: 9, Seq: 4, Raw: pSeg, HasIDR: false},
	}
	streamMu.Unlock()
	defer func() {
		streamMu.Lock()
		delete(streamInit, agentID)
		delete(streamSegs, agentID)
		streamMu.Unlock()
	}()

	srv := httptest.NewServer(http.HandlerFunc(handleAdminWSStream))
	defer srv.Close()

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/admin/wsstream?agent_id=" + agentID
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial wsstream: %v", err)
	}
	defer conn.Close()

	_ = conn.SetReadDeadline(time.Now().Add(400 * time.Millisecond))
	_, b1, err := conn.ReadMessage() // init
	if err != nil || b1[0] != 1 {
		t.Fatalf("expected init frame, err=%v", err)
	}
	_, b2, err := conn.ReadMessage() // should be seq 3 (latest IDR), skipping seq 1 & 2
	if err != nil || b2[0] != 2 {
		t.Fatalf("expected first media frame, err=%v", err)
	}
	seq2 := uint64(b2[9]) | uint64(b2[10])<<8
	if seq2 != 3 {
		t.Fatalf("expected first pushed media seq=3 (latest IDR), got %d", seq2)
	}
	_, b3, err := conn.ReadMessage() // seq 4
	if err != nil || b3[0] != 2 {
		t.Fatalf("expected second media frame, err=%v", err)
	}
	seq3 := uint64(b3[9]) | uint64(b3[10])<<8
	if seq3 != 4 {
		t.Fatalf("expected second pushed media seq=4, got %d", seq3)
	}
}
