package main

import (
	"encoding/json"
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

func TestPendingProfileReportKeepsCaptureTimeOnRetryAndNegotiatesAge(t *testing.T) {
	at := time.Now()
	sample := &profileSample{ObservedAtMs: at.Add(-time.Minute).UnixMilli()}
	first := pendingProfileReport("session", 7, sample, at, at, true)
	afterRetry := pendingProfileReport("session", 7, sample, at, at.Add(4*time.Second), true)
	if first.SampleAgeMs == nil || *first.SampleAgeMs != 0 ||
		afterRetry.SampleAgeMs == nil || *afterRetry.SampleAgeMs != 4000 {
		t.Fatalf("capture age did not survive retry: first=%+v, retry=%+v", first, afterRetry)
	}
	if afterRetry.Sequence != first.Sequence || afterRetry.Sample.ObservedAtMs != sample.ObservedAtMs {
		t.Fatalf("retry changed the sampled counters or identity: %+v", afterRetry)
	}
	legacy := pendingProfileReport("session", 7, sample, at, at.Add(4*time.Second), false)
	heartbeat := pendingProfileReport("session", 8, nil, at, at.Add(4*time.Second), true)
	for _, report := range []profileReport{legacy, heartbeat} {
		body, err := json.Marshal(report)
		if err != nil {
			t.Fatal(err)
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(body, &fields); err != nil {
			t.Fatal(err)
		}
		if _, found := fields["sampleAgeMs"]; found {
			t.Fatalf("unexpected age in %s", body)
		}
	}
}

func TestAdvanceProfileDeadlinePreservesCadence(t *testing.T) {
	start := time.Unix(0, 0)
	if got := advanceProfileDeadline(start, start.Add(25*time.Millisecond), time.Second); !got.Equal(start.Add(time.Second)) {
		t.Fatalf("small processing delay shifted the deadline: %v", got)
	}
	if got := advanceProfileDeadline(start, start.Add(3400*time.Millisecond), time.Second); !got.Equal(start.Add(4 * time.Second)) {
		t.Fatalf("expected missed slots to be skipped: %v", got)
	}
}
