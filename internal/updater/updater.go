// Package updater memverifikasi build dan mengelola update self-hosted:
// checksum binary wajib cocok sebelum binary baru dipasang (fail-closed).
package updater

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
)

var ErrChecksumMismatch = errors.New("checksum binary tidak cocok: update dibatalkan")

// VerifyFile memastikan SHA-256 file sama dengan expected (heksadesimal).
func VerifyFile(path, expected string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return err
	}
	got := hex.EncodeToString(h.Sum(nil))
	if !equalFold(got, expected) {
		return ErrChecksumMismatch
	}
	return nil
}

func equalFold(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := 0; i < len(a); i++ {
		ca, cb := a[i], b[i]
		if 'A' <= ca && ca <= 'F' {
			ca += 'a' - 'A'
		}
		if 'A' <= cb && cb <= 'F' {
			cb += 'a' - 'A'
		}
		if ca != cb {
			return false
		}
	}
	return true
}

// Apply memasang binary baru secara atomik: verifikasi dulu, salin ke file
// sementara UNIK di direktori yang sama, lalu rename (atomik di filesystem sama).
func Apply(newBinary, target, expectedSha string) error {
	if err := VerifyFile(newBinary, expectedSha); err != nil {
		return err
	}
	src, err := os.Open(newBinary)
	if err != nil {
		return err
	}
	defer src.Close()
	// Nama sementara harus unik: bila sama dengan sumber, O_TRUNC memotong
	// file yang sedang dibaca (bug yang tertangkap test).
	tmp, err := os.CreateTemp(filepath.Dir(target), ".arugen-update-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := io.Copy(tmp, src); err != nil {
		tmp.Close()
		os.Remove(tmpName)
		return err
	}
	if err := tmp.Chmod(0o755); err != nil {
		tmp.Close()
		os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, target); err != nil {
		os.Remove(tmpName)
		return err
	}
	return nil
}
