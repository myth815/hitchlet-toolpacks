//go:build !linux

package main

import (
	"errors"
	"time"
)

var errProfileLocation = errors.New("Docker daemon profiling requires its Linux Runtime")

func dockerdForSocket(string, string) (int, error) {
	return 0, errProfileLocation
}

type systemProfile struct{}

func readHostProfile(string, string, time.Time) (systemProfile, error) {
	return systemProfile{}, errors.New("system profiling requires Linux")
}

func readDockerdProfile(string, string, time.Time) (systemProfile, error) {
	return systemProfile{}, errors.New("dockerd profiling requires Linux")
}
