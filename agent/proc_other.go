//go:build !windows

package main

func listProcessImagesNative() (map[string]int, error) {
	return nil, nil
}
