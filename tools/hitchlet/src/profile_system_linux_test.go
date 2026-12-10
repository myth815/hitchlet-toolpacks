package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestDockerdForSocketSelectsExactDaemon(t *testing.T) {
	root := t.TempDir()
	for name, value := range map[string]string{
		"first.sock": "", "second engine.sock": "",
		"proc/101/comm": "dockerd\n", "proc/202/comm": "dockerd\n",
		"proc/1/comm":       "systemd\n",
		"proc/99/comm":      "desktop-proxy\n",
		"proc/net/unix":     fmt.Sprintf("0: 0 0 00010000 0001 01 711 %s\n", filepath.Join(root, "first.sock")),
		"proc/101/net/unix": fmt.Sprintf("0: 0 0 00010000 0001 01 711 %s\n", filepath.Join(root, "first.sock")),
		"proc/202/net/unix": fmt.Sprintf("0: 0 0 00010000 0001 01 822 %s\n", filepath.Join(root, "second engine.sock")),
	} {
		file := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for pid, target := range map[string]string{"1": "socket:[822]", "101": "socket:[711]", "202": "socket:[822]", "99": "socket:[933]"} {
		path := filepath.Join(root, "proc", pid, "fd")
		if err := os.MkdirAll(path, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(target, filepath.Join(path, "3")); err != nil {
			t.Fatal(err)
		}
	}
	proc := filepath.Join(root, "proc")
	socket := filepath.Join(root, "second engine.sock")
	for _, peer := range []int{1, 202} {
		pid, err := dockerdHoldingListener(proc, socket, peer)
		if err != nil || pid != 202 {
			t.Fatalf("selected %d (%v), want 202", pid, err)
		}
	}
	if _, err := dockerdHoldingListener(proc, socket, 99); !errors.Is(err, errProfileLocation) {
		t.Fatalf("proxied socket produced a local process: %v", err)
	}
	if err := os.Remove(filepath.Join(root, "proc", "202", "fd", "3")); err != nil {
		t.Fatal(err)
	}
	if _, err := dockerdHoldingListener(proc, socket, 1); !errors.Is(err, errProfileLocation) {
		t.Fatal("a non-dockerd listener was accepted")
	}
}
