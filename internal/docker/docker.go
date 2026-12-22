// Package docker mengelola container lewat CLI docker (argv array, tanpa shell).
// Dipilih CLI alih-alih SDK agar binary tetap kecil dan tidak menambah
// dependency berat; output JSON docker diparse di sini.
package docker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os/exec"
	"time"
)

const timeout = 10 * time.Second

// Container adalah subset `docker ps --format json`.
type Container struct {
	ID     string `json:"ID"`
	Names  string `json:"Names"`
	Image  string `json:"Image"`
	State  string `json:"State"`
	Status string `json:"Status"`
	Ports  string `json:"Ports"`
}

var ErrNotAvailable = errors.New("docker tidak tersedia")

func run(ctx context.Context, args ...string) ([]byte, error) {
	if _, err := exec.LookPath("docker"); err != nil {
		return nil, ErrNotAvailable
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, "docker", args...)
	var out, errb bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errb
	if err := cmd.Run(); err != nil {
		return nil, errors.New("docker: " + errb.String())
	}
	return out.Bytes(), nil
}

// List mengembalikan semua container (termasuk yang berhenti).
func List(ctx context.Context) ([]Container, error) {
	out, err := run(ctx, "ps", "-a", "--format", "{{json .}}")
	if err != nil {
		return nil, err
	}
	var list []Container
	for _, line := range bytes.Split(out, []byte("\n")) {
		line = bytes.TrimSpace(line)
		if len(line) == 0 {
			continue
		}
		var c Container
		if err := json.Unmarshal(line, &c); err != nil {
			continue
		}
		list = append(list, c)
	}
	return list, nil
}

// validName membatasi nama container/ID ke karakter yang sah.
// Wajib: argv tanpa shell tetap rentan argument injection bila nama
// berawalan '-' (mis. "docker logs --tail 100 -rf" dibaca sebagai flag).
func validName(name string) bool {
	if name == "" || len(name) > 128 {
		return false
	}
	for i := 0; i < len(name); i++ {
		c := name[i]
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9':
		case c == '_' || c == '.' || c == '-':
			if i == 0 {
				return false // tidak boleh berawalan '-', '_', atau '.'
			}
		default:
			return false
		}
	}
	return true
}

// Action hanya start/stop/restart (remove tidak diekspos tanpa konfirmasi UI).
func Action(ctx context.Context, name, action string) error {
	switch action {
	case "start", "stop", "restart":
	default:
		return errors.New("aksi tidak diizinkan: " + action)
	}
	if !validName(name) {
		return errors.New("nama container tidak valid")
	}
	_, err := run(ctx, action, name)
	return err
}

// Logs mengambil N baris terakhir log container.
func Logs(ctx context.Context, name string, lines int) (string, error) {
	if !validName(name) {
		return "", errors.New("nama container tidak valid")
	}
	if lines <= 0 || lines > 500 {
		lines = 100
	}
	out, err := run(ctx, "logs", "--tail", itoa(lines), name)
	return string(out), err
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b [8]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	return string(b[i:])
}
