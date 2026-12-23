package main

import (
	crand "crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	adminSessionPrefix = "adm_"
	maxAdminSessions   = 256
	loginMaxFails      = 5
	loginLockDuration  = 5 * time.Minute
	loginFailWindow    = 10 * time.Minute
)

type adminSession struct {
	Username  string
	CreatedAt time.Time
	ExpiresAt time.Time
}

type loginFailState struct {
	Fails     int
	LockUntil time.Time
	LastFail  time.Time
}

var (
	adminSessMu   sync.RWMutex
	adminSessions = map[string]*adminSession{}

	loginFailMu sync.Mutex
	loginFails  = map[string]*loginFailState{}
)

func adminPasswordLoginEnabled() bool {
	return cfg.AdminUser != "" && (cfg.AdminPassHash != "" || cfg.AdminPass != "")
}

func verifyAdminPassword(user, pass string) bool {
	if !adminPasswordLoginEnabled() {
		return false
	}
	userOK := subtleConstantTimeEq(user, cfg.AdminUser)
	passOK := false
	if cfg.AdminPassHash != "" {
		parts := strings.Split(cfg.AdminPassHash, ":")
		if len(parts) == 3 && parts[0] == "sha256" {
			salt := parts[1]
			want := strings.ToLower(parts[2])
			sum := sha256.Sum256([]byte(salt + ":" + pass))
			passOK = subtleConstantTimeEq(hex.EncodeToString(sum[:]), want)
		} else if len(parts) == 2 && parts[0] == "sha256" {
			want := strings.ToLower(parts[1])
			sum := sha256.Sum256([]byte(pass))
			passOK = subtleConstantTimeEq(hex.EncodeToString(sum[:]), want)
		}
	} else {
		passOK = subtleConstantTimeEq(pass, cfg.AdminPass)
	}
	return userOK && passOK
}

func issueAdminSession(username string) (string, time.Time, error) {
	buf := make([]byte, 32)
	if _, err := crand.Read(buf); err != nil {
		return "", time.Time{}, err
	}
	tok := adminSessionPrefix + hex.EncodeToString(buf)
	now := time.Now().UTC()
	ttl := cfg.AdminSessionTTL
	if ttl <= 0 {
		ttl = 12 * time.Hour
	}
	exp := now.Add(ttl)

	adminSessMu.Lock()
	for k, s := range adminSessions {
		if !now.Before(s.ExpiresAt) {
			delete(adminSessions, k)
		}
	}
	if len(adminSessions) >= maxAdminSessions {
		var oldestKey string
		var oldestTime time.Time
		for k, s := range adminSessions {
			if oldestKey == "" || s.CreatedAt.Before(oldestTime) {
				oldestKey = k
				oldestTime = s.CreatedAt
			}
		}
		if oldestKey != "" {
			delete(adminSessions, oldestKey)
		}
	}
	adminSessions[tok] = &adminSession{
		Username:  username,
		CreatedAt: now,
		ExpiresAt: exp,
	}
	adminSessMu.Unlock()
	return tok, exp, nil
}

func validAdminSession(tok string) (*adminSession, bool) {
	if !strings.HasPrefix(tok, adminSessionPrefix) {
		return nil, false
	}
	now := time.Now().UTC()
	adminSessMu.RLock()
	s, ok := adminSessions[tok]
	if !ok {
		adminSessMu.RUnlock()
		return nil, false
	}
	cp := *s
	adminSessMu.RUnlock()
	if !now.Before(cp.ExpiresAt) {
		adminSessMu.Lock()
		if cur, exists := adminSessions[tok]; exists && !now.Before(cur.ExpiresAt) {
			delete(adminSessions, tok)
		}
		adminSessMu.Unlock()
		return nil, false
	}
	return &cp, true
}

func revokeAdminSession(tok string) bool {
	if tok == "" {
		return false
	}
	adminSessMu.Lock()
	_, ok := adminSessions[tok]
	delete(adminSessions, tok)
	adminSessMu.Unlock()
	return ok
}

func adminAuthOK(tok string) bool {
	if tok == "" {
		return false
	}
	if tokenOK(tok, cfg.AdminToken) {
		return true
	}
	_, ok := validAdminSession(tok)
	return ok
}

func checkLoginLocked(ip string) (bool, int) {
	now := time.Now()
	loginFailMu.Lock()
	defer loginFailMu.Unlock()
	st, ok := loginFails[ip]
	if !ok {
		return false, 0
	}
	if now.Before(st.LockUntil) {
		sec := int(st.LockUntil.Sub(now).Seconds()) + 1
		if sec < 1 {
			sec = 1
		}
		return true, sec
	}
	return false, 0
}

func recordLoginFail(ip string) {
	now := time.Now()
	loginFailMu.Lock()
	defer loginFailMu.Unlock()
	st, ok := loginFails[ip]
	if !ok {
		st = &loginFailState{}
		loginFails[ip] = st
	} else if !st.LastFail.IsZero() && now.Sub(st.LastFail) > loginFailWindow {
		st.Fails = 0
	}
	st.LastFail = now
	st.Fails++
	if st.Fails >= loginMaxFails {
		st.LockUntil = now.Add(loginLockDuration)
		st.Fails = 0
	}
}

func clearLoginFail(ip string) {
	loginFailMu.Lock()
	delete(loginFails, ip)
	loginFailMu.Unlock()
}

func handleAdminAuthConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"password_login": adminPasswordLoginEnabled(),
		"token_login":    true,
	})
}

func handleAdminLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	ip := clientIP(r)
	if locked, sec := checkLoginLocked(ip); locked {
		writeJSON(w, http.StatusTooManyRequests, map[string]interface{}{
			"error":           "too many failed attempts",
			"retry_after_sec": sec,
		})
		return
	}
	defer r.Body.Close()
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Token    string `json:"token"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]interface{}{"error": "bad json"})
		return
	}
	tokIn := strings.TrimSpace(req.Token)
	if tokIn != "" {
		if !tokenOK(tokIn, cfg.AdminToken) {
			recordLoginFail(ip)
			logPrintf("admin token login fail ip=%s", ip)
			writeJSON(w, http.StatusUnauthorized, map[string]interface{}{"error": "invalid credentials"})
			return
		}
		clearLoginFail(ip)
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"ok":        true,
			"token":     tokIn,
			"auth_type": "token",
		})
		return
	}
	if !adminPasswordLoginEnabled() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]interface{}{"error": "password login not configured"})
		return
	}
	user := strings.TrimSpace(req.Username)
	if !verifyAdminPassword(user, req.Password) {
		recordLoginFail(ip)
		logPrintf("admin login fail ip=%s user=%q", ip, user)
		writeJSON(w, http.StatusUnauthorized, map[string]interface{}{"error": "invalid credentials"})
		return
	}
	clearLoginFail(ip)
	tok, exp, err := issueAdminSession(cfg.AdminUser)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]interface{}{"error": "session error"})
		return
	}
	logPrintf("admin login ok ip=%s user=%s", ip, cfg.AdminUser)
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"ok":         true,
		"token":      tok,
		"username":   cfg.AdminUser,
		"auth_type":  "password",
		"expires_at": exp.Format(time.RFC3339),
	})
}

func handleAdminLogout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	revokeAdminSession(extractToken(r))
	writeJSON(w, http.StatusOK, map[string]interface{}{"ok": true})
}

func handleAdminMe(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	tok := extractToken(r)
	if s, ok := validAdminSession(tok); ok {
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"ok":         true,
			"auth_type":  "password",
			"username":   s.Username,
			"expires_at": s.ExpiresAt.Format(time.RFC3339),
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"ok":        true,
		"auth_type": "token",
		"username":  "",
	})
}
