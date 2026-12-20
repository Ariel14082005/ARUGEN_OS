// Package filemanager menyediakan operasi file yang di-jail ke root yang
// diizinkan dengan proteksi symlink (CWE-22 / CWE-61).
package filemanager

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

var ErrOutsideRoot = errors.New("path di luar root yang diizinkan")
var ErrSymlink = errors.New("symlink ditolak")

// Entry ringkas untuk listing direktori.
type Entry struct {
	Name    string `json:"name"`
	IsDir   bool   `json:"isDir"`
	Size    int64  `json:"size"`
	ModTime int64  `json:"modTime"`
}

// Jail memastikan semua operasi hanya di dalam roots.
type Jail struct {
	roots []string // sudah di-EvalSymlinks
}

// NewJail menormalkan root (realpath); root yang tidak ada dilewati.
func NewJail(roots ...string) *Jail {
	j := &Jail{}
	for _, r := range roots {
		if r == "" {
			continue
		}
		abs, err := filepath.Abs(r)
		if err != nil {
			continue
		}
		real, err := filepath.EvalSymlinks(abs)
		if err != nil {
			continue
		}
		j.roots = append(j.roots, real)
	}
	return j
}

func (j *Jail) Roots() []string { return append([]string(nil), j.roots...) }

// Resolve mengubah path menjadi realpath dan memastikan berada di dalam root.
// Untuk file yang belum ada (tujuan upload), pakai ResolveForCreate.
func (j *Jail) Resolve(p string) (string, error) {
	if p == "" {
		return "", ErrOutsideRoot
	}
	abs, err := filepath.Abs(p)
	if err != nil {
		return "", err
	}
	// Lstat dulu: bila komponen terakhir symlink, tolak secara eksplisit.
	fi, lerr := os.Lstat(abs)
	if lerr == nil && fi.Mode()&os.ModeSymlink != 0 {
		return "", ErrSymlink
	}
	real, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", err
	}
	if !j.contains(real) {
		return "", ErrOutsideRoot
	}
	return real, nil
}

// ResolveForCreate menjamin parent direktori aman, lalu menggabungkan basename
// (tanpa komponen path) sehingga traversal ../ tidak mungkin.
func (j *Jail) ResolveForCreate(dir, name string) (string, error) {
	d, err := j.Resolve(dir)
	if err != nil {
		return "", err
	}
	base := filepath.Base(strings.ReplaceAll(name, "\\", "/"))
	if base == "." || base == ".." || base == "/" || base == "" {
		return "", ErrOutsideRoot
	}
	return filepath.Join(d, base), nil
}

func (j *Jail) contains(real string) bool {
	for _, r := range j.roots {
		if real == r || strings.HasPrefix(real, r+string(os.PathSeparator)) {
			return true
		}
	}
	return false
}

// List membaca isi direktori (di-jail), urut nama, maksimal limit entri.
func (j *Jail) List(dir string, limit int) ([]Entry, error) {
	d, err := j.Resolve(dir)
	if err != nil {
		return nil, err
	}
	dirents, err := os.ReadDir(d)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 2000 {
		limit = 2000
	}
	out := make([]Entry, 0, len(dirents))
	for _, e := range dirents {
		if len(out) >= limit {
			break
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, Entry{Name: e.Name(), IsDir: e.IsDir(), Size: info.Size(), ModTime: info.ModTime().Unix()})
	}
	return out, nil
}
