package main

// Regression test untuk permukaan keamanan arugen-sys:
//   - dispatch hanya melayani method di allowlist
//   - unit systemd dibatasi allowlist ketat
//   - power action gagal-tertutup tanpa ARUGEN_ALLOW_POWER=1
//   - validasi parameter (path absolut, nama aman) menolak input berbahaya

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func call(t *testing.T, method, params string) response {
	t.Helper()
	return dispatch(request{JSONRPC: "2.0", ID: json.RawMessage(`1`), Method: method, Params: json.RawMessage(params)})
}

func TestDispatchRejectsUnknownMethod(t *testing.T) {
	r := call(t, "shell.exec", `{"cmd":"id"}`)
	if r.Error == nil || r.Error.Code != -32601 {
		t.Fatalf("method tak dikenal harus ditolak -32601, dapat %+v", r)
	}
}

func TestDispatchAllowlist(t *testing.T) {
	for _, m := range []string{"storage.info", "udev.list", "service.status", "network.status"} {
		if _, ok := handlers[m]; !ok {
			t.Errorf("method wajib ada di allowlist: %s", m)
		}
	}
	for _, m := range []string{"shell.exec", "file.read", "exec", "service.stop"} {
		if _, ok := handlers[m]; ok {
			t.Errorf("method berbahaya tidak boleh terdaftar: %s", m)
		}
	}
}

func TestServiceRestartRejectsUnitOutsideAllowlist(t *testing.T) {
	for _, unit := range []string{"sshd.service", "cron.service", "../../etc/passwd", "arugen-os.service;rm -rf /"} {
		r := call(t, "service.restart", `{"name":`+string(mustJSON(unit))+`}`)
		if r.Error == nil || !strings.Contains(r.Error.Message, "tidak diizinkan") {
			t.Errorf("unit %q harus ditolak, dapat %+v", unit, r)
		}
	}
}

func TestServiceStatusAllowedUnit(t *testing.T) {
	if !allowedUnits["arugen-os.service"] || !allowedUnits["arugen-sys.service"] {
		t.Fatal("unit ARUGEN harus ada di allowlist")
	}
	if allowedUnits["sshd.service"] {
		t.Fatal("sshd tidak boleh ada di allowlist")
	}
}

func TestPowerBlockedByDefault(t *testing.T) {
	t.Setenv("ARUGEN_ALLOW_POWER", "")
	for _, m := range []string{"power.reboot", "power.shutdown"} {
		r := call(t, m, ``)
		if r.Error == nil || !strings.Contains(r.Error.Message, "diblokir") {
			t.Errorf("%s harus diblokir tanpa ARUGEN_ALLOW_POWER=1, dapat %+v", m, r)
		}
	}
}

func TestStorageInfoRejectsRelativePath(t *testing.T) {
	r := call(t, "storage.info", `{"path":"../../etc"}`)
	if r.Error == nil || !strings.Contains(r.Error.Message, "absolut") {
		t.Fatalf("path relatif harus ditolak, dapat %+v", r)
	}
}

func TestStorageInfoAbsolutePath(t *testing.T) {
	r := call(t, "storage.info", `{"path":"/"}`)
	if r.Error != nil {
		t.Fatalf("path absolut / harus diterima: %+v", r.Error)
	}
	m, ok := r.Result.(map[string]any)
	if !ok || m["totalBytes"] == nil {
		t.Fatalf("result harus berisi totalBytes, dapat %+v", r.Result)
	}
}

func TestSafeNameRegexp(t *testing.T) {
	for _, s := range []string{"sda", "nvme0n1", "mmcblk0p1"} {
		if !safeName.MatchString(s) {
			t.Errorf("nama wajar harus lolos: %q", s)
		}
	}
	for _, s := range []string{"", "../etc", "sda/../../x", "a b", strings.Repeat("x", 65)} {
		if safeName.MatchString(s) {
			t.Errorf("nama berbahaya harus ditolak: %q", s)
		}
	}
}

func TestParseError(t *testing.T) {
	r := dispatch(request{JSONRPC: "2.0", Method: "storage.info", Params: json.RawMessage(`{bad`)})
	if r.Error == nil {
		t.Fatal("params JSON invalid harus menghasilkan error, bukan panic")
	}
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

// Perintah yang hang harus diputus timeout (dulu runArgv tanpa timeout sama
// sekali, sehingga handler daemon bisa menggantung selamanya).
func TestRunArgvTimeout(t *testing.T) {
	start := time.Now()
	_, err := runArgvTimeout(300*time.Millisecond, "sleep", "30")
	if err == nil || !strings.Contains(err.Error(), "timeout") {
		t.Fatalf("sleep 30 harus timeout, dapat err=%v", err)
	}
	if d := time.Since(start); d > 5*time.Second {
		t.Fatalf("timeout tidak dipatuhi: butuh %s", d)
	}
}

func TestRunArgvFastCommand(t *testing.T) {
	out, err := runArgv("true")
	if err != nil {
		t.Fatalf("perintah cepat harus sukses: %v", err)
	}
	if out != "" {
		t.Fatalf("output true harus kosong, dapat %q", out)
	}
}
