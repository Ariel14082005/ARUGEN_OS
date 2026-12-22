package main

// Server JSON-RPC di atas Unix socket dengan validasi SO_PEERCRED.
// Hanya peer dari user root atau grup "arugen" yang dilayani.

import (
	"bufio"
	"encoding/json"
	"errors"
	"log"
	"net"
	"os"
	"os/user"
	"strconv"
	"syscall"
	"time"
)

const (
	maxPayload = 64 * 1024
	timeout    = 5 * time.Second
)

type request struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type response struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type server struct {
	ln   net.Listener
	path string
}

func newServer(path string) (*server, error) {
	// Socket lama (mis. setelah crash) dihapus hanya jika memang socket.
	if fi, err := os.Lstat(path); err == nil && fi.Mode()&os.ModeSocket != 0 {
		_ = os.Remove(path)
	}
	ln, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	// 0660 root:arugen
	if err := os.Chmod(path, 0o660); err != nil {
		ln.Close()
		return nil, err
	}
	if gid := lookupGroupID("arugen"); gid >= 0 {
		_ = os.Chown(path, 0, gid)
	}
	return &server{ln: ln, path: path}, nil
}

func (s *server) close() {
	if s.ln != nil {
		_ = s.ln.Close()
	}
	_ = os.Remove(s.path)
}

func (s *server) serve() error {
	for {
		conn, err := s.ln.Accept()
		if err != nil {
			if errors.Is(err, net.ErrClosed) {
				return nil
			}
			return err
		}
		go s.handleConn(conn)
	}
}

// allowedPeer mengizinkan UID 0 atau peer yang merupakan anggota grup "arugen"
// (grup utama MAUPUN tambahan), sesuai docs/DAEMON_PROTOCOL.md.
func allowedPeer(c *net.UnixConn) bool {
	raw, err := c.SyscallConn()
	if err != nil {
		return false
	}
	var allowed bool
	_ = raw.Control(func(fd uintptr) {
		cred, err := syscall.GetsockoptUcred(int(fd), syscall.SOL_SOCKET, syscall.SO_PEERCRED)
		if err != nil {
			return
		}
		if cred.Uid == 0 {
			allowed = true
			return
		}
		gid := lookupGroupID("arugen")
		if gid < 0 {
			return
		}
		// GID utama langsung.
		if int(cred.Gid) == gid {
			allowed = true
			return
		}
		// Grup tambahan: SO_PEERCRED hanya memberi GID utama, jadi ambil
		// keanggotaan dari user database berdasarkan UID peer.
		u, err := user.LookupId(strconv.FormatUint(uint64(cred.Uid), 10))
		if err != nil {
			return
		}
		gids, err := u.GroupIds()
		if err != nil {
			return
		}
		want := strconv.Itoa(gid)
		for _, g := range gids {
			if g == want {
				allowed = true
				return
			}
		}
	})
	return allowed
}

func (s *server) handleConn(conn net.Conn) {
	defer conn.Close()
	uc, ok := conn.(*net.UnixConn)
	if !ok || !allowedPeer(uc) {
		return // peer tidak berwenang: tutup tanpa balasan
	}
	_ = conn.SetReadDeadline(time.Now().Add(timeout * 4))
	sc := bufio.NewScanner(conn)
	sc.Buffer(make([]byte, 0, 4096), maxPayload)
	w := bufio.NewWriter(conn)
	for sc.Scan() {
		line := sc.Bytes()
		if len(line) == 0 {
			continue
		}
		var req request
		if err := json.Unmarshal(line, &req); err != nil {
			_ = writeResp(w, response{JSONRPC: "2.0", Error: &rpcError{Code: -32700, Message: "parse error"}})
			continue
		}
		_ = writeResp(w, dispatch(req))
	}
}

func writeResp(w *bufio.Writer, r response) error {
	b, err := json.Marshal(r)
	if err != nil {
		return err
	}
	b = append(b, '\n')
	if _, err := w.Write(b); err != nil {
		return err
	}
	return w.Flush()
}

// dispatch menjalankan method yang diizinkan; selain itu -32601.
func dispatch(req request) response {
	resp := response{JSONRPC: "2.0", ID: req.ID}
	h, ok := handlers[req.Method]
	if !ok {
		resp.Error = &rpcError{Code: -32601, Message: "method tidak diizinkan: " + req.Method}
		return resp
	}
	result, err := h(req.Params)
	if err != nil {
		resp.Error = &rpcError{Code: -32000, Message: err.Error()}
		return resp
	}
	resp.Result = result
	return resp
}

func lookupGroupID(name string) int {
	g, err := userGroup(name)
	if err != nil {
		log.Printf("arugen-sys: grup %q tidak ditemukan: %v", name, err)
		return -1
	}
	return g
}
