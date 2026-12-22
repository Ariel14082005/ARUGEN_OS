// Package web menyediakan frontend statis (public/) sebagai embed string
// yang ditanam ke binary Go saat build.
package web

import "embed"

// Files berisi seluruh aset frontend. Mirror dari /public di root repo:
// disalin agar go:embed (yang tidak bisa keluar package dir) tetap jalan.
//
//go:embed all:public
var Files embed.FS
