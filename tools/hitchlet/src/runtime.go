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
	"path/filepath"
	"runtime"
	"time"
)

type toolRequest struct {
	Action string `json:"action"`
	Tool   string `json:"tool"`
}

type receipt struct {
	MountPath string `json:"mountPath"`
	Command   string `json:"command"`
	Error     string `json:"error"`
}

// The socket is scoped to the current allocation by Runtime.
func requestTool(action, tool string) (receipt, error) {
	var result receipt
	if runtime.GOOS != "linux" {
		return result, errors.New("the local Runtime connection is currently available on Linux")
	}
	socket := os.Getenv("HITCHLET_TOOL_SOCKET")
	if socket == "" {
		socket = "/run/hitchlet/control.sock"
	}
	transport := &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			var dialer net.Dialer
			return dialer.DialContext(ctx, "unix", socket)
		},
	}
	defer transport.CloseIdleConnections()
	client := &http.Client{Transport: transport, Timeout: 30 * time.Second}
	body, err := json.Marshal(toolRequest{Action: action, Tool: tool})
	if err != nil {
		return result, err
	}
	response, err := client.Post("http://runtime/tool", "application/json", bytes.NewReader(body))
	if err != nil {
		return result, fmt.Errorf("Runtime request unconfirmed; retry with the same tool: %w", err)
	}
	defer response.Body.Close()
	if err := json.NewDecoder(io.LimitReader(response.Body, 65536)).Decode(&result); err != nil {
		return result, errors.New("invalid Runtime receipt")
	}
	if response.StatusCode != http.StatusOK {
		if result.Error != "" {
			return result, errors.New(result.Error)
		}
		return result, fmt.Errorf("Runtime request failed (HTTP %d)", response.StatusCode)
	}
	if action == "mount" && !filepath.IsAbs(result.MountPath) {
		return result, errors.New("Runtime did not confirm the tool mount path")
	}
	return result, nil
}
