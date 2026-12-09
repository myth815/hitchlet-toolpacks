package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"syscall"
	"time"
)

var toolName = "hitchlet"

type profileReport struct {
	Session  string         `json:"session"`
	Sequence uint64         `json:"sequence"`
	Sample   *profileSample `json:"sample,omitempty"`
}

type profileInstruction struct {
	IntervalSeconds int  `json:"intervalSeconds"`
	Stop            bool `json:"stop"`
}

func profilePost(ctx context.Context, client *http.Client, input profileReport) (profileInstruction, error) {
	body, err := json.Marshal(input)
	if err != nil {
		return profileInstruction{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://hitchlet/profile", bytes.NewReader(body))
	if err != nil {
		return profileInstruction{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	response, err := client.Do(req)
	if err != nil {
		return profileInstruction{}, err
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusGone:
		return profileInstruction{Stop: true}, nil
	case http.StatusOK:
		var next profileInstruction
		err = json.NewDecoder(io.LimitReader(response.Body, 4096)).Decode(&next)
		if err == nil && !next.Stop && (next.IntervalSeconds < 1 || next.IntervalSeconds > 60) {
			err = errors.New("invalid profile interval")
		}
		return next, err
	default:
		return profileInstruction{}, fmt.Errorf("Runtime profile request failed (%d)", response.StatusCode)
	}
}

func runProfile(out io.Writer, args []string) error {
	if len(args) == 1 && args[0] == "--version" {
		_, err := fmt.Fprintln(out, version)
		return err
	}
	if runtime.GOOS != "linux" {
		return errors.New("profiling requires a Linux workload")
	}
	if len(args) == 1 && args[0] == "--once" {
		sample, err := readProfile("/proc", "/sys/fs/cgroup", time.Now())
		if err != nil {
			return err
		}
		return json.NewEncoder(out).Encode(sample)
	}
	if len(args) != 0 {
		return errors.New("usage: hitchlet profile [--once | --version]")
	}
	session := os.Getenv("HITCHLET_PROFILE_SESSION")
	socket := os.Getenv("HITCHLET_TOOL_SOCKET")
	if session == "" || socket == "" {
		return errors.New("the Runtime has not started a profiling session for this workload")
	}
	transport := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", socket)
	}}
	defer transport.CloseIdleConnections()
	client := &http.Client{Transport: transport, Timeout: 2 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return collectProfile(ctx, client, session)
}

func collectProfile(ctx context.Context, client *http.Client, session string) error {
	var sequence uint64
	var pending *profileSample
	var lastSample, disconnected time.Time
	interval := time.Second
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		now := time.Now()
		if pending == nil && (lastSample.IsZero() || now.Sub(lastSample) >= interval) {
			sample, err := readProfile("/proc", "/sys/fs/cgroup", now)
			if err != nil {
				return err
			}
			pending = &sample
		}
		next, err := profilePost(ctx, client, profileReport{Session: session, Sequence: sequence, Sample: pending})
		switch {
		case ctx.Err() != nil:
			return nil
		case err == nil && next.Stop:
			return nil
		case err == nil:
			disconnected = time.Time{}
			interval = time.Duration(next.IntervalSeconds) * time.Second
			if pending != nil {
				lastSample = time.UnixMilli(pending.ObservedAtMs)
				sequence++
				pending = nil
			}
		case disconnected.IsZero():
			disconnected = now
		case now.Sub(disconnected) >= 15*time.Second:
			return err
		}
		select {
		case <-ctx.Done():
			return nil
		case <-tick.C:
		}
	}
}
