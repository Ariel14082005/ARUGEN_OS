package routeros

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func fakeRouter(t *testing.T, handler http.HandlerFunc) *Client {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return New(srv.URL+"/rest", "admin", "rahasia")
}

func TestGetAuthAndJSON(t *testing.T) {
	var gotAuth string
	var gotPath string
	c := fakeRouter(t, func(w http.ResponseWriter, r *http.Request) {
		u, p, _ := r.BasicAuth()
		gotAuth = u + ":" + p
		gotPath = r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode([]map[string]any{{"board-name": "hEX S", "cpu-load": 12}})
	})
	res, err := c.Get(context.Background(), "/system/resource")
	if err != nil {
		t.Fatal(err)
	}
	if gotAuth != "admin:rahasia" || gotPath != "/rest/system/resource" {
		t.Errorf("auth=%q path=%q", gotAuth, gotPath)
	}
	if res[0]["board-name"] != "hEX S" {
		t.Errorf("res = %v", res)
	}
}

func TestDisallowedMenu(t *testing.T) {
	called := false
	c := fakeRouter(t, func(w http.ResponseWriter, r *http.Request) { called = true })
	for _, menu := range []string{"/system/reboot", "/file", "/tool/sniffer", "/system/script/run", "/../file"} {
		if _, err := c.Get(context.Background(), menu); err != ErrNotAllowed {
			t.Errorf("menu %q harus ditolak, dapat %v", menu, err)
		}
	}
	if called {
		t.Error("request tidak boleh dikirim untuk menu yang ditolak")
	}
}

func TestAuthFailure(t *testing.T) {
	c := fakeRouter(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	})
	_, err := c.Get(context.Background(), "/interface")
	if err == nil || !strings.Contains(err.Error(), "autentikasi") {
		t.Errorf("401 harus error jelas, dapat %v", err)
	}
}

func TestInvalidJSONRejected(t *testing.T) {
	c := fakeRouter(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("<html>login page</html>"))
	})
	if _, err := c.Get(context.Background(), "/interface"); err == nil {
		t.Error("respons HTML (bukan JSON) harus ditolak")
	}
}

func TestAllowedCategories(t *testing.T) {
	for _, m := range []string{"/system/resource", "/interface/vlan", "/ip/firewall/filter", "/queue/simple", "/ppp/secret"} {
		if !Allowed(m) {
			t.Errorf("%q seharusnya diizinkan", m)
		}
	}
	for _, m := range []string{"/system/reboot", "/file", "/tool/sniffer", "/user/dan"} {
		_ = m
	}
	if Allowed("/system/script") {
		t.Error("/system/script harus ditolak")
	}
}

func TestPostUsesWriteAllowlist(t *testing.T) {
	// Allowlist baca tidak boleh dipakai untuk POST: /user, /system/backup dsb.
	called := false
	c := fakeRouter(t, func(w http.ResponseWriter, r *http.Request) { called = true })
	for _, menu := range []string{"/user", "/system/backup", "/system/scheduler", "/ip/firewall/filter"} {
		if _, err := c.Post(context.Background(), menu, map[string]any{"name": "x"}); err != ErrNotAllowed {
			t.Errorf("POST %q harus ditolak, dapat %v", menu, err)
		}
	}
	if called {
		t.Error("request tulis tidak boleh dikirim untuk menu di luar write-allowlist")
	}
	if !AllowedWrite("/tool/ping") {
		t.Error("/tool/ping harus boleh ditulis")
	}
}

func TestDotDotMenuRejected(t *testing.T) {
	// Prefix-check lama meloloskan ini; HTTP server menormalisasi '..' sehingga
	// request berakhir di menu lain.
	for _, m := range []string{"/ip/address/../../system/reboot", "/ip/./address/../dns", "/../user"} {
		if Allowed(m) {
			t.Errorf("%q harus ditolak", m)
		}
	}
}

func TestPostWithNilHTTPClient(t *testing.T) {
	// Client dirakit lewat struct literal (HTTP nil) tidak boleh panic.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]any{"status": "done"})
	}))
	defer srv.Close()
	c := &Client{BaseURL: srv.URL + "/rest", Username: "u", Password: "p"}
	if _, err := c.Post(context.Background(), "/tool/ping", map[string]any{"address": "1.1.1.1"}); err != nil {
		t.Fatalf("Post dengan HTTP nil harus memakai default client: %v", err)
	}
}

func TestRedactedURL(t *testing.T) {
	c := New("https://admin:rahasia@10.0.0.1:443/rest", "a", "b")
	if strings.Contains(c.RedactedURL(), "rahasia") {
		t.Errorf("URL masih memuat kredensial: %s", c.RedactedURL())
	}
}
