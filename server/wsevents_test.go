package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func readEventSnapshot(t *testing.T, conn *websocket.Conn, timeout time.Duration) map[string]interface{} {
	t.Helper()
	_ = conn.SetReadDeadline(time.Now().Add(timeout))
	mt, data, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("read wsevents message: %v", err)
	}
	if mt != websocket.TextMessage {
		t.Fatalf("expected text frame, got %d", mt)
	}
	var msg map[string]interface{}
	if err := json.Unmarshal(data, &msg); err != nil {
		t.Fatalf("unmarshal snapshot: %v", err)
	}
	return msg
}

func TestWSEventsAuthAndRealtimePush(t *testing.T) {
	origTok := cfg.AdminToken
	origWHPath := winhipsPath
	cfg.AdminToken = "test-admin-tok-wsevents"

	tmpDir := t.TempDir()
	whFile := filepath.Join(tmpDir, "winhips_clients.json")
	if err := os.WriteFile(whFile, []byte(`{"clients":[{"pcname":"PC-101","ip":"1.2.3.4","lanip":"1.2.3.4"}],"updated_at":1}`), 0o644); err != nil {
		t.Fatalf("write winhips: %v", err)
	}
	winhipsPath = whFile
	reloadWinhips(true)

	agentsMu.Lock()
	origAgents := agents
	agents = map[string]*Agent{
		"agent-off-1": {
			ID:        "agent-off-1",
			Hostname:  "OFF1",
			Transport: "http",
			Online:    false,
			LastSeen:  time.Now().UTC().Add(-10 * time.Minute),
		},
	}
	agentsMu.Unlock()

	t.Cleanup(func() {
		cfg.AdminToken = origTok
		winhipsPath = origWHPath
		winhipsMu.Lock()
		winhipsRaw = nil
		winhipsMod = time.Time{}
		winhipsSize = 0
		winhipsMu.Unlock()
		agentsMu.Lock()
		agents = origAgents
		agentsMu.Unlock()
	})

	mux := http.NewServeMux()
	mux.HandleFunc("/admin/wsevents", requireAdmin(handleAdminWSEvents))
	mux.HandleFunc("/admin/roster-notify", requireAdmin(handleAdminRosterNotify))
	mux.HandleFunc("/admin/agents", requireAdmin(handleAdminAgents))
	srv := httptest.NewServer(mux)
	defer srv.Close()

	wsBase := "ws" + strings.TrimPrefix(srv.URL, "http") + "/admin/wsevents"

	// 1) Missing/bad token must be rejected with 401
	for _, u := range []string{wsBase, wsBase + "?token=wrong"} {
		_, resp, err := websocket.DefaultDialer.Dial(u, nil)
		if err == nil {
			t.Fatalf("expected 401 rejection for %s", u)
		}
		if resp == nil || resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("expected HTTP 401 for %s, got %v", u, resp)
		}
	}

	// 2) Valid token upgrades and delivers immediate initial snapshot
	conn, _, err := websocket.DefaultDialer.Dial(wsBase+"?token="+cfg.AdminToken, nil)
	if err != nil {
		t.Fatalf("dial wsevents: %v", err)
	}
	defer conn.Close()

	snap := readEventSnapshot(t, conn, 500*time.Millisecond)
	if snap["type"] != "snapshot" {
		t.Fatalf("expected snapshot type, got %v", snap["type"])
	}
	if int(snap["total_agents"].(float64)) != 1 {
		t.Fatalf("expected total_agents=1, got %v", snap["total_agents"])
	}
	if ags := snap["agents"].([]interface{}); len(ags) != 0 {
		t.Fatalf("expected 0 online agents initially, got %d", len(ags))
	}
	wh := snap["winhips"].(map[string]interface{})
	if cls := wh["clients"].([]interface{}); len(cls) != 1 {
		t.Fatalf("expected 1 winhips client, got %d", len(cls))
	}
	if _, ok := snap["stores"].([]interface{}); !ok {
		t.Fatalf("expected stores array in snapshot")
	}

	// 3) Agent register triggers push <1s
	t0 := time.Now()
	ag, err := upsertAgentFromRegister(map[string]interface{}{
		"agent_id": "agent-live-1",
		"hostname": "PC-LIVE1",
	}, "http", "10.0.0.1", nil)
	if err != nil {
		t.Fatalf("upsertAgentFromRegister: %v", err)
	}
	snap2 := readEventSnapshot(t, conn, 1*time.Second)
	if time.Since(t0) > time.Second {
		t.Fatalf("register push took too long: %v", time.Since(t0))
	}
	if ags := snap2["agents"].([]interface{}); len(ags) != 1 {
		t.Fatalf("expected 1 online agent after register, got %d", len(ags))
	}

	// 4) game_active change triggers push <1s
	t0 = time.Now()
	handleAgentMessage(ag, map[string]interface{}{
		"type":        "heartbeat",
		"game_active": true,
		"game_id":     "baduki",
	})
	snap3 := readEventSnapshot(t, conn, 1*time.Second)
	if time.Since(t0) > time.Second {
		t.Fatalf("game_active push took too long: %v", time.Since(t0))
	}
	agRow := snap3["agents"].([]interface{})[0].(map[string]interface{})
	if agRow["game_active"] != true || agRow["game_id"] != "baduki" {
		t.Fatalf("expected game_active=true game_id=baduki, got %#v", agRow)
	}

	// 5) Disconnect / soft-offline triggers push <1s
	agentsMu.Lock()
	agents["agent-live-1"].LastSeen = time.Now().UTC().Add(-5 * time.Minute)
	agentsMu.Unlock()
	t0 = time.Now()
	softOfflineHTTP(90 * time.Second)
	snap4 := readEventSnapshot(t, conn, 1*time.Second)
	if time.Since(t0) > time.Second {
		t.Fatalf("disconnect push took too long: %v", time.Since(t0))
	}
	if ags := snap4["agents"].([]interface{}); len(ags) != 0 {
		t.Fatalf("expected 0 online agents after offline, got %d", len(ags))
	}

	// 6) POST /admin/roster-notify reloads winhips_clients.json and pushes <1s
	if err := os.WriteFile(whFile, []byte(`{"clients":[{"pcname":"PC-101","ip":"1.2.3.4","lanip":"1.2.3.4"},{"pcname":"PC-102","ip":"1.2.3.5","lanip":"1.2.3.5"}],"updated_at":2}`), 0o644); err != nil {
		t.Fatalf("update winhips: %v", err)
	}
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/admin/roster-notify", nil)
	req.Header.Set("X-Auth-Token", cfg.AdminToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("roster-notify request: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from roster-notify, got %d", resp.StatusCode)
	}
	snap5 := readEventSnapshot(t, conn, 1*time.Second)
	wh5 := snap5["winhips"].(map[string]interface{})
	if cls := wh5["clients"].([]interface{}); len(cls) != 2 {
		t.Fatalf("expected 2 winhips clients after roster-notify, got %d", len(cls))
	}

	// 7) Verify /admin/agents?online_only=1 vs /admin/agents
	agentsMu.Lock()
	agents["agent-live-2"] = &Agent{ID: "agent-live-2", Hostname: "ON2", Transport: "http", Online: true, LastSeen: time.Now().UTC()}
	agentsMu.Unlock()

	getAgents := func(q string) int {
		r, _ := http.NewRequest(http.MethodGet, srv.URL+"/admin/agents"+q, nil)
		r.Header.Set("X-Auth-Token", cfg.AdminToken)
		rp, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatalf("GET /admin/agents%s: %v", q, err)
		}
		defer rp.Body.Close()
		var out map[string]interface{}
		if err := json.NewDecoder(rp.Body).Decode(&out); err != nil {
			t.Fatalf("decode agents: %v", err)
		}
		return int(out["count"].(float64))
	}
	if n := getAgents(""); n != 3 {
		t.Fatalf("expected count=3 for /admin/agents, got %d", n)
	}
	if n := getAgents("?online_only=1"); n != 1 {
		t.Fatalf("expected count=1 for /admin/agents?online_only=1, got %d", n)
	}
}
