package main

import (
	"encoding/binary"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

var errProfileLocation = errors.New("the configured Docker socket has no local dockerd")
var profileListener = regexp.MustCompile(`^\s*\S+\s+\S+\s+\S+\s+00010000\s+0001\s+\S+\s+([0-9]+)\s+(/.*)$`)

// systemProfile binds a sample to a boot or to a particular incarnation of dockerd.
type systemProfile struct {
	Identity string        `json:"identity"`
	UptimeMs uint64        `json:"uptimeMs"`
	PID      int           `json:"pid,omitempty"`
	Sample   profileSample `json:"sample"`
}

func profileTicks(proc string) (uint64, error) {
	raw, err := os.ReadFile(filepath.Join(proc, "self/auxv"))
	if err != nil {
		return 0, err
	}
	word := strconv.IntSize / 8
	for i := 0; i+2*word <= len(raw); i += 2 * word {
		if word == 8 {
			if binary.NativeEndian.Uint64(raw[i:]) == 17 {
				return binary.NativeEndian.Uint64(raw[i+word:]), nil
			}
		} else if binary.NativeEndian.Uint32(raw[i:]) == 17 {
			return uint64(binary.NativeEndian.Uint32(raw[i+word:])), nil
		}
	}
	return 0, errors.New("Linux clock ticks are unavailable")
}

func profileReadFields(path string) ([]string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return strings.Fields(string(data)), nil
}

func profileKeyValues(path string) map[string]uint64 {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	values := map[string]uint64{}
	for _, line := range strings.Split(string(raw), "\n") {
		key, right, ok := strings.Cut(line, ":")
		fields := strings.Fields(right)
		if !ok || len(fields) == 0 {
			continue
		}
		value, err := strconv.ParseUint(fields[0], 10, 64)
		if err == nil {
			if len(fields) > 1 && fields[1] == "kB" {
				value *= 1024
			}
			values[key] = value
		}
	}
	return values
}

func profileValue(values map[string]uint64, key string) *uint64 {
	value, ok := values[key]
	if !ok {
		return nil
	}
	return &value
}

func profileUptime(proc string) (uint64, string, error) {
	fields, err := profileReadFields(filepath.Join(proc, "uptime"))
	if err != nil || len(fields) == 0 {
		return 0, "", errors.New("Linux uptime is unavailable")
	}
	uptime, err := strconv.ParseFloat(fields[0], 64)
	if err != nil || uptime < 0 {
		return 0, "", errors.New("Invalid Linux uptime")
	}
	boot, err := os.ReadFile(filepath.Join(proc, "sys/kernel/random/boot_id"))
	if err != nil || len(strings.TrimSpace(string(boot))) != 36 {
		return 0, "", errors.New("Linux boot identity is unavailable")
	}
	return uint64(uptime * 1000), strings.TrimSpace(string(boot)), nil
}

func profileHostStorage(proc, sys string) (*uint64, *uint64) {
	raw, err := os.ReadFile(filepath.Join(proc, "diskstats"))
	if err != nil {
		return nil, nil
	}
	var read, written uint64
	known := false
	for _, line := range strings.Split(string(raw), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 10 {
			continue
		}
		name := fields[2]
		// Count underlying devices once. Partitions and synthetic loop/ram devices are excluded.
		if strings.HasPrefix(name, "loop") || strings.HasPrefix(name, "ram") || strings.HasPrefix(name, "zram") {
			continue
		}
		slaves, err := os.ReadDir(filepath.Join(sys, "block", name, "slaves"))
		if err != nil || len(slaves) != 0 {
			continue
		}
		r, errR := strconv.ParseUint(fields[5], 10, 64)
		w, errW := strconv.ParseUint(fields[9], 10, 64)
		if errR == nil && errW == nil {
			read += r * 512
			written += w * 512
			known = true
		}
	}
	if !known {
		return nil, nil
	}
	return &read, &written
}

func profileHostNetwork(sys string) (*uint64, *uint64) {
	root := filepath.Join(sys, "class/net")
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, nil
	}
	var rx, tx uint64
	known := false
	for _, entry := range entries {
		path := filepath.Join(root, entry.Name())
		if _, err := os.Stat(filepath.Join(path, "device")); err != nil {
			continue
		}
		r := readProfileCounter(filepath.Join(path, "statistics/rx_bytes"))
		t := readProfileCounter(filepath.Join(path, "statistics/tx_bytes"))
		if r != nil && t != nil {
			rx += *r
			tx += *t
			known = true
		}
	}
	if !known {
		return nil, nil
	}
	return &rx, &tx
}

func readHostProfile(proc, sys string, at time.Time) (systemProfile, error) {
	uptime, boot, err := profileUptime(proc)
	if err != nil {
		return systemProfile{}, err
	}
	ticks, err := profileTicks(proc)
	if err != nil || ticks == 0 {
		return systemProfile{}, errors.New("Linux CPU clock is unavailable")
	}
	stats, err := os.ReadFile(filepath.Join(proc, "stat"))
	if err != nil {
		return systemProfile{}, err
	}
	first, _, _ := strings.Cut(string(stats), "\n")
	fields := strings.Fields(first)
	if len(fields) < 9 || fields[0] != "cpu" {
		return systemProfile{}, errors.New("Linux system CPU counters are unavailable")
	}
	var busy uint64
	for _, i := range []int{1, 2, 3, 6, 7, 8} {
		value, err := strconv.ParseUint(fields[i], 10, 64)
		if err != nil {
			return systemProfile{}, err
		}
		busy += value
	}
	micros := busy * 1_000_000 / ticks
	memory := profileKeyValues(filepath.Join(proc, "meminfo"))
	max := profileValue(memory, "MemTotal")
	available := profileValue(memory, "MemAvailable")
	var used *uint64
	if max != nil && available != nil && *available <= *max {
		value := *max - *available
		used = &value
	}
	read, written := profileHostStorage(proc, sys)
	rx, tx := profileHostNetwork(sys)
	return systemProfile{
		Identity: boot, UptimeMs: uptime,
		Sample: profileSample{
			ObservedAtMs: at.UnixMilli(), CPUUsageMicros: &micros, MemoryBytes: used,
			MemoryLimitBytes: max, DiskReadBytes: read, DiskWriteBytes: written,
			NetworkRxBytes: rx, NetworkTxBytes: tx,
		},
	}, nil
}

// dockerdForSocket resolves the daemon that actually owns the configured listening socket.
func dockerdForSocket(proc, path string) (int, error) {
	realPath, err := filepath.EvalSymlinks(path)
	if err != nil {
		return 0, err
	}
	connection, err := net.DialTimeout("unix", realPath, time.Second)
	if err != nil {
		return 0, err
	}
	defer connection.Close()
	raw, err := connection.(*net.UnixConn).SyscallConn()
	if err != nil {
		return 0, err
	}
	var peer *syscall.Ucred
	var credentialErr error
	if err := raw.Control(func(fd uintptr) {
		peer, credentialErr = syscall.GetsockoptUcred(int(fd), syscall.SOL_SOCKET, syscall.SO_PEERCRED)
	}); err != nil {
		return 0, err
	}
	if credentialErr != nil {
		return 0, credentialErr
	}
	return dockerdHoldingListener(proc, realPath, int(peer.Pid))
}

func profileSocketDescriptors(root string) map[string]bool {
	directory := filepath.Join(root, "fd")
	fds, _ := os.ReadDir(directory)
	sockets := map[string]bool{}
	for _, fd := range fds {
		target, err := os.Readlink(filepath.Join(directory, fd.Name()))
		if err == nil && strings.HasPrefix(target, "socket:[") {
			sockets[target] = true
		}
	}
	return sockets
}

func dockerdHoldingListener(proc, realPath string, peer int) (int, error) {
	if peer <= 0 {
		return 0, errProfileLocation
	}
	peerRoot := filepath.Join(proc, strconv.Itoa(peer))
	peerComm, err := os.ReadFile(filepath.Join(peerRoot, "comm"))
	if err != nil {
		return 0, errProfileLocation
	}
	peerFDs := profileSocketDescriptors(peerRoot)
	if strings.TrimSpace(string(peerComm)) == "dockerd" {
		if dockerdSharesListener(peerRoot, realPath, peerFDs, peerFDs) {
			return peer, nil
		}
		return 0, errProfileLocation
	}
	// Socket activation may report the creator's PID. Accept a daemon only when
	// it holds the same listening descriptor. A proxy's connected upstream FD
	// cannot satisfy this check.
	entries, err := os.ReadDir(proc)
	if err != nil {
		return 0, err
	}
	var owner int
	for _, entry := range entries {
		pid, err := strconv.Atoi(entry.Name())
		if err != nil || pid < 1 {
			continue
		}
		root := filepath.Join(proc, entry.Name())
		comm, err := os.ReadFile(filepath.Join(root, "comm"))
		if err != nil || strings.TrimSpace(string(comm)) != "dockerd" {
			continue
		}
		if dockerdSharesListener(root, realPath, peerFDs, profileSocketDescriptors(root)) {
			if owner != 0 {
				return 0, errProfileLocation
			}
			owner = pid
		}
	}
	if owner == 0 {
		return 0, errProfileLocation
	}
	return owner, nil
}

func dockerdSharesListener(root, realPath string, peerFDs, daemonFDs map[string]bool) bool {
	// RootlessKit may place dockerd in a different network namespace.
	data, err := os.ReadFile(filepath.Join(root, "net/unix"))
	if err != nil {
		return false
	}
	for _, line := range strings.Split(string(data), "\n") {
		listener := profileListener.FindStringSubmatch(line)
		if listener == nil {
			continue
		}
		descriptor := "socket:[" + listener[1] + "]"
		if peerFDs[descriptor] && daemonFDs[descriptor] {
			actual, err := filepath.EvalSymlinks(listener[2])
			if err == nil && actual == realPath {
				return true
			}
		}
	}
	return false
}

func dockerdStat(root string) (uint64, uint64, error) {
	raw, err := os.ReadFile(filepath.Join(root, "stat"))
	if err != nil {
		return 0, 0, err
	}
	_, suffix, ok := strings.Cut(string(raw), "(dockerd) ")
	fields := strings.Fields(suffix)
	if !ok || len(fields) < 20 {
		return 0, 0, errors.New("dockerd process identity cannot be verified")
	}
	user, errU := strconv.ParseUint(fields[11], 10, 64)
	system, errS := strconv.ParseUint(fields[12], 10, 64)
	start, errT := strconv.ParseUint(fields[19], 10, 64)
	if errU != nil || errS != nil || errT != nil {
		return 0, 0, errors.New("dockerd CPU counters are unavailable")
	}
	return user + system, start, nil
}

func readDockerdProfile(proc, socket string, at time.Time) (systemProfile, error) {
	uptime, boot, err := profileUptime(proc)
	if err != nil {
		return systemProfile{}, err
	}
	pid, err := dockerdForSocket(proc, socket)
	if err != nil {
		return systemProfile{}, err
	}
	ticks, err := profileTicks(proc)
	if err != nil || ticks == 0 {
		return systemProfile{}, errors.New("Linux CPU clock is unavailable")
	}
	root := filepath.Join(proc, strconv.Itoa(pid))
	usage, start, err := dockerdStat(root)
	if err != nil {
		return systemProfile{}, err
	}
	memory := profileKeyValues(filepath.Join(root, "status"))
	io := profileKeyValues(filepath.Join(root, "io"))
	if _, currentStart, err := dockerdStat(root); err != nil || currentStart != start {
		return systemProfile{}, errors.New("dockerd changed while being sampled")
	}
	micros := usage * 1_000_000 / ticks
	return systemProfile{
		Identity: fmt.Sprintf("%s/%d/%d", boot, pid, start), UptimeMs: uptime, PID: pid,
		Sample: profileSample{
			ObservedAtMs: at.UnixMilli(), CPUUsageMicros: &micros,
			MemoryBytes:   profileValue(memory, "VmRSS"),
			DiskReadBytes: profileValue(io, "read_bytes"), DiskWriteBytes: profileValue(io, "write_bytes"),
		},
	}, nil
}
