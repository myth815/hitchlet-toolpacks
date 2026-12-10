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
	"path/filepath"
	"runtime"
	"syscall"
	"time"
)

var toolName = "hitchlet"

type profileReport struct {
	Session     string         `json:"session"`
	Sequence    uint64         `json:"sequence"`
	Sample      *profileSample `json:"sample,omitempty"`
	SampleAgeMs *int64         `json:"sampleAgeMs,omitempty"`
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

func profileLocationExit(err error) error {
	if errors.Is(err, errProfileLocation) {
		return commandExit(78)
	}
	return err
}

func runSystemProfile(out io.Writer, args []string) error {
	if len(args) == 1 && args[0] == "--version" {
		_, err := fmt.Fprintln(out, version)
		return err
	}
	if runtime.GOOS != "linux" {
		return errors.New("profiling requires a Linux workload")
	}
	if len(args) != 2 || !filepath.IsAbs(args[1]) {
		return errors.New("usage: hitchlet-system-profile [--host-once SOCKET | --dockerd-once SOCKET | --version]")
	}
	if args[0] == "--host-once" {
		if _, err := dockerdForSocket("/proc", args[1]); err != nil {
			return profileLocationExit(err)
		}
		sample, err := readHostProfile("/proc", "/sys", time.Now())
		if err != nil {
			return err
		}
		return json.NewEncoder(out).Encode(sample)
	}
	if args[0] == "--dockerd-once" {
		sample, err := readDockerdProfile("/proc", args[1], time.Now())
		if err != nil {
			return profileLocationExit(err)
		}
		return json.NewEncoder(out).Encode(sample)
	}
	return errors.New("unknown system Profile command")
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
	return collectProfile(ctx, client, session, os.Getenv("HITCHLET_PROFILE_SAMPLE_AGE") == "1")
}

func collectProfile(ctx context.Context, client *http.Client, session string, reportSampleAge bool) error {
	var sequence uint64
	var pending *profileSample
	var sampledAt, disconnected time.Time
	nextSampleAt := time.Now()
	nextHeartbeatAt := nextSampleAt
	interval := time.Second
	wake := time.NewTimer(time.Hour)
	defer wake.Stop()
	for {
		now := time.Now()
		if pending == nil && !now.Before(nextSampleAt) {
			sample, err := readProfile("/proc", "/sys/fs/cgroup", now)
			if err != nil {
				return err
			}
			pending = &sample
			sampledAt = now
		}
		isSample := pending != nil
		next, err := profilePost(ctx, client, pendingProfileReport(session, sequence, pending, sampledAt, time.Now(), reportSampleAge))
		finishedAt := time.Now()
		switch {
		case ctx.Err() != nil:
			return nil
		case err == nil && next.Stop:
			return nil
		case err == nil:
			disconnected = time.Time{}
			nextInterval := time.Duration(next.IntervalSeconds) * time.Second
			if isSample {
				if nextInterval != interval {
					nextSampleAt = sampledAt
				}
				nextSampleAt = advanceProfileDeadline(nextSampleAt, finishedAt, nextInterval)
				sequence++
				pending = nil
			} else if nextInterval != interval {
				nextSampleAt = finishedAt.Add(nextInterval)
			}
			interval = nextInterval
		case disconnected.IsZero():
			disconnected = now
		case now.Sub(disconnected) >= 15*time.Second:
			return err
		}
		nextHeartbeatAt = advanceProfileDeadline(nextHeartbeatAt, finishedAt, time.Second)
		due := nextHeartbeatAt
		if pending == nil && nextSampleAt.Before(due) {
			due = nextSampleAt
		}
		wake.Reset(time.Until(due))
		select {
		case <-ctx.Done():
			return nil
		case <-wake.C:
		}
	}
}

// advanceProfileDeadline keeps the schedule anchored and skips elapsed slots without a catch-up burst.
func advanceProfileDeadline(scheduled, now time.Time, interval time.Duration) time.Time {
	if scheduled.After(now) {
		return scheduled
	}
	return now.Add(interval - now.Sub(scheduled)%interval)
}

// pendingProfileReport carries the time since capture on every retry when the Runtime supports it.
func pendingProfileReport(session string, sequence uint64, pending *profileSample, sampledAt, now time.Time, reportSampleAge bool) profileReport {
	report := profileReport{Session: session, Sequence: sequence, Sample: pending}
	if pending != nil && reportSampleAge {
		age := now.Sub(sampledAt).Milliseconds()
		report.SampleAgeMs = &age
	}
	return report
}
