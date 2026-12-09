package main

import (
	"bufio"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// profileSample records counters as seen from the workload. Center computes rates over the measured interval.
type profileSample struct {
	ObservedAtMs     int64   `json:"observedAtMs"`
	CPUUsageMicros   *uint64 `json:"cpuUsageMicros,omitempty"`
	MemoryBytes      *uint64 `json:"memoryBytes,omitempty"`
	MemoryLimitBytes *uint64 `json:"memoryLimitBytes,omitempty"`
	DiskReadBytes    *uint64 `json:"diskReadBytes,omitempty"`
	DiskWriteBytes   *uint64 `json:"diskWriteBytes,omitempty"`
	NetworkRxBytes   *uint64 `json:"networkRxBytes,omitempty"`
	NetworkTxBytes   *uint64 `json:"networkTxBytes,omitempty"`
}

func readProfileCounter(path string) *uint64 {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	n, err := strconv.ParseUint(strings.TrimSpace(string(raw)), 10, 64)
	if err != nil {
		return nil
	}
	return &n
}

func profileCgroup(proc, root string) (string, error) {
	raw, err := os.ReadFile(filepath.Join(proc, "self/cgroup"))
	if err != nil {
		return "", err
	}
	for _, line := range strings.Split(string(raw), "\n") {
		if suffix, ok := strings.CutPrefix(line, "0::"); ok && strings.HasPrefix(suffix, "/") {
			if filepath.Clean(suffix) != suffix {
				break
			}
			return filepath.Join(root, suffix), nil
		}
	}
	return "", errors.New("workload cgroup v2 is unavailable")
}

func cpuUsage(dir string) *uint64 {
	raw, err := os.ReadFile(filepath.Join(dir, "cpu.stat"))
	if err != nil {
		return nil
	}
	for _, line := range strings.Split(string(raw), "\n") {
		key, value, ok := strings.Cut(line, " ")
		if ok && key == "usage_usec" {
			micros, err := strconv.ParseUint(strings.TrimSpace(value), 10, 64)
			if err == nil {
				return &micros
			}
		}
	}
	return nil
}

func diskIO(dir string) (*uint64, *uint64) {
	f, err := os.Open(filepath.Join(dir, "io.stat"))
	if err != nil {
		return nil, nil
	}
	defer f.Close()
	var read, written uint64
	scan := bufio.NewScanner(f)
	for scan.Scan() {
		for _, field := range strings.Fields(scan.Text()) {
			key, value, ok := strings.Cut(field, "=")
			if !ok {
				continue
			}
			n, err := strconv.ParseUint(value, 10, 64)
			if err != nil {
				continue
			}
			switch key {
			case "rbytes":
				read += n
			case "wbytes":
				written += n
			}
		}
	}
	if scan.Err() != nil {
		return nil, nil
	}
	return &read, &written
}

func networkIO(proc string) (*uint64, *uint64) {
	f, err := os.Open(filepath.Join(proc, "net/dev"))
	if err != nil {
		return nil, nil
	}
	defer f.Close()
	var rx, tx uint64
	scan := bufio.NewScanner(f)
	for scan.Scan() {
		name, counters, ok := strings.Cut(scan.Text(), ":")
		if !ok || strings.TrimSpace(name) == "lo" {
			continue
		}
		fields := strings.Fields(counters)
		if len(fields) != 16 {
			return nil, nil
		}
		received, errR := strconv.ParseUint(fields[0], 10, 64)
		sent, errS := strconv.ParseUint(fields[8], 10, 64)
		if errR != nil || errS != nil {
			return nil, nil
		}
		rx += received
		tx += sent
	}
	if scan.Err() != nil {
		return nil, nil
	}
	return &rx, &tx
}

func readProfile(proc, cgroups string, at time.Time) (profileSample, error) {
	dir, err := profileCgroup(proc, cgroups)
	if err != nil {
		return profileSample{}, err
	}
	read, written := diskIO(dir)
	rx, tx := networkIO(proc)
	return profileSample{
		ObservedAtMs:     at.UnixMilli(),
		CPUUsageMicros:   cpuUsage(dir),
		MemoryBytes:      readProfileCounter(filepath.Join(dir, "memory.current")),
		MemoryLimitBytes: readProfileCounter(filepath.Join(dir, "memory.max")),
		DiskReadBytes:    read, DiskWriteBytes: written,
		NetworkRxBytes: rx, NetworkTxBytes: tx,
	}, nil
}
