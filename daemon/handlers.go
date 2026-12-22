package main

// Handler method arugen-sys. Semua eksekusi memakai argv array (tanpa shell),
// argumen divalidasi, dan nama unit systemd dibatasi allowlist.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type handler func(json.RawMessage) (any, error)

var handlers = map[string]handler{
	"storage.info":     storageInfo,
	"udev.list":        udevList,
	"service.status":   serviceStatus,
	"service.restart":  serviceRestart,
	"network.status":   networkStatus,
	"tailscale.status": tailscaleStatus,
	"power.reboot":     powerAction("reboot"),
	"power.shutdown":   powerAction("poweroff"),
}

// Unit yang boleh dikendalikan lewat daemon (allowlist ketat).
var allowedUnits = map[string]bool{
	"arugen-os.service":  true,
	"arugen-sys.service": true,
}

var safeName = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

func userGroup(name string) (int, error) {
	g, err := user.LookupGroup(name)
	if err != nil {
		return -1, err
	}
	n, err := strconv.Atoi(g.Gid)
	if err != nil {
		return -1, err
	}
	return n, nil
}

// runArgvTimeout menjalankan perintah tanpa shell, dibatasi timeout agar
// perintah yang hang tidak menggantung handler daemon selamanya.
func runArgvTimeout(timeout time.Duration, name string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	// Jangan biarkan anak proses yatim terus memegang pipe output.
	cmd.WaitDelay = time.Second
	out, err := cmd.CombinedOutput()
	if ctx.Err() == context.DeadlineExceeded {
		return strings.TrimSpace(string(out)), fmt.Errorf("%s: timeout setelah %s", name, timeout)
	}
	return strings.TrimSpace(string(out)), err
}

// runArgv memakai timeout default untuk perintah daemon.
func runArgv(name string, args ...string) (string, error) {
	return runArgvTimeout(defaultCmdTimeout, name, args...)
}

// defaultCmdTimeout batas waktu perintah daemon (systemctl/ip/tailscale).
const defaultCmdTimeout = 10 * time.Second

func decodeParams(raw json.RawMessage, v any) error {
	if len(raw) == 0 {
		return nil
	}
	return json.Unmarshal(raw, v)
}

func storageInfo(raw json.RawMessage) (any, error) {
	var p struct {
		Path string `json:"path"`
	}
	if err := decodeParams(raw, &p); err != nil {
		return nil, err
	}
	path := p.Path
	if path == "" {
		path = "/"
	}
	// Hanya path absolut; tidak ada interpretasi shell.
	if !filepath.IsAbs(path) {
		return nil, errors.New("path harus absolut")
	}
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return nil, err
	}
	return map[string]any{
		"path":       path,
		"totalBytes": st.Blocks * uint64(st.Bsize),
		"freeBytes":  st.Bavail * uint64(st.Bsize),
	}, nil
}

func udevList(json.RawMessage) (any, error) {
	entries, err := os.ReadDir("/sys/block")
	if err != nil {
		return nil, err
	}
	var names []string
	for _, e := range entries {
		if safeName.MatchString(e.Name()) {
			names = append(names, e.Name())
		}
	}
	return map[string]any{"devices": names}, nil
}

func serviceStatus(raw json.RawMessage) (any, error) {
	var p struct {
		Name string `json:"name"`
	}
	if err := decodeParams(raw, &p); err != nil {
		return nil, err
	}
	if !allowedUnits[p.Name] {
		return nil, errors.New("unit tidak diizinkan")
	}
	out, _ := runArgv("systemctl", "is-active", p.Name)
	return map[string]any{"name": p.Name, "active": out}, nil
}

func serviceRestart(raw json.RawMessage) (any, error) {
	var p struct {
		Name string `json:"name"`
	}
	if err := decodeParams(raw, &p); err != nil {
		return nil, err
	}
	if !allowedUnits[p.Name] {
		return nil, errors.New("unit tidak diizinkan")
	}
	_, err := runArgv("systemctl", "restart", p.Name)
	return map[string]any{"ok": err == nil, "name": p.Name}, err
}

func networkStatus(json.RawMessage) (any, error) {
	iface, _ := runArgv("ip", "-o", "addr", "show")
	route, _ := runArgv("ip", "route", "show", "default")
	return map[string]any{"interfaces": iface, "defaultRoute": route}, nil
}

func tailscaleStatus(json.RawMessage) (any, error) {
	out, err := runArgv("tailscale", "status", "--json")
	if err != nil {
		return map[string]any{"available": false}, nil
	}
	return map[string]any{"available": true, "raw": out}, nil
}

func powerAction(action string) handler {
	return func(json.RawMessage) (any, error) {
		if os.Getenv("ARUGEN_ALLOW_POWER") != "1" {
			return nil, fmt.Errorf("%s diblokir: set ARUGEN_ALLOW_POWER=1 di daemon.conf", action)
		}
		_, err := runArgv("systemctl", action)
		return map[string]any{"ok": err == nil}, err
	}
}
