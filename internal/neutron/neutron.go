// Package neutron mengevaluasi rule/heuristik dinamis berbasis JavaScript
// di dalam proses Go. Fase ini memakai subset JS yang aman dan deterministik
// tanpa runtime Node: ekspresi conditional sederhana, bukan eval penuh.
package neutron

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// Rule adalah heuristik NEUTRON: input berupa data metrik, output berupa
// keputusan (severity + pesan). Dievaluasi tanpa eval: ekspresi dibatasi
// perbandingan angka, AND/OR, dan fungsi bawaan kecil.
type Rule struct {
	ID   string
	Expr string // mis. "cpu > 80 && mem > 90"
	Msg  string
}

// Env adalah nilai numerik konteks evaluasi (mis. {"cpu": 91.2, "mem": 55}).
type Env map[string]float64

// Eval mengevaluasi ekspresi boolean sederhana:
//   - perbandingan: <, <=, >, >=, ==, !=
//   - logika: && (and), || (or), ! (not), tanda kurung
//   - identifier dari Env, angka literal
//
// BUKAN evaluator JS umum: tidak ada akses properti, tidak ada pemanggilan
// fungsi, tidak ada string/objek. Ini sengaja agar aman dari RCE.
func Eval(expr string, env Env) (bool, error) {
	p := &parser{src: expr, env: env}
	v, err := p.parseOr()
	if err != nil {
		return false, err
	}
	p.skipSpace()
	if p.pos < len(p.src) {
		return false, fmt.Errorf("token tak terduga di posisi %d", p.pos)
	}
	return v, nil
}

// Run mengevaluasi semua rule dan mengembalikan yang bernilai true.
func Run(rules []Rule, env Env) ([]Rule, error) {
	var hit []Rule
	for _, r := range rules {
		ok, err := Eval(r.Expr, env)
		if err != nil {
			return nil, fmt.Errorf("rule %s: %w", r.ID, err)
		}
		if ok {
			hit = append(hit, r)
		}
	}
	return hit, nil
}

type parser struct {
	src string
	pos int
	env Env
}

func (p *parser) skipSpace() {
	for p.pos < len(p.src) && (p.src[p.pos] == ' ' || p.src[p.pos] == '\t') {
		p.pos++
	}
}

func (p *parser) accept(tok string) bool {
	p.skipSpace()
	if strings.HasPrefix(p.src[p.pos:], tok) {
		p.pos += len(tok)
		return true
	}
	return false
}

func (p *parser) parseOr() (bool, error) {
	v, err := p.parseAnd()
	if err != nil {
		return false, err
	}
	for p.accept("||") {
		rhs, err := p.parseAnd()
		if err != nil {
			return false, err
		}
		v = v || rhs
	}
	return v, nil
}

func (p *parser) parseAnd() (bool, error) {
	v, err := p.parseCmp()
	if err != nil {
		return false, err
	}
	for p.accept("&&") {
		rhs, err := p.parseCmp()
		if err != nil {
			return false, err
		}
		v = v && rhs
	}
	return v, nil
}

func (p *parser) parseCmp() (bool, error) {
	if p.accept("!") {
		v, err := p.parseCmp()
		return !v, err
	}
	if p.accept("(") {
		v, err := p.parseOr()
		if err != nil {
			return false, err
		}
		if !p.accept(")") {
			return false, errors.New("kurung tutup hilang")
		}
		return v, nil
	}
	// Bentuk yang didukung di sini: <expr> <op> <expr>
	left, err := p.parseNum()
	if err != nil {
		return false, err
	}
	for _, op := range []string{"<=", ">=", "==", "!=", "<", ">"} {
		if p.accept(op) {
			right, err := p.parseNum()
			if err != nil {
				return false, err
			}
			switch op {
			case "<=":
				return left <= right, nil
			case ">=":
				return left >= right, nil
			case "==":
				return left == right, nil
			case "!=":
				return left != right, nil
			case "<":
				return left < right, nil
			case ">":
				return left > right, nil
			}
		}
	}
	// Tanpa operator: nilai numerik dianggap true bila != 0.
	return left != 0, nil
}

func (p *parser) parseNum() (float64, error) {
	p.skipSpace()
	start := p.pos
	for p.pos < len(p.src) {
		c := p.src[p.pos]
		if c >= '0' && c <= '9' || c == '.' {
			p.pos++
			continue
		}
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '_' {
			p.pos++
			continue
		}
		break
	}
	tok := strings.TrimSpace(p.src[start:p.pos])
	if tok == "" {
		return 0, fmt.Errorf("angka/identifier diharapkan pada posisi %d", start)
	}
	if v, err := strconv.ParseFloat(tok, 64); err == nil {
		return v, nil
	}
	if v, ok := p.env[tok]; ok {
		return v, nil
	}
	return 0, fmt.Errorf("nilai tidak dikenal: %q (hanya angka & variabel env)", tok)
}
