// bb: SSH zu ssh.benjaminberger.at über HTTPS (Port 443, WebSocket /tunnel) für Netze, die Port 22 sperren.
//
//	bb              verbinden (Schlüssel aus ~/.ssh, sonst wird nach einem Einmal-Code gefragt)
//	bb CODE         mit Einmal-Code verbinden (aus der Website, ohne Schlüssel)
//	bb proxy        stdin/stdout-Brücke für OpenSSH: ProxyCommand bb proxy
package main

import (
	"bufio"
	"crypto/rand"
	"crypto/tls"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/term"
)

var (
	host    = envOr("BB_HOST", "ssh.benjaminberger.at")
	user    = envOr("BB_USER", "benj")
	hostKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGXZVhIDrMlJTgQ+RLu4xMTEVMFXy6IeEUVRaPG1QFVQ"
)

func envOr(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func main() {
	args := os.Args[1:]
	var err error
	switch {
	case len(args) > 0 && args[0] == "proxy":
		err = proxy()
	case len(args) > 0 && (args[0] == "-h" || args[0] == "--help"):
		fmt.Println("bb            verbinden (Schlüssel aus ~/.ssh oder Einmal-Code)\nbb CODE       mit Einmal-Code verbinden\nbb proxy      ProxyCommand für ssh/scp: ssh bb")
		return
	default:
		code := ""
		if len(args) > 0 {
			code = args[0]
		}
		var status int
		status, err = shell(code)
		if err == nil {
			os.Exit(status)
		}
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "bb:", err)
		os.Exit(1)
	}
}

// ---------- WebSocket (nur Client, binär) ----------

type wsConn struct {
	c   *tls.Conn
	br  *bufio.Reader
	mu  sync.Mutex
	rem []byte
}

func dialWS() (*wsConn, error) {
	c, err := tls.DialWithDialer(&net.Dialer{Timeout: 15 * time.Second}, "tcp", host+":443", &tls.Config{ServerName: host})
	if err != nil {
		return nil, fmt.Errorf("keine Verbindung zu %s:443: %w", host, err)
	}
	k := make([]byte, 16)
	rand.Read(k)
	fmt.Fprintf(c, "GET /tunnel HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\nUser-Agent: bb/1\r\n\r\n", host, base64.StdEncoding.EncodeToString(k))
	br := bufio.NewReaderSize(c, 64<<10)
	status, err := br.ReadString('\n')
	if err != nil {
		c.Close()
		return nil, err
	}
	if !strings.Contains(status, " 101 ") {
		c.Close()
		return nil, fmt.Errorf("Server lehnt ab: %s", strings.TrimSpace(status))
	}
	for {
		l, err := br.ReadString('\n')
		if err != nil {
			c.Close()
			return nil, err
		}
		if l == "\r\n" {
			break
		}
	}
	return &wsConn{c: c, br: br}, nil
}

func (w *wsConn) send(op byte, p []byte) error {
	n := len(p)
	h := []byte{0x80 | op}
	switch {
	case n < 126:
		h = append(h, 0x80|byte(n))
	case n < 65536:
		h = append(h, 0x80|126, byte(n>>8), byte(n))
	default:
		h = append(h, 0x80|127)
		h = binary.BigEndian.AppendUint64(h, uint64(n))
	}
	m := make([]byte, 4)
	rand.Read(m)
	buf := make([]byte, 0, len(h)+4+n)
	buf = append(append(buf, h...), m...)
	for i, b := range p {
		buf = append(buf, b^m[i&3])
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	_, err := w.c.Write(buf)
	return err
}

func (w *wsConn) Write(p []byte) (int, error) {
	for off := 0; off < len(p); off += 1 << 20 {
		end := min(off+1<<20, len(p))
		if err := w.send(2, p[off:end]); err != nil {
			return off, err
		}
	}
	return len(p), nil
}

func (w *wsConn) Read(p []byte) (int, error) {
	for len(w.rem) == 0 {
		var h [2]byte
		if _, err := io.ReadFull(w.br, h[:]); err != nil {
			return 0, err
		}
		n := uint64(h[1] & 0x7f)
		if n == 126 {
			var b [2]byte
			if _, err := io.ReadFull(w.br, b[:]); err != nil {
				return 0, err
			}
			n = uint64(binary.BigEndian.Uint16(b[:]))
		} else if n == 127 {
			var b [8]byte
			if _, err := io.ReadFull(w.br, b[:]); err != nil {
				return 0, err
			}
			n = binary.BigEndian.Uint64(b[:])
		}
		if n > 64<<20 {
			return 0, errors.New("WebSocket-Frame zu groß")
		}
		data := make([]byte, n)
		if _, err := io.ReadFull(w.br, data); err != nil {
			return 0, err
		}
		switch h[0] & 0x0f {
		case 0, 1, 2:
			w.rem = data
		case 8:
			return 0, io.EOF
		case 9:
			w.send(10, data)
		}
	}
	n := copy(p, w.rem)
	w.rem = w.rem[n:]
	return n, nil
}

func (w *wsConn) Close() error                       { w.send(8, nil); return w.c.Close() }
func (w *wsConn) LocalAddr() net.Addr                { return w.c.LocalAddr() }
func (w *wsConn) RemoteAddr() net.Addr               { return w.c.RemoteAddr() }
func (w *wsConn) SetDeadline(t time.Time) error      { return w.c.SetDeadline(t) }
func (w *wsConn) SetReadDeadline(t time.Time) error  { return w.c.SetReadDeadline(t) }
func (w *wsConn) SetWriteDeadline(t time.Time) error { return w.c.SetWriteDeadline(t) }

// ---------- Modi ----------

func proxy() error {
	ws, err := dialWS()
	if err != nil {
		return err
	}
	go func() { io.Copy(os.Stdout, ws); os.Exit(0) }()
	io.Copy(ws, os.Stdin)
	ws.Close()
	return nil
}

func readSecret(prompt string) (string, error) {
	fmt.Fprint(os.Stderr, prompt)
	b, err := term.ReadPassword(int(os.Stdin.Fd()))
	fmt.Fprintln(os.Stderr)
	return string(b), err
}

func keySigners() []ssh.Signer {
	home, _ := os.UserHomeDir()
	var out []ssh.Signer
	for _, n := range []string{"id_ed25519", "id_ecdsa", "id_rsa"} {
		pem, err := os.ReadFile(filepath.Join(home, ".ssh", n))
		if err != nil {
			continue
		}
		s, err := ssh.ParsePrivateKey(pem)
		var miss *ssh.PassphraseMissingError
		if errors.As(err, &miss) {
			pw, _ := readSecret("Passphrase für ~/.ssh/" + n + ": ")
			s, err = ssh.ParsePrivateKeyWithPassphrase(pem, []byte(pw))
		}
		if err == nil {
			out = append(out, s)
		}
	}
	return out
}

func shell(code string) (int, error) {
	pk, _, _, _, _ := ssh.ParseAuthorizedKey([]byte(hostKey))
	var ask ssh.KeyboardInteractiveChallenge
	var auth []ssh.AuthMethod
	if code != "" {
		ask = func(_, _ string, q []string, _ []bool) ([]string, error) {
			a := make([]string, len(q))
			for i := range a {
				a[i] = code
			}
			return a, nil
		}
	} else {
		if s := keySigners(); len(s) > 0 {
			auth = append(auth, ssh.PublicKeys(s...))
		}
		ask = func(_, _ string, q []string, _ []bool) ([]string, error) {
			a := make([]string, len(q))
			for i := range a {
				fmt.Fprintln(os.Stderr, "Kein passender Schlüssel. Einmal-Code von https://"+host+" (Menü → Terminal-Zugang):")
				c, err := readSecret("Code: ")
				if err != nil {
					return nil, err
				}
				a[i] = c
			}
			return a, nil
		}
	}
	auth = append(auth, ssh.KeyboardInteractive(ask))

	ws, err := dialWS()
	if err != nil {
		return 0, err
	}
	sc, chans, reqs, err := ssh.NewClientConn(ws, host+":22", &ssh.ClientConfig{User: user, Auth: auth, HostKeyCallback: ssh.FixedHostKey(pk), HostKeyAlgorithms: []string{ssh.KeyAlgoED25519}, Timeout: 20 * time.Second})
	if err != nil {
		if strings.Contains(err.Error(), "unable to authenticate") {
			return 0, errors.New("Anmeldung abgelehnt (Code falsch, abgelaufen oder schon benutzt? Schlüssel nicht hinterlegt?)")
		}
		return 0, err
	}
	client := ssh.NewClient(sc, chans, reqs)
	defer client.Close()
	go func() { // Cloudflare trennt nach 100 s Stille
		for range time.Tick(30 * time.Second) {
			if _, _, err := client.SendRequest("keepalive@openssh.com", true, nil); err != nil {
				return
			}
		}
	}()

	sess, err := client.NewSession()
	if err != nil {
		return 0, err
	}
	defer sess.Close()
	sess.Stdin, sess.Stdout, sess.Stderr = os.Stdin, os.Stdout, os.Stderr
	in, out := int(os.Stdin.Fd()), int(os.Stdout.Fd())
	if term.IsTerminal(in) {
		w, h, err := term.GetSize(out)
		if err != nil {
			w, h = 80, 24
		}
		tt := os.Getenv("TERM")
		if tt == "" || tt == "dumb" {
			tt = "xterm-256color"
		}
		if err := sess.RequestPty(tt, h, w, ssh.TerminalModes{ssh.ECHO: 1}); err != nil {
			return 0, err
		}
		restoreOut := enableVT(out)
		old, err := term.MakeRaw(in)
		if err == nil {
			defer term.Restore(in, old)
		}
		defer restoreOut()
		// shortcut: Größe wird gepollt statt SIGWINCH, damit es auf Windows genauso geht
		go func() {
			for range time.Tick(500 * time.Millisecond) {
				if nw, nh, err := term.GetSize(out); err == nil && (nw != w || nh != h) {
					w, h = nw, nh
					sess.WindowChange(h, w)
				}
			}
		}()
	}
	if err := sess.Shell(); err != nil {
		return 0, err
	}
	err = sess.Wait()
	var ee *ssh.ExitError
	if errors.As(err, &ee) {
		return ee.ExitStatus(), nil
	}
	var em *ssh.ExitMissingError
	if errors.As(err, &em) {
		return 0, nil
	}
	return 0, err
}
