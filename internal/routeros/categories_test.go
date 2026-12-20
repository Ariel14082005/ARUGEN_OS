package routeros

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
)

// Kategori 7-12: setiap helper harus memakai path allowlist yang benar.
func TestCategoryHelpersPaths(t *testing.T) {
	var paths []string
	c := fakeRouter(t, func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.URL.Path)
		json.NewEncoder(w).Encode([]map[string]any{})
	})
	ctx := context.Background()
	calls := []func(context.Context) ([]map[string]any, error){
		c.PPPSecrets, c.PPPActive, c.HotspotUsers, c.HotspotActive,
		c.WireGuard, c.CloudConfig, c.Wifi, c.Wireless, c.Netwatch,
		c.Schedulers, c.Users, c.IPServices, c.Certificates,
	}
	for _, fn := range calls {
		if _, err := fn(ctx); err != nil {
			t.Fatalf("helper gagal: %v", err)
		}
	}
	want := []string{
		"/rest/ppp/secret", "/rest/ppp/active", "/rest/ip/hotspot/user", "/rest/ip/hotspot/active",
		"/rest/interface/wireguard", "/rest/ip/cloud", "/rest/interface/wifi", "/rest/interface/wireless",
		"/rest/tool/netwatch", "/rest/system/scheduler", "/rest/user", "/rest/ip/service", "/rest/certificate",
	}
	if len(paths) != len(want) {
		t.Fatalf("jumlah request %d != %d", len(paths), len(want))
	}
	for i := range want {
		if paths[i] != want[i] {
			t.Errorf("request %d: %q != %q", i, paths[i], want[i])
		}
	}
}

func TestPingValidation(t *testing.T) {
	called := false
	c := fakeRouter(t, func(w http.ResponseWriter, r *http.Request) {
		called = true
		json.NewEncoder(w).Encode(map[string]any{"received": "4"})
	})
	ctx := context.Background()
	for _, bad := range []string{"", "8.8.8.8; reboot", "a b", "$(reboot)", "host\nreboot"} {
		if _, err := c.Ping(ctx, bad); err != ErrInvalidHost {
			t.Errorf("host %q harus ditolak, dapat %v", bad, err)
		}
	}
	if called {
		t.Error("request tidak boleh dikirim untuk host tidak valid")
	}
	if _, err := c.Ping(ctx, "8.8.8.8"); err != nil {
		t.Errorf("host valid harus diterima: %v", err)
	}
	if !called {
		t.Error("request ping valid harus dikirim")
	}
}
