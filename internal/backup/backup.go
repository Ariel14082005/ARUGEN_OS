// Package backup membuat arsip tar.gz dengan checksum SHA-256.
// Ekstraksi memvalidasi setiap entri (no absolute path, no "..", no symlink
// keluar tujuan) sebelum menulis apa pun ke disk.
package backup

import (
	"archive/tar"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

var ErrUnsafeEntry = errors.New("entri arsip tidak aman")

// Create mengarsipkan srcDir ke dstFile dan mengembalikan SHA-256 heksadesimal.
func Create(srcDir, dstFile string) (string, error) {
	src, err := filepath.Abs(srcDir)
	if err != nil {
		return "", err
	}
	if _, err := os.Stat(src); err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(dstFile), 0o700); err != nil {
		return "", err
	}
	f, err := os.OpenFile(dstFile, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return "", err
	}
	defer f.Close()

	hash := sha256.New()
	mw := io.MultiWriter(f, hash)
	gz := gzip.NewWriter(mw)
	tw := tar.NewWriter(gz)

	walkErr := filepath.Walk(src, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		if rel == "." {
			return nil
		}
		hdr, err := tar.FileInfoHeader(info, "")
		if err != nil {
			return err
		}
		hdr.Name = filepath.ToSlash(rel)
		if info.IsDir() {
			hdr.Name += "/"
		}
		if err := tw.WriteHeader(hdr); err != nil {
			return err
		}
		if info.Mode().IsRegular() {
			// Tutup segera, bukan defer: walk bisa melewati ribuan file dan
			// defer menahan semua fd sampai fungsi selesai (EMFILE).
			rf, err := os.Open(p)
			if err != nil {
				return err
			}
			_, cErr := io.Copy(tw, rf)
			rf.Close()
			if cErr != nil {
				return cErr
			}
		}
		return nil
	})

	if walkErr != nil {
		tw.Close()
		gz.Close()
		os.Remove(dstFile)
		return "", walkErr
	}
	if err := tw.Close(); err != nil {
		return "", err
	}
	if err := gz.Close(); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

// SHA256File menghitung checksum file arsip (untuk verifikasi sebelum restore).
func SHA256File(p string) (string, error) {
	f, err := os.Open(p)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// safeJoin menolak path absolut dan traversal "..".
func safeJoin(dst, name string) (string, error) {
	clean := filepath.Clean(filepath.FromSlash(name))
	if filepath.IsAbs(clean) || clean == ".." || strings.HasPrefix(clean, ".."+string(os.PathSeparator)) {
		return "", ErrUnsafeEntry
	}
	full := filepath.Join(dst, clean)
	if full != dst && !strings.HasPrefix(full, dst+string(os.PathSeparator)) {
		return "", ErrUnsafeEntry
	}
	return full, nil
}

// ensureNoSymlinkParent memastikan tidak ada komponen path (di bawah dst)
// yang berupa symlink. Tanpa ini, entri tar berurutan bisa dulu membuat
// symlink ke luar lalu menulis file lewat symlink tersebut (tar-slip).
func ensureNoSymlinkParent(dst, target string) error {
	rel, err := filepath.Rel(dst, filepath.Dir(target))
	if err != nil || rel == "." {
		return nil
	}
	cur := dst
	for _, part := range strings.Split(rel, string(os.PathSeparator)) {
		cur = filepath.Join(cur, part)
		fi, err := os.Lstat(cur)
		if err != nil {
			if os.IsNotExist(err) {
				return nil
			}
			return err
		}
		if fi.Mode()&os.ModeSymlink != 0 {
			return ErrUnsafeEntry
		}
	}
	return nil
}

// Extract memulihkan arsip ke dstDir. expectedSha (opsional) diverifikasi dulu.
// Entri berbahaya membatalkan seluruh proses SEBELUM penulisan entri itu.
func Extract(archive, dstDir, expectedSha string) error {
	if expectedSha != "" {
		got, err := SHA256File(archive)
		if err != nil {
			return err
		}
		if !strings.EqualFold(got, expectedSha) {
			return errors.New("checksum arsip tidak cocok")
		}
	}
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	dst, err := filepath.Abs(dstDir)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dst, 0o755); err != nil {
		return err
	}

	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		target, err := safeJoin(dst, hdr.Name)
		if err != nil {
			return err
		}
		if err := ensureNoSymlinkParent(dst, target); err != nil {
			return err
		}
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				return err
			}
			out, err := os.OpenFile(target, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, os.FileMode(hdr.Mode)&0o777)
			if err != nil {
				return err
			}
			if _, err := io.Copy(out, tr); err != nil {
				out.Close()
				return err
			}
			out.Close()
		case tar.TypeSymlink:
			// Symlink hanya boleh menunjuk di dalam tujuan, dan yang DIVALIDASI
			// harus sama persis dengan yang DIBUAT. Versi lama menghitung
			// safeJoin(dir(hdr.Name), hdr.Linkname) lalu mengabaikannya
			// (`_ = linkTarget`) dan membuat os.Symlink(hdr.Linkname, ...):
			// link absolut "/etc" lolos karena filepath.Join memperlakukannya
			// relatif, padahal yang terpasang adalah symlink absolut.
			link := hdr.Linkname
			if link == "" || filepath.IsAbs(link) {
				return ErrUnsafeEntry
			}
			resolved := filepath.Clean(filepath.Join(filepath.Dir(target), link))
			if resolved != dst && !strings.HasPrefix(resolved, dst+string(os.PathSeparator)) {
				return ErrUnsafeEntry
			}
			os.Remove(target)
			if err := os.Symlink(link, target); err != nil {
				return err
			}
		default:
			// Perangkat/fifo/dll. dilewati demi keamanan.
		}
	}
}
