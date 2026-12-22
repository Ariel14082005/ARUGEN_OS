// Package routeros adalah klien MikroTik RouterOS v7 REST API.
// Autentikasi: HTTP Basic (user/password dari konfigurasi, tidak pernah dicatat).
// Semua panggilan memakai path allowlist per kategori agar tidak bisa dipakai
// untuk mengakses menu arbitrer.
package routeros

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const maxBody = 4 << 20 // 4 MB

type Client struct {
	BaseURL  string // mis. https://192.168.88.1:443/rest
	Username string
	Password string
	HTTP     *http.Client
}

// New membuat klien dengan timeout wajar dan TLS yang tidak mematikan verifikasi.
func New(baseURL, user, pass string) *Client {
	return &Client{
		BaseURL:  strings.TrimRight(baseURL, "/"),
		Username: user,
		Password: pass,
		HTTP: &http.Client{
			Timeout: 15 * time.Second,
			Transport: &http.Transport{
				TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12},
			},
		},
	}
}

var ErrNotAllowed = errors.New("menu RouterOS tidak diizinkan")

// ErrInvalidHost menolak alamat ping yang bukan hostname/IP wajar
// (mencegah injeksi argumen ke perintah ping di RouterOS).
var ErrInvalidHost = errors.New("alamat host tidak valid")

// validHost hanya menerima huruf, angka, titik, strip, dan titik dua (IPv6).
func validHost(h string) bool {
	if h == "" || len(h) > 253 {
		return false
	}
	for _, r := range h {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
		case r == '.' || r == '-' || r == ':' || r == '_':
		default:
			return false
		}
	}
	return true
}

// allowedPaths membatasi menu yang boleh dibaca per kategori (1-12).
var allowedPaths = []string{
	"/system/resource", "/system/health", "/system/routerboard", "/system/identity",
	"/interface", "/interface/vlan", "/interface/wireguard", "/interface/wifi", "/interface/wireless",
	"/ip/address", "/ip/arp", "/ip/dhcp-server/lease", "/ip/dns", "/ip/route", "/ip/cloud",
	"/ip/firewall/filter", "/ip/firewall/nat", "/ip/firewall/mangle", "/ip/firewall/raw",
	"/ip/firewall/address-list", "/ip/service", "/ip/hotspot/user", "/ip/hotspot/active",
	"/ppp/secret", "/ppp/active", "/queue/simple", "/queue/tree", "/queue/type",
	"/routing/bgp", "/routing/ospf", "/routing/rip", "/system/scheduler", "/system/backup",
	"/user", "/certificate", "/tool/netwatch", "/tool/ping",
}

// allowedWrites adalah allowlist TERPISAH untuk aksi POST. Allowlist baca tidak
// boleh dipakai untuk tulis: menu seperti /user, /system/backup, /system/scheduler
// bisa diubah/dijalankan lewat POST (mis. membuat user baru) hanya karena boleh
// dibaca.
var allowedWrites = []string{"/tool/ping"}

// Allowed melaporkan apakah path menu termasuk allowlist baca.
func Allowed(menu string) bool {
	return matchAllowed(menu, allowedPaths)
}

// AllowedWrite melaporkan apakah path menu boleh menerima aksi tulis.
func AllowedWrite(menu string) bool {
	return matchAllowed(menu, allowedWrites)
}

func matchAllowed(menu string, list []string) bool {
	m := "/" + strings.Trim(strings.TrimSpace(menu), "/")
	// Segmen '..'/'.' dinormalisasi oleh HTTP server saat request dikirim, jadi
	// "/ip/address/../../system/reboot" akan lolos prefix-check tapi berakhir di
	// menu lain. Tolak sebelum matching.
	for _, seg := range strings.Split(m, "/") {
		if seg == ".." || seg == "." {
			return false
		}
	}
	for _, a := range list {
		if m == a || strings.HasPrefix(m, a+"/") {
			return true
		}
	}
	return false
}

// Get membaca menu (mis. "/system/resource"). id opsional (".id" record).
func (c *Client) Get(ctx context.Context, menu string, props ...string) ([]map[string]any, error) {
	if !Allowed(menu) {
		return nil, ErrNotAllowed
	}
	if c.HTTP == nil {
		c.HTTP = http.DefaultClient
	}
	u := c.BaseURL + menu
	if len(props) > 0 {
		q := url.Values{}
		for _, p := range props {
			q.Add("proplist", p)
		}
		u += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.SetBasicAuth(c.Username, c.Password)
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == http.StatusUnauthorized {
		return nil, errors.New("RouterOS: autentikasi gagal (401)")
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("RouterOS: status %d", resp.StatusCode)
	}
	var out []map[string]any
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("RouterOS: respons bukan JSON: %w", err)
	}
	return out, nil
}

// Post menjalankan aksi pada menu (mis. "/tool/ping" dengan {"address": ...}).
func (c *Client) Post(ctx context.Context, menu string, payload map[string]any) (map[string]any, error) {
	if !AllowedWrite(menu) {
		return nil, ErrNotAllowed
	}
	if c.HTTP == nil {
		c.HTTP = http.DefaultClient
	}
	b, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+menu, strings.NewReader(string(b)))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(c.Username, c.Password)
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("RouterOS: status %d", resp.StatusCode)
	}
	var out map[string]any
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, err
	}
	return out, nil
}

// RedactedURL mengembalikan base URL tanpa kredensial (aman untuk log).
func (c *Client) RedactedURL() string {
	u, err := url.Parse(c.BaseURL)
	if err != nil {
		return "(invalid)"
	}
	return u.Scheme + "://" + u.Host + u.Path
}
