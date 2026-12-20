# Makefile arugen-sys: cross-compile binary statis ringan.
BIN     := arugen-sys
LDFLAGS := -s -w
FLAGS   := -trimpath -ldflags="$(LDFLAGS)"

.PHONY: all amd64 arm64 fmt vet test clean

all: amd64 arm64

amd64:
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build $(FLAGS) -o dist/$(BIN)-linux-amd64 .

arm64:
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build $(FLAGS) -o dist/$(BIN)-linux-arm64 .

fmt:
	gofmt -w .

vet:
	go vet ./...

test:
	go test ./...

clean:
	rm -rf dist
