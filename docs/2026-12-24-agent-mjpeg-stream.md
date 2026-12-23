# 2026-12-24 NO-VNC 좌석 MJPEG 실시간 스트림 (에이전트 네이티브 캡처)

## 문제
- NO-VNC(우리 agent-*) 좌석 뷰어 = 에이전트가 PowerShell GDI 스크린샷을 2초마다 1장 올림(0.5fps, 프레임 107KB+) → VNC와 비교 불가.
- 원인: agent/stream.go 의 captureFrameWin() 이 매 프레임 `powershell -Command CopyFromScreen` 프로세스를 새로 띄움(랩 스텁).

## 변경
1. agent/stream_windows.go (신규): in-process GDI 캡처 — GetDC(0)+StretchBlt(HALFTONE)로 32bpp top-down DIB(최대 1024w), BGRA->RGBA in-place, image/jpeg 인코딩. 실측(이 PC, 1024w q55) 42~58ms/프레임, 40,619B.
2. agent/stream.go: streamFPS/streamJPEGQuality/streamMaxWidth atomic + setStreamProfile(), streamLoop 동적 간격(timer), captureCurrentFrame → native 성공 시 그대로, 실패 시 기존 PowerShell fallback.
3. agent/main.go: stream_start payload {fps,quality,max_width,max_dim} 파싱(기본 fps 6, quality=agent내부 60). stream_stop 시 streamFPS=0.
4. server/main.go: applyStreamFrame legacy JPEG 도착 시 streamNotify() 추가; handleAdminStream jpeg 분기에 since_seq+wait_sec 롱폴(같은 frame이면 이벤트 대기).
5. server/ui/static/app.js: _fetchJPEG → 롱폴(since_seq=마지막 frame, wait_sec=15, AbortController), 새 frame일 때만 img 교체. jpeg 모드 stream_start payload {fps:8,quality:55,max_width:1024}.

## 기대
- agent-* 좌석도 ~6-8fps MJPEG (1024px, ~40KB/frame → ~320KB/s/뷰어). VNC(H264 15fps)보다는 낮지만 "실시간" 체감 수준.

## 미배포/미검증
- 서버/UI: 커밋만 (push 전 승인 대기).
- agent 바이너리: 좌석 에이전트는 기존 구버전 → 각 매장 전달 경로로 교체 필요(kali build_vultr.sh packed 빌드 + stage 교체).
- 실좌석에서 8fps CPU/체감 검증은 배포 후 카나리 1대에서.
