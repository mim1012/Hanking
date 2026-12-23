package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func resetAuthTestState(t *testing.T) {
	t.Helper()
	origCfg := cfg
	adminSessMu.Lock()
	origSessions := adminSessions
	adminSessions = map[string]*adminSession{}
	adminSessMu.Unlock()

	loginFailMu.Lock()
	origFails := loginFails
	loginFails = map[string]*loginFailState{}
	loginFailMu.Unlock()

	t.Cleanup(func() {
		cfg = origCfg
		adminSessMu.Lock()
		adminSessions = origSessions
		adminSessMu.Unlock()
		loginFailMu.Lock()
		loginFails = origFails
		loginFailMu.Unlock()
	})
}

func TestAdminAuthConfigAndDualLogin(t *testing.T) {
	resetAuthTestState(t)
	cfg.AdminToken = "test-master-admin-tok"
	cfg.AdminUser = ""
	cfg.AdminPass = ""
	cfg.AdminPassHash = ""
	cfg.AdminSessionTTL = time.Hour

	mux := http.NewServeMux()
	mux.HandleFunc("/admin/auth-config", handleAdminAuthConfig)
	mux.HandleFunc("/admin/login", handleAdminLogin)
	mux.HandleFunc("/admin/logout", handleAdminLogout)
	mux.HandleFunc("/admin/me", requireAdmin(handleAdminMe))
	mux.HandleFunc("/admin/agents", requireAdmin(handleAdminAgents))
	mux.HandleFunc("/admin/stores", requireAdmin(handleAdminStores))
	mux.HandleFunc("/admin/wsevents", requireAdmin(handleAdminWSEvents))
	srv := httptest.NewServer(mux)
	defer srv.Close()

	postLogin := func(payload map[string]string) (*http.Response, map[string]interface{}) {
		b, _ := json.Marshal(payload)
		resp, err := http.Post(srv.URL+"/admin/login", "application/json", bytes.NewReader(b))
		if err != nil {
			t.Fatalf("POST /admin/login: %v", err)
		}
		var out map[string]interface{}
		_ = json.NewDecoder(resp.Body).Decode(&out)
		resp.Body.Close()
		return resp, out
	}

	// 1) Unconfigured ID/PW -> password_login=false, user/pass returns 503, valid token returns 200.
	resp, err := http.Get(srv.URL + "/admin/auth-config")
	if err != nil {
		t.Fatalf("GET /admin/auth-config: %v", err)
	}
	var ac map[string]interface{}
	_ = json.NewDecoder(resp.Body).Decode(&ac)
	resp.Body.Close()
	if ac["password_login"] != false || ac["token_login"] != true {
		t.Fatalf("unexpected auth-config when unconfigured: %#v", ac)
	}
	if r, _ := postLogin(map[string]string{"username": "op", "password": "secret"}); r.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when pw unconfigured, got %d", r.StatusCode)
	}
	if r, out := postLogin(map[string]string{"token": cfg.AdminToken}); r.StatusCode != http.StatusOK || out["auth_type"] != "token" {
		t.Fatalf("expected 200 token login, got status=%d body=%#v", r.StatusCode, out)
	}

	// 2) Configured ADMIN_USER + ADMIN_PASS -> issues adm_ session token usable across APIs & WS, revoked on logout.
	cfg.AdminUser = "operator1"
	cfg.AdminPass = "super-test-pw"

	resp, err = http.Get(srv.URL + "/admin/auth-config")
	if err != nil {
		t.Fatalf("GET /admin/auth-config (configured): %v", err)
	}
	ac = nil
	_ = json.NewDecoder(resp.Body).Decode(&ac)
	resp.Body.Close()
	if ac["password_login"] != true {
		t.Fatalf("expected password_login=true, got %#v", ac)
	}

	rLogin, loginOut := postLogin(map[string]string{"username": "operator1", "password": "super-test-pw"})
	if rLogin.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 login, got %d body=%#v", rLogin.StatusCode, loginOut)
	}
	sessTok, _ := loginOut["token"].(string)
	if !strings.HasPrefix(sessTok, adminSessionPrefix) || loginOut["auth_type"] != "password" || loginOut["username"] != "operator1" {
		t.Fatalf("unexpected session login response: %#v", loginOut)
	}

	for _, path := range []string{"/admin/me", "/admin/agents", "/admin/stores"} {
		req, _ := http.NewRequest(http.MethodGet, srv.URL+path, nil)
		req.Header.Set("X-Auth-Token", sessTok)
		rp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("GET %s: %v", path, err)
		}
		if path == "/admin/me" {
			var me map[string]interface{}
			_ = json.NewDecoder(rp.Body).Decode(&me)
			if me["username"] != "operator1" || me["auth_type"] != "password" {
				rp.Body.Close()
				t.Fatalf("unexpected /admin/me response: %#v", me)
			}
		}
		rp.Body.Close()
		if rp.StatusCode != http.StatusOK {
			t.Fatalf("expected 200 for %s with session token, got %d", path, rp.StatusCode)
		}
	}

	// Verify WS upgrade works with session token.
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/admin/wsevents?token=" + sessTok
	wsConn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial wsevents with session token: %v", err)
	}
	_ = wsConn.Close()

	// Logout revokes session token immediately.
	logoutReq, _ := http.NewRequest(http.MethodPost, srv.URL+"/admin/logout", nil)
	logoutReq.Header.Set("X-Auth-Token", sessTok)
	lp, err := http.DefaultClient.Do(logoutReq)
	if err != nil {
		t.Fatalf("POST /admin/logout: %v", err)
	}
	lp.Body.Close()
	if lp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on logout, got %d", lp.StatusCode)
	}
	meReq, _ := http.NewRequest(http.MethodGet, srv.URL+"/admin/me", nil)
	meReq.Header.Set("X-Auth-Token", sessTok)
	mp, err := http.DefaultClient.Do(meReq)
	if err != nil {
		t.Fatalf("GET /admin/me after logout: %v", err)
	}
	mp.Body.Close()
	if mp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 after logout, got %d", mp.StatusCode)
	}

	// 3) Configured ADMIN_PASS_HASH (sha256:<salt>:<hex>) -> accepts matching pw, rejects wrong pw.
	salt := "testsalt123"
	rawPW := "hashed-pw-ok"
	sum := sha256.Sum256([]byte(salt + ":" + rawPW))
	cfg.AdminPass = ""
	cfg.AdminPassHash = "sha256:" + salt + ":" + hex.EncodeToString(sum[:])

	if r, _ := postLogin(map[string]string{"username": "operator1", "password": rawPW}); r.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with matching salted hash, got %d", r.StatusCode)
	}
	if r, _ := postLogin(map[string]string{"username": "operator1", "password": "wrong"}); r.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 with wrong salted hash password, got %d", r.StatusCode)
	}

	// 4) Brute-force lockout: 5 fails (4 more after the wrong pw above) -> 6th returns 429 with retry_after_sec.
	for i := 0; i < 4; i++ {
		if r, _ := postLogin(map[string]string{"username": "operator1", "password": "wrong"}); r.StatusCode != http.StatusUnauthorized {
			t.Fatalf("fail #%d expected 401, got %d", i+2, r.StatusCode)
		}
	}
	rLock, lockOut := postLogin(map[string]string{"username": "operator1", "password": rawPW})
	if rLock.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after 5 failed attempts, got %d", rLock.StatusCode)
	}
	if sec, ok := lockOut["retry_after_sec"].(float64); !ok || sec <= 0 {
		t.Fatalf("expected positive retry_after_sec, got %#v", lockOut)
	}
}

func TestSnapshotStoresAndAgentPrefixFilter(t *testing.T) {
	resetAuthTestState(t)
	cfg.AdminToken = "test-store-tok"
	now := time.Now().UTC()

	agentsMu.Lock()
	origAgents := agents
	agents = map[string]*Agent{
		"agent-hub-1": {
			ID: "agent-hub-1", Hostname: "PC001", Transport: "http", Online: true, GameActive: true,
			RemoteAddr: "222.102.218.1", StoreFamily: "playfactory", StoreName: "허브", StoreServer: "222.102.218.252",
			LastSeen: now,
		},
		"agent-hub-2": {
			ID: "agent-hub-2", Hostname: "PC002", Transport: "http", Online: false,
			RemoteAddr: "222.102.218.2", LastSeen: now.Add(-1 * time.Hour),
		},
		"agent-new-net": {
			ID: "agent-new-net", Hostname: "PC010", Transport: "http", Online: true,
			RemoteAddr: "210.92.204.47", LastSeen: now,
		},
		"agent-unknown": {
			ID: "agent-unknown", Hostname: "PC999", Transport: "http", Online: false,
			LastSeen: now.Add(-2 * time.Hour),
		},
		"onpxe-hub-1": {
			ID: "onpxe-hub-1", Hostname: "PC001", Transport: "http", Online: true,
			RemoteAddr: "222.102.218.1", LastSeen: now,
		},
		"onpxe-other": {
			ID: "onpxe-other", Hostname: "PC050", Transport: "http", Online: false,
			RemoteAddr: "210.92.204.50", LastSeen: now.Add(-3 * time.Hour),
		},
	}
	agentsMu.Unlock()
	t.Cleanup(func() {
		agentsMu.Lock()
		agents = origAgents
		agentsMu.Unlock()
	})

	stores := snapshotStores()
	if len(stores) != 3 {
		t.Fatalf("expected 3 store buckets (허브, 210.92.204.0/24, (미상)), got %d: %#v", len(stores), stores)
	}
	if stores[0].Name != "허브" || stores[0].OurTotal != 2 || stores[0].OurOnline != 1 || stores[0].OurGame != 1 || stores[0].BrokerTotal != 1 || stores[0].BrokerOnline != 1 {
		t.Fatalf("unexpected hub bucket: %#v", stores[0])
	}
	if stores[1].Name != "210.92.204.0/24" || stores[1].OurTotal != 1 || stores[1].OurOnline != 1 || stores[1].BrokerTotal != 1 || stores[1].BrokerOnline != 0 {
		t.Fatalf("unexpected 210.92.204.0/24 bucket: %#v", stores[1])
	}
	if stores[2].Name != "(미상)" || stores[2].OurTotal != 1 || stores[2].OurOnline != 0 {
		t.Fatalf("expected (미상) last with 1 offline agent, got %#v", stores[2])
	}

	// Verify /admin/agents?prefix=agent- and ?prefix=agent-&online_only=1
	mux := http.NewServeMux()
	mux.HandleFunc("/admin/agents", requireAdmin(handleAdminAgents))
	srv := httptest.NewServer(mux)
	defer srv.Close()

	getCount := func(q string) int {
		req, _ := http.NewRequest(http.MethodGet, srv.URL+"/admin/agents"+q, nil)
		req.Header.Set("X-Auth-Token", cfg.AdminToken)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("GET /admin/agents%s: %v", q, err)
		}
		defer resp.Body.Close()
		var out map[string]interface{}
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
			t.Fatalf("decode: %v", err)
		}
		return int(out["count"].(float64))
	}
	if n := getCount(""); n != 6 {
		t.Fatalf("expected count=6 for all agents, got %d", n)
	}
	if n := getCount("?prefix=agent-"); n != 4 {
		t.Fatalf("expected count=4 for prefix=agent-, got %d", n)
	}
	if n := getCount("?prefix=agent-&online_only=1"); n != 2 {
		t.Fatalf("expected count=2 for prefix=agent-&online_only=1, got %d", n)
	}
}

func TestPersistAgentStoreMetadataRoundTrip(t *testing.T) {
	resetAuthTestState(t)
	cfg.DataDir = t.TempDir()
	now := time.Now().UTC().Truncate(time.Second)

	agentsMu.Lock()
	origAgents := agents
	agents = map[string]*Agent{
		"agent-persist-1": {
			ID:           "agent-persist-1",
			StableID:     "agent-persist-1",
			Hostname:     "PC170",
			Username:     "Administrator",
			OS:           "windows",
			Arch:         "amd64",
			PID:          4321,
			Version:      "1.7.0",
			Transport:    "wss",
			RemoteAddr:   "222.102.218.170",
			IPs:          []string{"192.168.0.170", "222.102.218.170"},
			StoreFamily:  "playfactory",
			StoreName:    "허브(목포산정)",
			StoreServer:  "222.102.218.252",
			StoreSeq:     "99001",
			StoreRunPath: `H:\GamePot_Client\run\PFGameSync.bat`,
			FirstSeen:    now.Add(-time.Hour),
			LastSeen:     now,
			Online:       true,
		},
	}
	agentsMu.Unlock()

	t.Cleanup(func() {
		agentsMu.Lock()
		agents = origAgents
		agentsMu.Unlock()
	})

	saveState()

	agentsMu.Lock()
	agents = map[string]*Agent{}
	agentsMu.Unlock()

	loadState()

	agentsMu.RLock()
	got := agents["agent-persist-1"]
	agentsMu.RUnlock()
	if got == nil {
		t.Fatal("expected agent-persist-1 after loadState")
	}
	if got.Online {
		t.Fatalf("expected loaded agent Online=false, got true")
	}
	if got.RemoteAddr != "222.102.218.170" || len(got.IPs) != 2 || got.IPs[0] != "192.168.0.170" {
		t.Fatalf("IP metadata lost: remote=%q ips=%#v", got.RemoteAddr, got.IPs)
	}
	if got.StoreFamily != "playfactory" || got.StoreName != "허브(목포산정)" || got.StoreServer != "222.102.218.252" || got.StoreSeq != "99001" || got.StoreRunPath != `H:\GamePot_Client\run\PFGameSync.bat` {
		t.Fatalf("store metadata lost: %#v", got)
	}
}
