package main

import (
	"net"
	"testing"
)

func TestDedupSorted(t *testing.T) {
	got := dedupSorted([]string{"b", "a", "b", "a"})
	if len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("dedupSorted = %v", got)
	}
	if dedupSorted(nil) != nil {
		t.Fatal("nil input must stay nil")
	}
}

func TestLooksVirtual(t *testing.T) {
	for _, n := range []string{"VMware Network Adapter VMnet8", "TAP-Windows Adapter V9", "Hyper-V Virtual Ethernet Adapter #2"} {
		if !looksVirtual(n) {
			t.Fatalf("%q should be virtual", n)
		}
	}
	for _, n := range []string{"Realtek PCIe GbE Family Controller", "Intel(R) Ethernet Connection I219-V"} {
		if looksVirtual(n) {
			t.Fatalf("%q should be physical", n)
		}
	}
}

func TestLooksVirtualMAC(t *testing.T) {
	// TAP-Windows(00:FF:…) 와 VMware 는 이미지에 같은 MAC 으로 복제된다.
	for _, s := range []string{"00:ff:d5:01:53:cc", "00:50:56:c0:00:08", "08:00:27:12:34:56"} {
		hw, _ := net.ParseMAC(s)
		if !looksVirtualMAC(hw) {
			t.Fatalf("%s should be a virtual OUI", s)
		}
	}
	for _, s := range []string{"f4:b5:20:6b:fd:83", "a8:a1:59:fc:a4:a4"} {
		hw, _ := net.ParseMAC(s)
		if looksVirtualMAC(hw) {
			t.Fatalf("%s should not be a virtual OUI", s)
		}
	}
}

func TestHardwareIdentityStable(t *testing.T) {
	a := hardwareIdentity()
	b := hardwareIdentity()
	if a != b {
		t.Fatalf("identity not stable: %q vs %q", a, b)
	}
	if a == "" {
		t.Log("no hardware identity on this host -> agent falls back to hostname|username")
		return
	}
	t.Logf("identity base = %s", a)
}

func TestStableIDDiffersByHardwareKey(t *testing.T) {
	// 노하드 핵심: 같은 hostname/user 라도 MAC 이 다르면 id 가 달라야 한다.
	a := deriveStableID("mac:aa:bb:cc:dd:ee:01", "", "windows", "amd64")
	b := deriveStableID("mac:aa:bb:cc:dd:ee:02", "", "windows", "amd64")
	c := deriveStableID("mac:aa:bb:cc:dd:ee:01", "", "windows", "amd64")
	if a == b {
		t.Fatalf("different MACs produced the same id: %s", a)
	}
	if a != c {
		t.Fatalf("same MAC produced different ids: %s vs %s", a, c)
	}
	// 같은 이미지의 hostname 이 같아도, MAC 이 다르면 갈린다(위 두 줄이 그 증명).
	t.Logf("ids: %s / %s", a, b)
}
