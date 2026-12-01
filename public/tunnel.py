#!/usr/bin/env python3
"""SSH über HTTPS (Port 443): ProxyCommand für ssh.benjaminberger.at, nur Python-Standardbibliothek.
ssh -o ProxyCommand="python3 tunnel.py" benj@ssh.benjaminberger.at"""
import base64, os, socket, ssl, struct, sys, threading

HOST = sys.argv[1] if len(sys.argv) > 1 else 'ssh.benjaminberger.at'
inp, out = sys.stdin.buffer, sys.stdout.buffer
lock = threading.Lock()

def die(msg):
    sys.stderr.write('tunnel: %s\n' % msg); os._exit(1)

try:
    raw = socket.create_connection((HOST, 443), timeout=15)
    s = ssl.create_default_context().wrap_socket(raw, server_hostname=HOST)
except Exception as e:
    die('keine Verbindung zu %s:443 (%s)' % (HOST, e))
key = base64.b64encode(os.urandom(16)).decode()
s.sendall(('GET /tunnel HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
           'Sec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\nUser-Agent: ssh-tunnel/1\r\n\r\n' % (HOST, key)).encode())
buf = b''
while b'\r\n\r\n' not in buf:
    d = s.recv(4096)
    if not d: die('Server hat die Verbindung geschlossen')
    buf += d
head, buf = buf.split(b'\r\n\r\n', 1)
if b' 101 ' not in head.split(b'\r\n')[0]: die('abgelehnt: ' + head.split(b'\r\n')[0].decode(errors='replace'))
s.settimeout(None)

def send(op, data):
    mask = os.urandom(4)
    n = len(data)
    hdr = bytes([0x80 | op]) + (bytes([0x80 | n]) if n < 126 else bytes([0xFE]) + struct.pack('>H', n) if n < 65536 else bytes([0xFF]) + struct.pack('>Q', n))
    body = (int.from_bytes(data, 'big') ^ int.from_bytes((mask * (n // 4 + 1))[:n], 'big')).to_bytes(n, 'big')
    with lock: s.sendall(hdr + mask + body)

def recv_exact(n):
    global buf
    while len(buf) < n:
        d = s.recv(65536)
        if not d: os._exit(0)
        buf += d
    r, buf = buf[:n], buf[n:]
    return r

def reader():
    while True:
        b0, b1 = recv_exact(2)
        n = b1 & 0x7F
        if n == 126: n = struct.unpack('>H', recv_exact(2))[0]
        elif n == 127: n = struct.unpack('>Q', recv_exact(8))[0]
        data = recv_exact(n)  # Server sendet unmaskiert
        op = b0 & 0x0F
        if op in (0, 1, 2): out.write(data); out.flush()
        elif op == 8: os._exit(0)
        elif op == 9: send(10, data)

threading.Thread(target=reader, daemon=True).start()
while True:
    d = inp.read1(65536) if hasattr(inp, 'read1') else os.read(0, 65536)
    if not d: break
    send(2, d)
try: send(8, b'')
except Exception: pass
