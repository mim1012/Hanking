package main

import (
	"bytes"
	"net"
	"sort"
	"strings"
)

// hardwareIdentity returns a per-machine identity string that is stable across
// reboots AND independent of the OS image.
//
// Why this exists (no-harddisk / 디스크리스 PC방):
//   - PFGameDisk seats all boot the SAME image, so anything stored in the image
//     (hostname, username, MachineGuid, virtual-adapter MACs) is IDENTICAL on
//     every seat. Using any of them as agent_id collapses 128 seats into one
//     agent on the server.
//   - The only per-seat value is the PHYSICAL NIC's burned-in MAC.
//
// Order: physical (universal, non-virtual) MACs -> MachineGuid -> "" (caller
// falls back to hostname|username). The result is prefixed so a change of
// source is visible in the id base.
func hardwareIdentity() string {
	if macs := physicalMACs(); len(macs) > 0 {
		return "mac:" + strings.Join(macs, ",")
	}
	if guid := machineGUID(); guid != "" {
		return "mg:" + strings.ToLower(guid)
	}
	return ""
}

// virtualAdapterHints — adapters whose MAC lives in the image (or is generated
// at install time) rather than in the NIC's EEPROM. Their MACs repeat across
// clones, so they must not be the identity.
var virtualAdapterHints = []string{
	"vmware", "virtualbox", "vbox", "hyper-v", "vethernet",
	"tap-", "tap adapter", "tap-win", "openvpn", "wireguard", "wintun",
	"zerotier", "tailscale", "npcap", "loopback", "wan miniport",
	"bluetooth", "docker", "isatap", "teredo", "6to4", "pptp", "l2tp", "sstp",
}

// virtualMACPrefixes — OUI prefixes of adapters whose MAC is generated at
// install time (and therefore lives in the shared image, identical on every
// clone). Checked because Windows adapter NAMES are localized: a TAP-Windows
// adapter is "로컬 영역 연결" on a Korean seat and matches none of the words
// above.
var virtualMACPrefixes = [][]byte{
	{0x00, 0xFF},       // TAP-Windows / OpenVPN (2-byte OUI)
	{0x00, 0x50, 0x56}, // VMware (host-only / NAT)
	{0x00, 0x0C, 0x29}, // VMware
	{0x00, 0x05, 0x69}, // VMware
	{0x08, 0x00, 0x27}, // VirtualBox
	{0x00, 0x15, 0x5D}, // Hyper-V
	{0x52, 0x54, 0x00}, // QEMU/KVM
	{0x00, 0x1C, 0x42}, // Parallels
	{0x00, 0x03, 0xFF}, // Virtual PC
}

func looksVirtualMAC(hw net.HardwareAddr) bool {
	for _, p := range virtualMACPrefixes {
		if bytes.HasPrefix(hw, p) {
			return true
		}
	}
	return false
}

func looksVirtual(name string) bool {
	n := strings.ToLower(name)
	for _, h := range virtualAdapterHints {
		if strings.Contains(n, h) {
			return true
		}
	}
	return false
}

// physicalMACs returns the sorted, de-duplicated set of MACs that are safe to
// use as identity. Preference: universal (vendor-burned) + non-virtual name;
// if that yields nothing, fall back to every usable non-loopback MAC so the
// agent still gets a per-machine id on odd hardware.
func physicalMACs() []string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	var preferred, fallback []string
	for _, iface := range ifaces {
		if iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		hw := iface.HardwareAddr
		if len(hw) < 6 {
			continue
		}
		mac := strings.ToLower(hw.String())
		if mac == "" || mac == "00:00:00:00:00:00" {
			continue
		}
		fallback = append(fallback, mac)
		// bit 0x02 of the first octet = locally administered address, which is
		// what software adapters normally use.
		if hw[0]&0x02 == 0 && !looksVirtual(iface.Name) && !looksVirtualMAC(hw) {
			preferred = append(preferred, mac)
		}
	}
	out := dedupSorted(preferred)
	if len(out) == 0 {
		out = dedupSorted(fallback)
	}
	return out
}

func dedupSorted(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	sort.Strings(in)
	out := in[:1]
	for _, s := range in[1:] {
		if s != out[len(out)-1] {
			out = append(out, s)
		}
	}
	return out
}
