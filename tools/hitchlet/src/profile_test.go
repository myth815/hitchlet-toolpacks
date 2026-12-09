package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestReadProfileReadsOnlyWorkloadCounters(t *testing.T) {
	root := t.TempDir()
	proc, cgroups := filepath.Join(root, "proc"), filepath.Join(root, "cgroup")
	fixture := map[string]string{
		"proc/self/cgroup":            "0::/lease\n",
		"cgroup/lease/cpu.stat":       "usage_usec 178000\nuser_usec 1234\n",
		"cgroup/lease/memory.current": "2000\n",
		"cgroup/lease/memory.max":     "805306368\n",
		"cgroup/lease/io.stat":        "8:1 rbytes=25 wbytes=40 rios=1\n8:2 rbytes=1 wbytes=5\n",
		"proc/net/dev":                "Inter-| Receive | Transmit\nlo: 4000 0 0 0 0 0 0 0 6000 0 0 0 0 0 0 0\neth0: 123 0 0 0 0 0 0 0 540 0 0 0 0 0 0 0\n",
	}
	for path, content := range fixture {
		full := filepath.Join(root, path)
		if err := os.MkdirAll(filepath.Dir(full), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	result, err := readProfile(proc, cgroups, time.UnixMilli(123456))
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		got  *uint64
		want uint64
	}{
		{"CPU", result.CPUUsageMicros, 178000}, {"memory", result.MemoryBytes, 2000},
		{"limit", result.MemoryLimitBytes, 805306368}, {"disk read", result.DiskReadBytes, 26},
		{"disk write", result.DiskWriteBytes, 45}, {"receive", result.NetworkRxBytes, 123},
		{"send", result.NetworkTxBytes, 540},
	}
	for _, c := range cases {
		if c.got == nil || *c.got != c.want {
			t.Errorf("%s = %v, want %d", c.name, c.got, c.want)
		}
	}
	if result.ObservedAtMs != 123456 {
		t.Fatal(result.ObservedAtMs)
	}
}
