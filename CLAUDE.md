# 원격화면 스트림 안정화 — 작업 범위 가이드

이 프로젝트의 **현재 작업 범위는 사내 좌석 원격화면 스트림 안정화 + 관리콘솔(대시보드) UI 프레임 개선·유지보수다.** 뷰어가 좌석 화면을 끊김 없이 보여주는 것 — 첫화면 속도, 프리즈 복구, 해상도/부하, 재접속 유지 — 과 함께 좌석 타일·레이아웃·오버레이·목록 표시의 표시 결함 수정과 유지보수를 포함한다. 스트림 파이프라인·배포 동작을 바꾸지 않는 UI 변경에 한한다.

## 범위 안 (수정 가능)

| 경로 | 역할 |
|---|---|
| `c2push/c2push.py` | 좌석 스레드: 원격화면 수신 → ffmpeg(H.264 fMP4) → WS 송출. 시청 시작 온디맨드, 90초 유효기간, 정체복구(능동 프로브), SEAT_DIRS |
| `server/main.go` | `/admin/stream`(링 버퍼) · `/admin/cmd` · `/admin/agents` · `/admin/webrtc/offer` 핸들러만 |
| `server/ui/static/app.js` | 뷰어 재생 경로: startWebRTC → rtcFallback → startMSE → pollMSE → fetchFrame |
| `server/ui/static/style.css`, `index.html` | 뷰어 레이아웃 |
| `tools/measure/*.py`, `*.sh` | 첫화면/p50/fps/정체 E2E 측정 도구 |

## 범위 밖 (읽기·수정 금지)

스트림 경로와 무관한 다른 하위 폴더 전부 — 현재 작업과 무관하므로 **열어보지 말 것.**

## 스트림 파이프라인 요약

```
게임관리 로스터 (10s 갱신) → c2push 좌석 스레드
    → 원격화면 수신 → ffmpeg scale=C2_ENC_SCALE → fMP4 init+media
    → WS push → 관리서버 링 → 뷰어 (WebRTC 우선, MSE 폴백)
```

- 해상도: `C2_ENC_SCALE` 환경변수만 유효 (현재 960). 뷰어 payload의 max_dim은 무시
- GOP: `C2_GOP=5` (1초 keyint)
- 인코더 상한: 8대 (LRU 회수)
- 뷰어 오버레이 "스트림 연결 중": 디코딩 프레임 1장이 와야 사라짐

## 운영 규칙

- **푸시 = 자동 배포**: `git push origin main` → GHA `deploy-to-vps`가 c2push+관리서버 동시 배포. 커밋 충돌 시 `git -c core.filemode=false pull --rebase origin main` 후 재푸시
- **인증키**: 사내 VPS 환경파일에 있음. 채팅/로그 출력 금지, 셸 변수로만 전달
- **VPS 접속**: 사내 점프호스트 경유. 다중라인은 base64 전송 패턴
- 커밋 전: `node --check app.js` / `python -m py_compile c2push.py`

## 진단 체크리스트

1. "연결 중" 안 사라짐 → 링 404? (`/admin/stream` HTTP 코드 — 에이전트 offline / 수신 미연결 / 로스터 이탈)
2. 화면 작음 → `ps -eo args | grep scale=` 로 C2_ENC_SCALE 확인
3. 프리즈 → seq 동결? (`since_seq=-1` 반환만으로 판정 금지 — max_seq 성장 비교)
4. 저널: `journalctl -u c2push -n 80 | grep -E "좌석|rfb|정체|회수"`
