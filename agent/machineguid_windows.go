//go:build windows

package main

import (
	"strings"

	"golang.org/x/sys/windows/registry"
)

// machineGUID reads HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid.
//
// HONEST CAVEAT: on a no-harddisk seat this value lives INSIDE the image, so it
// is identical on every clone. It is therefore only a fallback for machines
// with no usable physical NIC — the primary key must stay the MAC.
func machineGUID() string {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE,
		`SOFTWARE\Microsoft\Cryptography`,
		registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return ""
	}
	defer k.Close()
	v, _, err := k.GetStringValue("MachineGuid")
	if err != nil {
		return ""
	}
	return strings.TrimSpace(v)
}
