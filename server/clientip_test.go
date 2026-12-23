package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

func TestMain(m *testing.M) {
	cfg.TrustProxy = "10.9.0.0/16,192.168.0.0/16"
	os.Exit(m.Run())
}

func req(remote string, hdr map[string]string) *http.Request {
	r := httptest.NewRequest("GET", "https://c2.example/beacon", nil)
	r.RemoteAddr = remote
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	return r
}

func TestClientIP(t *testing.T) {
	cases := []struct {
		name   string
		remote string
		hdr    map[string]string
		want   string
	}{
		{"직결: 헤더 없음", "203.0.113.9:5555", nil, "203.0.113.9"},
		{"직결: 사칭 헤더는 무시", "203.0.113.9:5555",
			map[string]string{"CF-Connecting-IP": "1.2.3.4"}, "203.0.113.9"},
		{"CF 엣지: CF-Connecting-IP 채택", "172.64.10.5:443",
			map[string]string{"CF-Connecting-IP": "121.182.213.90"}, "121.182.213.90"},
		{"CF 엣지: XFF 사설 홉 건너뜀", "172.64.10.5:443",
			map[string]string{"X-Forwarded-For": "10.0.0.7, 121.182.213.90, 172.64.10.5"}, "121.182.213.90"},
		{"로컬 프록시(C2_TRUST_PROXY)", "10.9.1.5:8080",
			map[string]string{"X-Real-IP": "198.51.100.7"}, "198.51.100.7"},
		{"IPv6 CF 엣지", "[2606:4700::1]:443",
			map[string]string{"CF-Connecting-IP": "2001:db8::5"}, "2001:db8::5"},
	}
	for _, c := range cases {
		if got := clientIP(req(c.remote, c.hdr)); got != c.want {
			t.Errorf("%s: clientIP = %q, want %q", c.name, got, c.want)
		} else {
			t.Logf("OK %-32s -> %s", c.name, got)
		}
	}
}
