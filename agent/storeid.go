package main

// storeid.go — 매장 식별자 수집 (읽기 전용, 쓰기 0)
// 근거: 좌석 로컬 파일/로그만 읽어 매장을 특정한다.
//   · 플레이팩토리: H:\GamePot_Client\Config.ini (AutoStartRunPath)
//                   C:\PFGameDisk\Log\Log_*.txt 의 "Find PcbangName : '<ip>'-<매장명>"
//   · 게토(와와):   G:\ETC\1stRun.cmd 존재, G:\ETC\AgentExec\AgentExec.cmd

import (
	"bufio"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
)

var pcbangNameRe = regexp.MustCompile(`Find PcbangName\s*:\s*'([^']*)'\s*-\s*(\S.*)$`)

func exists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// tailLines: 파일 끝 n줄만 읽는다(대용량 로그 안전).
func tailLines(path string, n int) []string {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil
	}
	const chunk = 64 * 1024
	start := st.Size() - chunk
	if start < 0 {
		start = 0
	}
	buf := make([]byte, st.Size()-start)
	if _, err := f.ReadAt(buf, start); err != nil && len(buf) == 0 {
		return nil
	}
	lines := strings.Split(string(buf), "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return lines
}

// storeIdentity: 매장 식별 정보를 반환한다. 실패해도 빈 필드로 진행(등록을 막지 않음).
func storeIdentity() map[string]interface{} {
	out := map[string]interface{}{
		"store_family": "", // playfactory | geto
		"store_name":   "",
		"store_server": "",
		"store_seq":    "",
	}
	if runtime.GOOS != "windows" {
		return out
	}

	// 1) 플레이팩토리 판별
	pfRun := `H:\GamePot_Client\run`
	pfCfg := `H:\GamePot_Client\Config.ini`
	if exists(pfCfg) || exists(`C:\PFGameDisk`) {
		out["store_family"] = "playfactory"
	}
	if exists(pfRun) {
		out["store_runpath"] = pfRun
	}

	// 2) 게토(와와) 판별
	if exists(`G:\ETC\1stRun.cmd`) || exists(`G:\ETC\AgentExec\AgentExec.cmd`) {
		if out["store_family"] == "" {
			out["store_family"] = "geto"
		} else {
			out["store_family"] = "playfactory+geto"
		}
	}

	// 3) 매장명: PFGameDisk 로그의 "Find PcbangName"
	var logs []string
	for _, dir := range []string{`C:\PFGameDisk\Log`, `C:\PFGameDisk`} {
		if m, _ := filepath.Glob(filepath.Join(dir, "Log_*.txt")); len(m) > 0 {
			logs = append(logs, m...)
		}
	}
	// 최신 파일 우선
	if len(logs) > 1 {
		for i := 0; i < len(logs); i++ {
			for j := i + 1; j < len(logs); j++ {
				if logs[j] > logs[i] {
					logs[i], logs[j] = logs[j], logs[i]
				}
			}
		}
	}
	for _, lp := range logs {
		for _, ln := range tailLines(lp, 400) {
			if m := pcbangNameRe.FindStringSubmatch(ln); m != nil {
				out["store_server"] = strings.TrimSpace(m[1])
				out["store_name"] = strings.TrimSpace(m[2])
				break
			}
		}
		if out["store_name"] != "" {
			break
		}
	}

	// 4) Config.ini 에서 서버/시퀀스 힌트
	if f, err := os.Open(pfCfg); err == nil {
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			ln := strings.TrimSpace(sc.Text())
			if strings.HasPrefix(ln, "AutoStartRunPath=") && out["store_runpath"] == nil {
				out["store_runpath"] = strings.TrimPrefix(ln, "AutoStartRunPath=")
			}
		}
		f.Close()
	}
	return out
}
