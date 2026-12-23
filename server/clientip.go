package main

import (
	"net"
	"net/http"
	"strings"
	"sync"
)

// clientIP.go — real client address behind a reverse proxy (Cloudflare).
//
// Why this exists: with the C2 fronted by Cloudflare every request arrives from
// a Cloudflare edge IP, so
//   - Agent.RemoteAddr would record the edge, not the seat, and
//   - rateLimitMiddleware would key every seat of every site on the same few
//     edge IPs and start returning 429 to everyone at once.
//
// Security: headers are only honoured when the TCP peer itself is a trusted
// proxy (Cloudflare's published ranges, plus anything in C2_TRUST_PROXY). A
// direct connection to the origin cannot spoof CF-Connecting-IP, which keeps
// the "hide the origin IP" property meaningful.

// Cloudflare's published edge ranges (https://www.cloudflare.com/ips/).
var cfRanges = []string{
	"173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
	"141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
	"197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
	"104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
	"2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
	"2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
}

var (
	trustedProxyOnce sync.Once
	trustedProxies   []*net.IPNet
)

func initTrustedProxies() {
	trustedProxyOnce.Do(func() {
		cidrs := append([]string{}, cfRanges...)
		// C2_TRUST_PROXY: extra CIDRs ("10.0.0.0/8,192.168.0.0/16") for the lab,
		// where a local nginx/caddy may sit in front instead of Cloudflare.
		if extra := strings.TrimSpace(cfg.TrustProxy); extra != "" {
			for _, c := range strings.Split(extra, ",") {
				if c = strings.TrimSpace(c); c != "" {
					cidrs = append(cidrs, c)
				}
			}
		}
		for _, c := range cidrs {
			if _, n, err := net.ParseCIDR(c); err == nil {
				trustedProxies = append(trustedProxies, n)
			}
		}
	})
}

func hostOnly(addr string) string {
	if h, _, err := net.SplitHostPort(addr); err == nil {
		return h
	}
	return strings.Trim(addr, "[]")
}

func isTrustedProxy(ipStr string) bool {
	initTrustedProxies()
	ip := net.ParseIP(strings.Trim(ipStr, "[]"))
	if ip == nil {
		return false
	}
	for _, n := range trustedProxies {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

func isValidIP(s string) bool { return net.ParseIP(strings.Trim(s, "[]")) != nil }

// clientIP returns the best-known address of the actual client.
func clientIP(r *http.Request) string {
	peer := hostOnly(r.RemoteAddr)
	if !isTrustedProxy(peer) {
		return peer
	}
	if cf := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); isValidIP(cf) {
		return strings.Trim(cf, "[]")
	}
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		// Left-most public entry is the original client; private hops may be
		// listed first when a local proxy sits behind Cloudflare.
		var first string
		for _, part := range strings.Split(xff, ",") {
			part = strings.TrimSpace(part)
			if !isValidIP(part) {
				continue
			}
			if first == "" {
				first = part
			}
			if ip := net.ParseIP(part); ip != nil && !ip.IsPrivate() && !ip.IsLoopback() {
				return part
			}
		}
		if first != "" {
			return first
		}
	}
	if xr := strings.TrimSpace(r.Header.Get("X-Real-IP")); isValidIP(xr) {
		return xr
	}
	return peer
}
