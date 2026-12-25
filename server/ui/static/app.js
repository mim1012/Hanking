/* DocViewer admin console — TTFF-optimized MSE-first + WebRTC upgrade,
 * /admin/stores grouping, viewer mini HUD, and 2x2 multiview. */
(function () {
  "use strict";

  var CARD_GAMES = {
    baduki: "바둑이",
    lowbaduki: "로우바둑이",
    poker7: "포커7",
    laspoker: "라스",
    duelpoker: "듀얼",
    highlow2: "하이로우",
    seotda: "섯다",
    holdem: "홀덤",
    hangame: "(?)"
  };
  var BLACKOUT_GAMES = { baduki: 1, lowbaduki: 1, highlow2: 1, holdem: 1, poker7: 1 };

  /* 카드필터 놓침 0 보조: 화이트리스트 밖 game_id 실측 기록(1회/ID) */
  var seenUnknownIds = {};
  function unknownGameIdSeen(gid, host) {
    var k = String(gid || "").toLowerCase();
    if (!k || seenUnknownIds[k]) return;
    seenUnknownIds[k] = Date.now();
    console.warn("[card-filter] unknown game_id:", gid, "@", host, "-> whitelist candidate");
  }

  /* 한게임 보드 4종 구독ID 세트(18,40,41,42) — 라벨에 hangame 문자열 없을 때의 2차 근거 */
  function hangameSetInList(gl) {
    var s = String(gl || "");
    return /(^|,)\s*18\s*(,|$)/.test(s) || /(^|,)\s*40\s*(,|$)/.test(s) ||
      /(^|,)\s*41\s*(,|$)/.test(s) || /(^|,)\s*42\s*(,|$)/.test(s);
  }

  var I18N = {
    "ko": {
      "app": "DocViewer",
      "login.sub": "아이디/비밀번호 또는 인증 키로 연결하세요",
      "login.tab.pw": "아이디 / 비밀번호",
      "login.tab.token": "인증 키",
      "login.user.ph": "아이디",
      "login.pass.ph": "비밀번호",
      "login.pw.unconfigured": "서버에 ADMIN_USER / ADMIN_PASS(또는 ADMIN_PASS_HASH)가 아직 설정되지 않았습니다. 인증 키 탭으로 접속하세요.",
      "login.ph": "접속 인증 키",
      "login.btn": "연결",
      "login.err": "인증키가 올바르지 않거나 연결할 수 없습니다",
      "login.err.pw": "아이디 또는 비밀번호가 올바르지 않습니다",
      "login.err.locked": "시도 횟수 초과 — 잠시 후 다시 시도하세요",
      "tab.screen": "원격 화면",
      "tab.multi": "멀티뷰 2×2",
      "tab.fleet": "매장 / 에이전트",
      "fleet.title": "매장별 현황 · 우리 에이전트",
      "fleet.stores.title": "매장별 현황",
      "fleet.agents.title": "우리 에이전트 (agent-*)",
      "fleet.clearstore": "필터 해제",
      "fleet.filter.all": "전체",
      "fleet.filter.game": "한게임중",
      "fleet.search": "호스트명 / 매장 / IP / ID 검색...",
      "fleet.col.store": "매장명",
      "fleet.col.family": "계열",
      "fleet.col.owner": "소유",
      "fleet.col.acq": "확보",
      "fleet.acq.yes": "확보",
      "fleet.acq.no": "미확보",
      "fleet.owner.both": "온폭스+우리",
      "fleet.owner.onpxe": "온폭스만",
      "fleet.owner.ours": "우리만",
      "fleet.col.server": "서버 / 대역",
      "fleet.col.our": "우리 에이전트",
      "fleet.col.game": "한게임",
      "fleet.col.broker": "브로커",
      "fleet.col.rate": "가동률",
      "fleet.col.ip": "IP",
      "fleet.col.veros": "버전 / OS",
      "fleet.col.action": "동작",
      "fleet.kpi.stores": "매장 수",
      "fleet.kpi.ourtotal": "우리 전체",
      "fleet.kpi.ouron": "우리 온라인",
      "fleet.kpi.ouroff": "우리 오프라인",
      "fleet.kpi.game": "한게임중",
      "fleet.kpi.broker": "브로커 온라인",
      "fleet.action.view": "화면 보기",
      "fleet.action.info": "정보",
      "fleet.empty.stores": "표시할 매장 데이터가 없습니다",
      "fleet.empty.agents": "조건에 맞는 에이전트가 없습니다",
      "btn.refresh": "새로고침",
      "btn.info": "정보",
      "btn.logout": "로그아웃",
      "status.connected": "연결됨",
      "sidebar.title": "장비 목록",
      "search": "좌석명 / IP 검색...",
      "filter.gameonly": "한게임만",
      "filter.allstores": "전체 매장",
      "filter.allgames": "전체",
      "screen.connecting": "장비를 선택하면 원격 화면을 볼 수 있습니다.",
      "screen.nosignal": "화면 신호 없음",
      "hud.fit": "맞춤",
      "hud.fill": "채우기",
      "hud.addmulti": "+2×2",
      "hud.snap": "스냅샷",
      "hud.reconnect": "재연결",
      "hud.fullscreen": "전체화면",
      "multi.title": "2×2 동시 모니터링 (최대 4대 · 클릭 시 즉시 확대)",
      "multi.autofill": "상위 4대 자동 채우기",
      "multi.clear": "전체 비우기",
      "multi.empty": "빈 슬롯 — 좌석 선택",
      "info.title": "장비 정보",
      "info.host": "호스트명",
      "info.store": "매장",
      "info.addr": "공인 IP",
      "info.ips": "로컬 IP",
      "info.user": "사용자",
      "info.os": "OS",
      "info.verpid": "버전 / PID",
      "info.state": "상태",
      "info.agentid": "에이전트 ID",
      "info.status": "스트림 ID",
      "screen.nobroker": "브로커(VNC) 미연결 좌석 — 우측 에이전트 정보만 표시됩니다.",
      "mode.title": "연결 정보",
      "mode.game": "실행 게임",
      "mode.last": "최근 접속",
      "mode.rfb": "RFB 상태",
      "diag.title": "스트림 계측 (TTFF)",
      "diag.proto": "전송 경로",
      "diag.cmd": "명령 응답",
      "diag.init": "Init 수신",
      "diag.media": "첫 Media",
      "diag.ttff": "첫 화면(TTFF)",
      "state.online": "온라인",
      "state.offline": "오프라인",
      "empty.card": "한게임 실행 좌석 0대",
      "empty.showall": "전체 좌석 보기",
      "empty.none": "표시할 좌석이 없습니다",
      "stage.cmd": "1/3 스트림 시작 명령 전송 중…",
      "stage.wait": "2/3 인코더 첫 프레임 대기 중…",
      "stage.decode": "3/3 영상 디코딩 중…"
    },
    "zh-CN": {
      "app": "DocViewer",
      "login.sub": "请输入账号密码或访问授权码进行连接",
      "login.tab.pw": "账号 / 密码",
      "login.tab.token": "授权码",
      "login.user.ph": "账号",
      "login.pass.ph": "密码",
      "login.pw.unconfigured": "服务器尚未配置 ADMIN_USER / ADMIN_PASS（或 ADMIN_PASS_HASH），请使用授权码登录。",
      "login.ph": "访问授权码",
      "login.btn": "连接",
      "login.err": "授权码无效或无法连接",
      "login.err.pw": "账号或密码不正确",
      "login.err.locked": "失败次数过多，请稍后再试",
      "tab.screen": "远程桌面",
      "tab.multi": "四宫格 2×2",
      "tab.fleet": "门店 / 客户端",
      "fleet.title": "门店概览 · 自有客户端",
      "fleet.stores.title": "门店概览",
      "fleet.agents.title": "自有客户端 (agent-*)",
      "fleet.clearstore": "清除筛选",
      "fleet.filter.all": "全部",
      "fleet.filter.game": "游戏中",
      "fleet.search": "搜索主机 / 门店 / IP / ID...",
      "fleet.col.store": "门店",
      "fleet.col.family": "类型",
      "fleet.col.owner": "归属",
      "fleet.col.acq": "确保",
      "fleet.acq.yes": "已确保",
      "fleet.acq.no": "未确保",
      "fleet.owner.both": "OnPxe+自有",
      "fleet.owner.onpxe": "OnPxe",
      "fleet.owner.ours": "自有",
      "fleet.col.server": "服务器 / 网段",
      "fleet.col.our": "自有客户端",
      "fleet.col.game": "牌类",
      "fleet.col.broker": "代理",
      "fleet.col.rate": "在线率",
      "fleet.col.ip": "IP",
      "fleet.col.veros": "版本 / 系统",
      "fleet.col.action": "操作",
      "fleet.kpi.stores": "门店数",
      "fleet.kpi.ourtotal": "自有总数",
      "fleet.kpi.ouron": "自有在线",
      "fleet.kpi.ouroff": "自有离线",
      "fleet.kpi.game": "牌类在线",
      "fleet.kpi.broker": "代理在线",
      "fleet.action.view": "查看画面",
      "fleet.action.info": "详情",
      "fleet.empty.stores": "暂无门店数据",
      "fleet.empty.agents": "无匹配客户端",
      "btn.refresh": "刷新",
      "btn.info": "信息",
      "btn.logout": "退出",
      "status.connected": "已连接",
      "sidebar.title": "设备列表",
      "search": "搜索主机 / IP...",
      "filter.gameonly": "仅看牌类",
      "filter.allstores": "全部门店",
      "filter.allgames": "全部",
      "screen.connecting": "请选择一个设备查看远程桌面。",
      "screen.nosignal": "无画面信号",
      "hud.fit": "适应",
      "hud.fill": "填充",
      "hud.addmulti": "+2×2",
      "hud.snap": "截图",
      "hud.reconnect": "重连",
      "hud.fullscreen": "全屏",
      "multi.title": "2×2 同时监控 (最多4台 · 点击即刻放大)",
      "multi.autofill": "自动填充前4台",
      "multi.clear": "清空全部",
      "multi.empty": "空槽位 — 选择设备",
      "info.title": "设备信息",
      "info.host": "主机名",
      "info.store": "门店",
      "info.addr": "公网 IP",
      "info.ips": "本机 IP",
      "info.user": "用户",
      "info.os": "系统",
      "info.verpid": "版本 / PID",
      "info.state": "状态",
      "info.agentid": "客户端 ID",
      "info.status": "视频流 ID",
      "screen.nobroker": "未关联 VNC 代理 — 仅展示右侧客户端实时信息。",
      "mode.title": "连接信息",
      "mode.game": "运行游戏",
      "mode.last": "最后在线",
      "mode.rfb": "RFB 状态",
      "diag.title": "首帧耗时 (TTFF)",
      "diag.proto": "传输路径",
      "diag.cmd": "命令响应",
      "diag.init": "Init 到达",
      "diag.media": "首包 Media",
      "diag.ttff": "首帧出图",
      "state.online": "在线",
      "state.offline": "离线",
      "empty.card": "한게임 运行设备 0 台",
      "empty.showall": "显示全部设备",
      "empty.none": "无匹配设备",
      "stage.cmd": "1/3 发送启动指令…",
      "stage.wait": "2/3 等待编码首帧…",
      "stage.decode": "3/3 正在解码画面…"
    }
  };

  var lang = "ko";
  var token = null;
  var loginMode = "pw"; // pw | token
  var pwLoginEnabled = false;
  var authUser = "";
  var selectedId = null;
  var activeTab = "screen";
  var streamMode = localStorage.getItem("docviewer_stream_mode") || "auto"; // auto | mse | webrtc
  var fitCover = false;

  var winhipsClients = [];
  var roster = [];
  var storesList = [];
  var ourAgentsAll = [];
  var ourAgentsLoaded = false;
  var fleetSelectedStore = "";
  var fleetStatusFilter = "all"; // all | online | offline | game
  var fleetAcqFilter = "all"; // all | yes | no  (확보 = our_total >= 3)
  var fleetOwnFilter = "all"; // all | ours | both | onpxe
  var fleetLastSyncAt = 0;
  var lastMergedSeats = [];
  var seatById = {};
  var selectedStore = "";
  var selectedGame = "";
  var devRows = {}, devRowsSig = {}, devRowsOrder = "";

  var mainPlayer = null;
  var multiSlots = [null, null, null, null]; // { agentId, player }
  var pollTimers = [];
  var wsEvents = null;
  var wsRetryMs = 1000;
  var wsRetryTimer = null;
  var fallbackTimer = null;
  var refreshInFlight = false;
  var lastSyncAt = 0;
  var syncTransport = "idle";
  var staleCheckTimer = null;

  function t(key) {
    var k = lang in I18N ? lang : "ko";
    return (I18N[k] && I18N[k][key]) || key;
  }

  function setLang(l, apply) {
    lang = l in I18N ? l : "ko";
    if (apply) {
      document.documentElement.lang = lang;
      document.querySelectorAll("[data-i18n]").forEach(function (el) {
        el.textContent = t(el.getAttribute("data-i18n"));
      });
      document.querySelectorAll("[data-i18n-ph]").forEach(function (el) {
        el.placeholder = t(el.getAttribute("data-i18n-ph"));
      });
      var koBtn = document.getElementById("lang-ko");
      var zhBtn = document.getElementById("lang-zh");
      if (koBtn) koBtn.classList.toggle("active", lang === "ko");
      if (zhBtn) zhBtn.classList.toggle("active", lang === "zh-CN");
      updateFitBtn();
      renderStoreSelect();
      renderAgents();
      renderMultiGrid();
      if (activeTab === "fleet") renderFleet();
    }
  }

  function applyI18n() {
    var saved = localStorage.getItem("docviewer_lang") || "ko";
    setLang(saved, true);
  }

  /* ---------- API ---------- */
  function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({}, opts.headers || {});
    if (token) opts.headers["X-Auth-Token"] = token;
    if (opts.json !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.json);
      delete opts.json;
    }
    return fetch(path, opts).then(function (r) {
      if (r.status === 401) {
        sessionStorage.removeItem("docviewer_token");
        stopEventsWS();
        stopAllStreams();
        showLogin(true);
        throw new Error("unauthorized");
      }
      return r.json().then(function (j) {
        if (!r.ok) {
          var e = new Error((j && j.error) || r.status);
          e.json = j;
          throw e;
        }
        return j;
      });
    });
  }

  function sendCmd(agentId, cmdType, payload) {
    var body = { agent_id: agentId, cmd_type: cmdType, payload: payload || "" };
    return api("/admin/cmd", { method: "POST", json: body }).catch(function () {
      return new Promise(function (res) { setTimeout(res, 900); }).then(function () {
        return api("/admin/cmd", { method: "POST", json: body }).catch(function () { return null; });
      });
    });
  }

  /* ---------- Views / Status ---------- */
  function escHtml(s) {
    return String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function setLoginMode(mode) {
    loginMode = mode === "token" ? "token" : "pw";
    var tabPw = document.getElementById("login-tab-pw");
    var tabTok = document.getElementById("login-tab-token");
    var panelPw = document.getElementById("login-panel-pw");
    var panelTok = document.getElementById("login-panel-token");
    var hint = document.getElementById("login-pw-hint");
    if (tabPw) tabPw.classList.toggle("active", loginMode === "pw");
    if (tabTok) tabTok.classList.toggle("active", loginMode === "token");
    if (panelPw) panelPw.classList.toggle("hidden", loginMode !== "pw");
    if (panelTok) panelTok.classList.toggle("hidden", loginMode !== "token");
    if (hint) hint.classList.toggle("hidden", !(loginMode === "pw" && !pwLoginEnabled));
    setLoginErr("");
    if (loginMode === "pw") {
      var u = document.getElementById("login-user");
      if (u) u.focus();
    } else {
      var tk = document.getElementById("login-token");
      if (tk) tk.focus();
    }
  }

  function updateAuthUserBadge() {
    var el = document.getElementById("auth-user");
    if (!el) return;
    if (authUser) {
      el.textContent = authUser;
      el.classList.remove("hidden");
    } else {
      el.textContent = "";
      el.classList.add("hidden");
    }
  }

  function showLogin(show) {
    document.getElementById("login-view").classList.toggle("hidden", !show);
    document.getElementById("app-view").classList.toggle("hidden", show);
    if (show) {
      setLoginMode(loginMode);
    }
  }

  function setConn(ok) {
    var dot = document.getElementById("conn-dot");
    dot.classList.toggle("offline", !ok);
    document.getElementById("conn-text").textContent = ok ? t("status.connected") : t("state.offline");
    if (!ok) {
      document.getElementById("st-state").textContent = "offline";
    } else if (lastSyncAt > 0) {
      updateSyncStatus();
    } else {
      document.getElementById("st-state").textContent = "ok";
    }
  }

  function setLoginErr(msg) {
    var el = document.getElementById("login-err");
    if (!el) return;
    el.textContent = msg || "";
    el.classList.toggle("hidden", !msg);
  }

  function b64ToU8(b64) {
    var bin = atob(b64);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  /* =========================================================================
   * LivePlayer — Isolated per-slot stream player (Single view & 2x2 Multiview)
   * Strategy ("auto"):
   *   1) Fire stream_start immediately
   *   2) Start MSE via WS push (/admin/wsstream) in 0ms for instant first frame
   *      (falls back to binary long-poll if WS drops or no append within 2.2s)
   *   3) In parallel, probe WebRTC on a detached PC (600ms ICE cap); only swap
   *      onto the visible <video> once WebRTC actually decodes a frame, so UDP
   *      block/firewall causes ZERO 7-8s stall!
   * ========================================================================= */
  function LivePlayer(containerEl, opts) {
    this.el = containerEl;
    this.opts = opts || {};
    this.agentId = null;
    this.mode = "auto";
    this.tokenGen = 0;
    this.stopped = true;

    this.video = null;
    this.overlay = null;
    this.ms = null;
    this.msUrl = null;
    this.sb = null;
    this.mime = null;
    this.curStream = -1;
    this.sinceSeq = -1;
    this.appending = false;
    this.appendQ = [];
    this.seekDone = false;
    this.ws = null;
    this.lastAppend = 0;
    this.lastCmdAt = 0;
    this._lastJpegSha = "";
    this._lastJpegFrame = -1;
    this._lastJpegImg = false;
    this._jpegAbort = null;

    this.rtcPC = null;
    this.rtcProbePC = null;
    this.rtcProbeVideo = null;
    this.rtcWatchdog = null;
    this.wsWatchdog = null;
    this.kaTimer = null;
    this.stageTimer = null;
    this.fpsTimer = null;
    this.liveTimer = null;
    this._onVisChange = null;

    this.proto = "-";
    this.stage = "";
    this.t0 = 0;
    this.tCmd = null;
    this.tInit = null;
    this.tMedia = null;
    this.tFrame = null;
    this.fps = 0;
    this._lastFrames = 0;
    this._lastFpsAt = 0;
  }

  LivePlayer.prototype._emit = function () {
    if (this.opts.onUpdate) this.opts.onUpdate(this.getMetrics());
  };

  LivePlayer.prototype.getMetrics = function () {
    var v = this.video;
    var w = (v && v.videoWidth) || 0;
    var h = (v && v.videoHeight) || 0;
    return {
      agentId: this.agentId,
      proto: this.proto,
      stage: this.stage,
      width: w,
      height: h,
      fps: this.fps,
      cmdMs: this.tCmd !== null ? Math.round(this.tCmd - this.t0) : null,
      initMs: this.tInit !== null ? Math.round(this.tInit - this.t0) : null,
      mediaMs: this.tMedia !== null ? Math.round(this.tMedia - this.t0) : null,
      ttffMs: this.tFrame !== null ? Math.round(this.tFrame - this.t0) : null
    };
  };

  LivePlayer.prototype._ensureVideo = function () {
    if (!this.video || !this.el.contains(this.video)) {
      this.el.innerHTML = "";
      var v = document.createElement("video");
      v.className = "live-video";
      v.autoplay = true;
      v.muted = true;
      v.playsInline = true;
      v.setAttribute("muted", "");
      v.setAttribute("playsinline", "");
      v.setAttribute("webkit-playsinline", "");
      v.controls = false;
      v.onclick = function () {
        var p = v.play();
        if (p && p.catch) p.catch(function () {});
      };
      this.el.appendChild(v);
      this.video = v;
      this.overlay = null;
    }
    return this.video;
  };

  LivePlayer.prototype._showOverlay = function (stageText, clickablePlay) {
    if (!this.el) return;
    if (!this.overlay || !this.el.contains(this.overlay)) {
      var ov = document.createElement("div");
      ov.className = "play-overlay";
      this.el.appendChild(ov);
      this.overlay = ov;
    }
    var ov = this.overlay;
    ov.style.display = "flex";
    if (clickablePlay) {
      ov.classList.add("clickable");
      ov.innerHTML = '<div class="ov-play">▶</div>';
      var self = this;
      ov.onclick = function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        if (!self.video) return;
        var p = self.video.play();
        if (p && p.then) p.then(function () { self._hideOverlay(); }).catch(function () {});
        else self._hideOverlay();
      };
    } else {
      ov.classList.remove("clickable");
      ov.onclick = null;
      var sec = this.t0 ? ((performance.now() - this.t0) / 1000).toFixed(1) + "s" : "";
      ov.innerHTML = '<div class="spinner"></div>' +
        '<div class="ov-stage">' + stageText + '</div>' +
        '<div class="ov-sub">' + (this.proto !== "-" ? this.proto + " · " : "") + sec + '</div>';
    }
  };

  LivePlayer.prototype._hideOverlay = function () {
    if (this.overlay) this.overlay.style.display = "none";
  };

  LivePlayer.prototype._markFirstFrame = function () {
    if (this.tFrame !== null) return;
    if (!this.video || !this.video.videoWidth) return;
    this.tFrame = performance.now();
    this.stage = "playing";
    if (this.stageTimer) { clearInterval(this.stageTimer); this.stageTimer = null; }
    this._hideOverlay();
    this._emit();
  };

  LivePlayer.prototype._startFpsMeter = function () {
    if (this.fpsTimer) clearInterval(this.fpsTimer);
    this._lastFrames = 0;
    this._lastFpsAt = performance.now();
    var self = this;
    this.fpsTimer = setInterval(function () {
      if (self.stopped || !self.video) return;
      if (self.video.videoWidth && self.tFrame === null) self._markFirstFrame();
      var q = self.video.getVideoPlaybackQuality ? self.video.getVideoPlaybackQuality() : null;
      if (q) {
        var now = performance.now();
        var dt = (now - self._lastFpsAt) / 1000;
        if (dt >= 0.8) {
          var df = Math.max(0, q.totalVideoFrames - self._lastFrames);
          self.fps = Math.round((df / dt) * 10) / 10;
          self._lastFrames = q.totalVideoFrames;
          self._lastFpsAt = now;
          self._emit();
        }
      }
    }, 1000);
  };

  LivePlayer.prototype.start = function (agentId, mode, forceCmd, roiMode) {
    this.stop(agentId);
    this.agentId = agentId;
    this.mode = mode || "auto";
    this.stopped = false;
    this.tokenGen++;
    var tok = this.tokenGen;

    this.proto = "-";
    this.stage = t("stage.cmd");
    this.t0 = performance.now();
    this.tCmd = null;
    this.tInit = null;
    this.tMedia = null;
    this.tFrame = null;
    this.fps = 0;
    this._lastJpegFrame = -1;
    this._lastJpegImg = false;
    this.roiMode = null;
    if (roiMode) this.roiMode = roiMode;

    var v = this._ensureVideo();
    // Unlock mobile autoplay within click user-gesture
    try { var gp = v.play(); if (gp && gp.catch) gp.catch(function () {}); } catch (e) {}
    this._showOverlay(this.stage, false);
    this._emit();

    var self = this;
    this.stageTimer = setInterval(function () {
      if (self.stopped || tok !== self.tokenGen) return;
      if (self.video && self.video.videoWidth) {
        self._markFirstFrame();
        return;
      }
      if (self.tFrame === null) self._showOverlay(self.stage, false);
    }, 250);
    this._startFpsMeter();

    // 1) Fire stream_start immediately (never block viewer start on its roundtrip)
    this._kickStream(true, tok);

    if (this.mode === "jpeg") {
      this._fetchJPEG(agentId, tok);
      return;
    }

    // 2) Start transport according to mode
    if (this.mode === "webrtc") {
      this._startWebRTCDirect(agentId, tok);
    } else if (this.mode === "mse") {
      this._startMSE(agentId, tok);
    } else {
      // "auto": MSE-WS starts IMMEDIATELY (0ms warm / ~1-2s cold) + non-blocking WebRTC probe
      this._startMSE(agentId, tok);
      if (!this.opts.noWebRTCUpgrade && typeof RTCPeerConnection !== "undefined") {
        this._probeWebRTCUpgrade(agentId, tok);
      }
    }
  };

  LivePlayer.prototype._kickStream = function (force, tok) {
    if (this.stopped || !this.agentId) return;
    if (!force && Date.now() - this.lastCmdAt < 14000) return;
    this.lastCmdAt = Date.now();
    var self = this;
    var streamPl = (this.mode === "jpeg") ? { fps: 8, quality: 55, max_width: 1024 } : { fps: 15, quality: 70, max_dim: 1280 };
    if (this.mode === "jpeg" && this.roiMode) streamPl.roi = this.roiMode;
    sendCmd(this.agentId, "stream_start", JSON.stringify(streamPl))
      .then(function () {
        if (self.stopped || (tok !== undefined && tok !== self.tokenGen)) return;
        if (self.tCmd === null) {
          self.tCmd = performance.now();
          if (self.tMedia === null) self.stage = t("stage.wait");
          self._emit();
        }
      });
  };

  function isSeatStillViewed(agentId, excludePlayer) {
    if (!agentId) return false;
    if (mainPlayer && mainPlayer !== excludePlayer && !mainPlayer.stopped && mainPlayer.agentId === agentId) {
      return true;
    }
    for (var i = 0; i < multiSlots.length; i++) {
      var sl = multiSlots[i];
      if (sl && sl.player && sl.player !== excludePlayer && !sl.player.stopped && sl.player.agentId === agentId) {
        return true;
      }
    }
    return false;
  }

  LivePlayer.prototype.stop = function (nextAgentId) {
    var prevId = this.agentId;
    this.stopped = true;
    this.agentId = null;
    this.tokenGen++;
    if (prevId && prevId !== nextAgentId && !isSeatStillViewed(prevId, this)) {
      sendCmd(prevId, "stream_stop", "{}");
    }
    if (this._jpegAbort) { try { this._jpegAbort.abort(); } catch (e) {} this._jpegAbort = null; }
    this.appendQ = [];
    this.appending = false;
    this.curStream = -1;
    this.sinceSeq = -1;
    this.seekDone = false;

    if (this.stageTimer) { clearInterval(this.stageTimer); this.stageTimer = null; }
    if (this.fpsTimer) { clearInterval(this.fpsTimer); this.fpsTimer = null; }
    if (this.liveTimer) { clearInterval(this.liveTimer); this.liveTimer = null; }
    if (this._onVisChange) {
      document.removeEventListener("visibilitychange", this._onVisChange);
      this._onVisChange = null;
    }
    if (this.rtcWatchdog) { clearInterval(this.rtcWatchdog); this.rtcWatchdog = null; }
    if (this.wsWatchdog) { clearInterval(this.wsWatchdog); this.wsWatchdog = null; }
    if (this.kaTimer) { clearInterval(this.kaTimer); this.kaTimer = null; }

    this._closeWS();
    this._closeRTC();
    this._closeProbeRTC();
    this._closeMSE();

    if (this.video) {
      try { this.video.playbackRate = 1.0; } catch (e) {}
      try { this.video.pause(); } catch (e) {}
      this.video.srcObject = null;
      this.video.removeAttribute("src");
      try { this.video.load(); } catch (e) {}
    }
    this._hideOverlay();
  };

  LivePlayer.prototype._closeWS = function () {
    if (this.ws) {
      try { this.ws.onclose = null; this.ws.onerror = null; this.ws.onmessage = null; this.ws.close(); } catch (e) {}
      this.ws = null;
    }
    if (this.wsWatchdog) { clearInterval(this.wsWatchdog); this.wsWatchdog = null; }
  };

  LivePlayer.prototype._closeMSE = function () {
    if (this.liveTimer) { clearInterval(this.liveTimer); this.liveTimer = null; }
    if (this._onVisChange) {
      document.removeEventListener("visibilitychange", this._onVisChange);
      this._onVisChange = null;
    }
    if (this.ms) {
      try { if (this.ms.readyState === "open") this.ms.endOfStream(); } catch (e) {}
      this.ms = null;
    }
    if (this.msUrl) {
      try { URL.revokeObjectURL(this.msUrl); } catch (e) {}
      this.msUrl = null;
    }
    this.sb = null;
    this.mime = null;
    this.appendQ = [];
    this.appending = false;
  };

  LivePlayer.prototype._closeRTC = function () {
    if (this.rtcPC) {
      try { this.rtcPC.close(); } catch (e) {}
      this.rtcPC = null;
    }
  };

  LivePlayer.prototype._closeProbeRTC = function () {
    if (this.rtcProbePC) {
      try { this.rtcProbePC.close(); } catch (e) {}
      this.rtcProbePC = null;
    }
    if (this.rtcProbeVideo) {
      try { this.rtcProbeVideo.pause(); this.rtcProbeVideo.srcObject = null; } catch (e) {}
      this.rtcProbeVideo = null;
    }
  };

  /* ---------- MSE Path ---------- */
  LivePlayer.prototype._startMSE = function (aId, tok) {
    if (this.stopped || tok !== this.tokenGen) return;
    if (!window.MediaSource || !MediaSource.isTypeSupported) {
      this._fetchJPEG(aId, tok);
      return;
    }
    var v = this._ensureVideo();
    var self = this;
    this.curStream = -1;
    this.sinceSeq = -1;
    this.seekDone = false;
    this.appendQ = [];
    this.appending = false;
    this.lastAppend = Date.now();

    var ms = new MediaSource();
    this.ms = ms;
    ms.addEventListener("sourceopen", function () {
      if (self.stopped || tok !== self.tokenGen || self.ms !== ms) return;
      // Start WS push FIRST (server now pushes warm init+segs in 0ms before waiting)
      self._startWSMSE(aId, tok);
    });
    v.srcObject = null;
    this.msUrl = URL.createObjectURL(ms);
    v.src = this.msUrl;
    v.onloadedmetadata = function () { self._mseEnsurePlaying(); };
    try { var up = v.play(); if (up && up.catch) up.catch(function () {}); } catch (e) {}

    // Keepalive every 15s (c2push has 90s TTL)
    if (this.kaTimer) clearInterval(this.kaTimer);
    this.kaTimer = setInterval(function () {
      if (self.stopped || tok !== self.tokenGen) { clearInterval(self.kaTimer); return; }
      self._kickStream(false, tok);
    }, 5000);

    // Periodic live-edge sync monitor + immediate snap when returning from background tab
    if (this.liveTimer) clearInterval(this.liveTimer);
    this.liveTimer = setInterval(function () {
      if (self.stopped || tok !== self.tokenGen || self.rtcPC) { clearInterval(self.liveTimer); return; }
      self._mseEnsurePlaying(false);
    }, 500);
    if (this._onVisChange) document.removeEventListener("visibilitychange", this._onVisChange);
    this._onVisChange = function () {
      if (!document.hidden && !self.stopped && tok === self.tokenGen && !self.rtcPC) {
        self._mseEnsurePlaying(true);
      }
    };
    document.addEventListener("visibilitychange", this._onVisChange);
  };

  LivePlayer.prototype._startWSMSE = function (aId, tok) {
    if (this.stopped || tok !== this.tokenGen) return;
    this._closeWS();
    this.proto = "MSE-WS";
    this._emit();

    var url = (location.protocol === "https:" ? "wss://" : "ws://") + location.host +
      "/admin/wsstream?agent_id=" + encodeURIComponent(aId) + "&token=" + encodeURIComponent(token || "");
    var ws;
    try { ws = new WebSocket(url); } catch (e) { this._pollMSE(aId, tok); return; }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    var openedAt = Date.now();
    var self = this;

    // Fast fallback: allow normal cold-start (RFB + first keyframe) up to 8s before degrading WS to HTTP poll
    this.wsWatchdog = setInterval(function () {
      if (self.ws !== ws || self.stopped || tok !== self.tokenGen) {
        clearInterval(self.wsWatchdog);
        return;
      }
      var idleMs = Date.now() - Math.max(openedAt, self.lastAppend);
      if (self.tMedia === null && idleMs > 8000) {
        self._wsFallback(aId, tok, ws);
      } else if (self.tMedia !== null && idleMs > 5000) {
        self._wsFallback(aId, tok, ws);
      }
    }, 500);

    ws.onmessage = function (ev) {
      if (self.stopped || tok !== self.tokenGen || self.ws !== ws) return;
      var d = ev.data;
      if (d instanceof ArrayBuffer) {
        self._handleH264Raw(d);
        setConn(true);
      } else if (d && d.arrayBuffer) {
        d.arrayBuffer().then(function (b) {
          if (!self.stopped && tok === self.tokenGen && self.ws === ws) self._handleH264Raw(b);
        });
      }
    };
    ws.onclose = function () { self._wsFallback(aId, tok, ws); };
    ws.onerror = function () { self._wsFallback(aId, tok, ws); };
  };

  LivePlayer.prototype._wsFallback = function (aId, tok, ws) {
    if (this.ws !== ws) return;
    this._closeWS();
    if (!this.stopped && tok === this.tokenGen && !this.rtcPC) {
      this._pollMSE(aId, tok);
    }
  };

  LivePlayer.prototype._pollMSE = function (aId, tok) {
    if (this.stopped || tok !== this.tokenGen || this.rtcPC) return;
    if (this.proto !== "MSE-Poll") {
      this.proto = "MSE-Poll";
      this._emit();
    }
    this._kickStream(false, tok);
    var url = "/admin/stream?agent_id=" + encodeURIComponent(aId) + "&format=raw&since_seq=" + this.sinceSeq + "&wait_sec=1";
    var self = this;
    fetch(url, { headers: token ? { "X-Auth-Token": token } : {} }).then(function (r) {
      if (r.status === 401) {
        sessionStorage.removeItem("docviewer_token");
        stopAllStreams();
        showLogin(true);
        throw new Error("unauthorized");
      }
      if (self.stopped || tok !== self.tokenGen || self.rtcPC) return;
      if (r.status === 204) {
        setTimeout(function () { self._pollMSE(aId, tok); }, 100);
        return;
      }
      var ct = r.headers.get("Content-Type") || "";
      if (ct.indexOf("application/octet-stream") === 0) {
        return r.arrayBuffer().then(function (buf) {
          if (self.stopped || tok !== self.tokenGen || self.rtcPC) return;
          self._handleH264Raw(buf);
          setConn(true);
          setTimeout(function () { self._pollMSE(aId, tok); }, 0);
        });
      }
      return r.json().then(function (f) {
        if (self.stopped || tok !== self.tokenGen || self.rtcPC) return;
        if (f && !f.mode && !f.data_b64 && Date.now() - self.lastCmdAt > 4000) {
          self._kickStream(true, tok);
        }
        if (f && f.mode === "h264") {
          self._handleH264JSON(f);
          setConn(true);
        } else if (f && f.data_b64) {
          self._closeMSE();
          self._fetchJPEG(aId, tok);
          return;
        }
        setTimeout(function () { self._pollMSE(aId, tok); }, 120);
      });
    }).catch(function () {
      if (!self.stopped && tok === self.tokenGen && !self.rtcPC) {
        setTimeout(function () { self._pollMSE(aId, tok); }, 700);
      }
    });
  };

  LivePlayer.prototype._mseResetSB = function () {
    this.appending = false;
    this.appendQ = [];
    if (this.sb) {
      try { if (!this.sb.updating && this.ms) this.ms.removeSourceBuffer(this.sb); } catch (e) {}
      this.sb = null;
    }
    if (!this.ms || this.ms.readyState !== "open") return;
    var cands = [];
    if (this.mime) cands.push(this.mime);
    cands.push('video/mp4; codecs="avc1.42E01E"');
    cands.push("video/mp4");
    var self = this;
    for (var i = 0; i < cands.length; i++) {
      try {
        this.sb = this.ms.addSourceBuffer(cands[i]);
        if (this.sb.mode) this.sb.mode = "sequence";
        this.sb.addEventListener("updateend", function () {
          self.appending = false;
          self._mseTrim(false);
          self._msePump();
          self._mseEnsurePlaying();
        });
        return;
      } catch (e) {}
    }
  };

  LivePlayer.prototype._msePump = function () {
    if (this.stopped || this.appending || !this.sb || this.sb.updating) return;
    if (!this.appendQ.length) return;
    this.appending = true;
    var item = this.appendQ.shift();
    var u8 = (item && item.data) ? item.data : item;
    try {
      this.sb.appendBuffer(u8);
    } catch (e) {
      this.appending = false;
      this._mseTrim(true);
    }
  };

  LivePlayer.prototype._mseTrim = function (force) {
    if (!this.sb || this.sb.updating || !this.video || !this.video.buffered.length) return;
    var start = this.video.buffered.start(0);
    var over = this.video.currentTime - start;
    if (force ? over > 1.5 : over > 4) {
      try { this.sb.remove(start, Math.max(start, this.video.currentTime - (force ? 0.5 : 2))); } catch (e) {}
    }
  };

  LivePlayer.prototype._mseAppend = function (u8, isInit) {
    this.lastAppend = Date.now();
    this.appendQ.push({ init: !!isInit, data: u8 });
    // Cap queued media backlog so slow decoders/background tabs never accumulate multi-second drift.
    if (!isInit && this.appendQ.length > 16) {
      var keptInit = [];
      var mediaOnly = [];
      for (var i = 0; i < this.appendQ.length; i++) {
        if (this.appendQ[i].init) keptInit.push(this.appendQ[i]);
        else mediaOnly.push(this.appendQ[i]);
      }
      this.appendQ = keptInit.concat(mediaOnly.slice(-6));
    }
    this._msePump();
  };

  LivePlayer.prototype._mseEnsurePlaying = function (snapNow) {
    if (this.stopped || !this.video || this.rtcPC) return;
    var v = this.video;
    if (v.buffered.length) {
      var lastIdx = v.buffered.length - 1;
      var lastStart = v.buffered.start(lastIdx);
      var end = v.buffered.end(lastIdx);
      var lag = end - v.currentTime;
      // Instant first playback, gap jump across disjoint buffered ranges, or live drift catch-up
      if (!this.seekDone && end > lastStart) {
        try { v.currentTime = Math.max(lastStart, end - 0.15); } catch (e) {}
        if (v.playbackRate !== 1.0) v.playbackRate = 1.0;
        this.seekDone = true;
      } else if (snapNow || v.currentTime < lastStart - 0.05 || lag > 1.2) {
        try { v.currentTime = Math.max(lastStart, end - 0.15); } catch (e) {}
        if (v.playbackRate !== 1.0) v.playbackRate = 1.0;
      } else if (lag > 0.45) {
        if (v.playbackRate !== 1.2) v.playbackRate = 1.2;
      } else if (lag > 0.25) {
        if (v.playbackRate !== 1.08) v.playbackRate = 1.08;
      } else if (v.playbackRate !== 1.0) {
        v.playbackRate = 1.0;
      }
    }
    var self = this;
    if (v.paused) {
      var p = v.play();
      if (p && p.then) {
        p.then(function () { if (v.videoWidth) self._markFirstFrame(); })
          .catch(function () { self._showOverlay("", true); });
      }
    } else if (v.videoWidth) {
      this._markFirstFrame();
    }
  };

  LivePlayer.prototype._handleH264Raw = function (buf) {
    var dv = new DataView(buf);
    var n = buf.byteLength, off = 0;
    var freshGen = false, pending = [];
    while (off + 18 <= n) {
      var kind = dv.getUint8(off);
      var stream = dv.getUint32(off + 5, true) * 4294967296 + dv.getUint32(off + 1, true);
      var seq = dv.getUint32(off + 13, true) * 4294967296 + dv.getUint32(off + 9, true);
      var cl = dv.getUint8(off + 17);
      if (off + 22 + cl > n) return;
      var codec = "";
      for (var i = 0; i < cl; i++) codec += String.fromCharCode(dv.getUint8(off + 18 + i));
      var plen = dv.getUint32(off + 18 + cl, true);
      var poff = off + 22 + cl;
      if (poff + plen > n) return;
      var payload = new Uint8Array(buf, poff, plen);
      if (kind === 1) {
        if (this.tInit === null) {
          this.tInit = performance.now();
          this.stage = t("stage.decode");
          this._emit();
        }
        if (stream !== this.curStream) {
          this.curStream = stream;
          this.mime = 'video/mp4; codecs="' + (codec || "avc1.42E01E") + '"';
          this._mseResetSB();
          this.sinceSeq = -1;
          this.seekDone = false;
          this._mseAppend(payload, true);
          freshGen = true;
        }
      } else if (kind === 2) {
        if (this.tMedia === null) {
          this.tMedia = performance.now();
          this.stage = t("stage.decode");
          this._emit();
        }
        if (seq > this.sinceSeq) {
          this.sinceSeq = seq;
          pending.push(payload);
        }
      }
      off = poff + plen;
    }
    if (freshGen) {
      for (var k = 0; k < pending.length; k++) this._mseAppend(pending[k], false);
    } else {
      for (var j = 0; j < pending.length; j++) this._mseAppend(pending[j], false);
    }
    this._msePump();
  };

  LivePlayer.prototype._handleH264JSON = function (f) {
    if (!f || !f.init || !f.init.data_b64) return;
    if (this.tInit === null) { this.tInit = performance.now(); this._emit(); }
    var stream = f.init.stream || 0;
    if (stream !== this.curStream) {
      this.curStream = stream;
      this.mime = f.init.mime || 'video/mp4; codecs="' + (f.init.codec || "avc1.42E01E") + '"';
      this._mseResetSB();
      this.sinceSeq = -1;
      this.seekDone = false;
      this._mseAppend(b64ToU8(f.init.data_b64), true);
    }
    var segs = f.segments || f.segs || [];
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (s.seq > this.sinceSeq) {
        if (this.tMedia === null) { this.tMedia = performance.now(); this._emit(); }
        this.sinceSeq = s.seq;
        this._mseAppend(b64ToU8(s.data_b64), false);
      }
    }
    this._msePump();
  };

  /* ---------- WebRTC Background Upgrade (Zero-penalty when UDP blocked) ---------- */
  LivePlayer.prototype._probeWebRTCUpgrade = function (aId, tok) {
    var self = this;
    var pc;
    try {
      pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    } catch (e) { return; }
    this.rtcProbePC = pc;
    pc.addTransceiver("video", { direction: "recvonly" });

    var probeVideo = document.createElement("video");
    probeVideo.muted = true;
    probeVideo.playsInline = true;
    probeVideo.autoplay = true;
    this.rtcProbeVideo = probeVideo;

    var cleaned = false;
    var abortProbe = function () {
      if (cleaned) return;
      cleaned = true;
      if (self.rtcProbePC === pc) self._closeProbeRTC();
      else { try { pc.close(); } catch (e) {} }
    };
    // Hard 4.5s cap: if UDP is blocked, silently drop probe without disturbing MSE
    var probeTimeout = setTimeout(abortProbe, 4500);

    pc.ontrack = function (ev) {
      if (self.stopped || tok !== self.tokenGen || self.rtcProbePC !== pc) { abortProbe(); return; }
      try {
        if (ev.receiver) {
          if ("playoutDelayHint" in ev.receiver) ev.receiver.playoutDelayHint = 0;
          if ("jitterBufferTarget" in ev.receiver) ev.receiver.jitterBufferTarget = 0;
        }
      } catch (e) {}
      var stream = (ev.streams && ev.streams[0]) || new MediaStream([ev.track]);
      probeVideo.srcObject = stream;
      try { var pp = probeVideo.play(); if (pp && pp.catch) pp.catch(function () {}); } catch (e) {}
      var checkDecoded = setInterval(function () {
        if (cleaned || self.stopped || tok !== self.tokenGen) { clearInterval(checkDecoded); return; }
        if (probeVideo.videoWidth > 0) {
          clearInterval(checkDecoded);
          clearTimeout(probeTimeout);
          cleaned = true;
          // Seamless swap: WebRTC has real decoded frames -> promote to visible <video>
          self.rtcProbePC = null;
          self.rtcProbeVideo = null;
          try { probeVideo.pause(); probeVideo.srcObject = null; } catch (e) {}
          self._closeWS();
          self._closeMSE();
          self.rtcPC = pc;
          self.proto = "WebRTC";
          var v = self._ensureVideo();
          v.removeAttribute("src");
          v.srcObject = stream;
          var p = v.play();
          if (p && p.then) p.then(function () { self._markFirstFrame(); }).catch(function () { self._showOverlay("", true); });
          self._attachRtcWatchdog(aId, tok, pc);
          self._emit();
        }
      }, 150);
    };

    pc.onconnectionstatechange = function () {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") abortProbe();
    };

    pc.createOffer().then(function (offer) {
      return pc.setLocalDescription(offer);
    }).then(function () {
      return new Promise(function (res) {
        if (pc.iceGatheringState === "complete") return res();
        var done = false;
        pc.onicegatheringstatechange = function () {
          if (!done && pc.iceGatheringState === "complete") { done = true; res(); }
        };
        setTimeout(function () { if (!done) { done = true; res(); } }, 600);
      });
    }).then(function () {
      if (cleaned || self.stopped || tok !== self.tokenGen) throw new Error("aborted");
      return api("/admin/webrtc/offer", { method: "POST", json: { agent_id: aId, sdp: pc.localDescription.sdp } });
    }).then(function (j) {
      if (cleaned || self.stopped || tok !== self.tokenGen || !j || !j.sdp) throw new Error("no answer");
      return pc.setRemoteDescription({ type: "answer", sdp: j.sdp });
    }).catch(abortProbe);
  };

  /* ---------- Direct WebRTC Mode (Explicit RTC button) ---------- */
  LivePlayer.prototype._startWebRTCDirect = function (aId, tok) {
    if (typeof RTCPeerConnection === "undefined") { this._startMSE(aId, tok); return; }
    this.proto = "WebRTC";
    this._emit();
    var self = this;
    var v = this._ensureVideo();
    var pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    this.rtcPC = pc;
    this._attachRtcWatchdog(aId, tok, pc);
    pc.addTransceiver("video", { direction: "recvonly" });

    pc.ontrack = function (ev) {
      if (self.stopped || tok !== self.tokenGen || self.rtcPC !== pc) return;
      try {
        if (ev.receiver) {
          if ("playoutDelayHint" in ev.receiver) ev.receiver.playoutDelayHint = 0;
          if ("jitterBufferTarget" in ev.receiver) ev.receiver.jitterBufferTarget = 0;
        }
      } catch (e) {}
      if (self.tMedia === null) { self.tMedia = performance.now(); self.stage = t("stage.decode"); self._emit(); }
      var stream = (ev.streams && ev.streams[0]) || new MediaStream([ev.track]);
      v.srcObject = stream;
      var p = v.play();
      if (p && p.then) p.then(function () { if (v.videoWidth) self._markFirstFrame(); })
        .catch(function () { self._showOverlay("", true); });
      // Faster fallback than legacy 8s: 4.5s without decoded frame -> MSE
      setTimeout(function () {
        if (self.stopped || tok !== self.tokenGen || self.rtcPC !== pc) return;
        if (!v.videoWidth) self._rtcFallback(aId, tok, pc);
      }, 4500);
    };
    pc.onconnectionstatechange = function () {
      if (pc.connectionState === "failed") self._rtcFallback(aId, tok, pc);
    };

    pc.createOffer().then(function (offer) {
      return pc.setLocalDescription(offer);
    }).then(function () {
      return new Promise(function (res) {
        if (pc.iceGatheringState === "complete") return res();
        var done = false;
        pc.onicegatheringstatechange = function () {
          if (!done && pc.iceGatheringState === "complete") { done = true; res(); }
        };
        setTimeout(function () { if (!done) { done = true; res(); } }, 600);
      });
    }).then(function () {
      return api("/admin/webrtc/offer", { method: "POST", json: { agent_id: aId, sdp: pc.localDescription.sdp } });
    }).then(function (j) {
      if (!j || !j.sdp) throw new Error("no answer");
      return pc.setRemoteDescription({ type: "answer", sdp: j.sdp });
    }).catch(function () { self._rtcFallback(aId, tok, pc); });
  };

  LivePlayer.prototype._attachRtcWatchdog = function (aId, tok, pc) {
    if (this.rtcWatchdog) clearInterval(this.rtcWatchdog);
    var self = this;
    var startAt = Date.now();
    var lastPos = -1, lastPosAt = startAt;
    this.rtcWatchdog = setInterval(function () {
      if (self.stopped || tok !== self.tokenGen || self.rtcPC !== pc) {
        clearInterval(self.rtcWatchdog);
        return;
      }
      self._kickStream(false, tok);
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        self._rtcFallback(aId, tok, pc);
        return;
      }
      if (!self.video || !self.video.srcObject) {
        if (Date.now() - startAt > 4500) self._rtcFallback(aId, tok, pc);
        return;
      }
      if (self.video.videoWidth && self.tFrame === null) self._markFirstFrame();
      var pos = self.video.currentTime;
      if (pos !== lastPos) { lastPos = pos; lastPosAt = Date.now(); return; }
      if (!self.video.paused && Date.now() - lastPosAt > 10000) {
        self._rtcFallback(aId, tok, pc);
      }
    }, 1000);
  };

  LivePlayer.prototype._rtcFallback = function (aId, tok, pc) {
    if (this.rtcPC !== pc) return;
    if (this.rtcWatchdog) { clearInterval(this.rtcWatchdog); this.rtcWatchdog = null; }
    try { pc.close(); } catch (e) {}
    this.rtcPC = null;
    if (this.video) this.video.srcObject = null;
    if (!this.stopped && tok === this.tokenGen) {
      this._startMSE(aId, tok);
    }
  };

  /* ---------- Legacy JPEG fallback ---------- */
  LivePlayer.prototype._fetchJPEG = function (aId, tok) {
    if (this.stopped || tok !== this.tokenGen) return;
    this.proto = "JPEG";
    this._emit();
    var self = this;
    var url = "/admin/stream?agent_id=" + encodeURIComponent(aId) + "&wait_sec=15";
    if (typeof this._lastJpegFrame === "number" && this._lastJpegFrame >= 0) {
      url += "&since_seq=" + this._lastJpegFrame;
    }
    var ac = (typeof AbortController !== "undefined") ? new AbortController() : null;
    this._jpegAbort = ac;
    fetch(url, { headers: token ? { "X-Auth-Token": token } : {}, signal: ac ? ac.signal : undefined }).then(function (r) {
      if (r.status === 401) { showLogin(true); throw new Error("unauthorized"); }
      if (self.stopped || tok !== self.tokenGen) return;
      if (r.status === 204) { setTimeout(function () { self._fetchJPEG(aId, tok); }, 100); return; }
      return r.json().then(function (f) {
        if (self.stopped || tok !== self.tokenGen) return;
        if (f && f.data_b64) {
          var cur = (typeof f.frame === "number") ? f.frame : -1;
          if (!self._lastJpegImg || cur !== self._lastJpegFrame) {
            self.el.innerHTML = '<img class="live-img" src="data:' + (f.mime || "image/jpeg") + ';base64,' + f.data_b64 + '">';
            self.video = null;
            self._lastJpegImg = true;
            self._lastJpegFrame = cur;
            if (self.tFrame === null) { self.tFrame = performance.now(); self._emit(); }
          }
          setConn(true);
        }
        setTimeout(function () { self._fetchJPEG(aId, tok); }, 0);
      });
    }).catch(function (e) {
      if (e && e.name === "AbortError") return;
      if (!self.stopped && tok === self.tokenGen) setTimeout(function () { self._fetchJPEG(aId, tok); }, 500);
    });
  };

  /* =========================================================================
   * Seat Aggregation (/tools/winhips_clients.json + /admin/agents + /admin/stores)
   * ========================================================================= */
  function subnet24(ip) {
    if (!ip) return "";
    var p = String(ip).split(".");
    return p.length === 4 ? p[0] + "." + p[1] + "." + p[2] : "";
  }

  function normHost(s) {
    return String(s || "").toLowerCase().replace(/[^0-9a-z]/g, "");
  }

  function nonLoopback(ip) {
    var s = String(ip || "").trim();
    if (!s) return "";
    // Strip optional :port from IPv4:port
    if (s.indexOf(":") > 0 && s.indexOf("]") < 0 && s.split(":").length === 2) {
      s = s.split(":")[0];
    }
    if (/^(127\.|0\.0\.0\.0$|::1$|localhost$)/i.test(s)) return "";
    return s;
  }

  function pickRealAddr(our, c, r) {
    var ourIps = (our && Array.isArray(our.ips)) ? our.ips : [];
    var cands = [
      our && our.remote_addr,
      ourIps[0],
      c && c.ip,
      c && c.lanip,
      r && r.remote_addr
    ];
    for (var i = 0; i < cands.length; i++) {
      var v = nonLoopback(cands[i]);
      if (v) return v;
    }
    return "";
  }

  function buildSeats() {
    var byId = {};
    roster.forEach(function (a) { if (a && a.id) byId[a.id] = a; });

    // Index our real seat agents (agent-*) by (exactIP|normHost) and (subnet24|normHost)
    // so broker onpxe-* rows only inherit metadata from the SAME store/PC (prevents
    // cross-store collisions like hub PC020 222.102.218.20 overwriting PC-020 183.108.232.160).
    var ourByIpNorm = {};
    var ourByNetNorm = {};
    var ourList = [];
    var scoreOur = function (x) {
      return (x.online ? 16 : 0) +
        (x.game_active ? 8 : 0) +
        (nonLoopback(x.remote_addr) ? 4 : 0) +
        (x.game_profile ? 2 : 0) +
        (x.store_name ? 1 : 0);
    };
    var putBest = function (map, key, a) {
      if (!key) return;
      var prev = map[key];
      if (!prev) { map[key] = a; return; }
      var sa = scoreOur(a), sp = scoreOur(prev);
      if (sa > sp || (sa === sp && String(a.last_seen || "") > String(prev.last_seen || ""))) {
        map[key] = a;
      }
    };
    roster.forEach(function (a) {
      if (!a || !a.id || !a.hostname || String(a.id).indexOf("agent-") !== 0) return;
      ourList.push(a);
      var nh = normHost(a.hostname);
      var candIps = [];
      var ra = nonLoopback(a.remote_addr);
      if (ra) candIps.push(ra);
      if (Array.isArray(a.ips)) {
        a.ips.forEach(function (ip) {
          var v = nonLoopback(ip);
          if (v) candIps.push(v);
        });
      }
      candIps.forEach(function (ip) {
        putBest(ourByIpNorm, ip + "|" + nh, a);
        var net = subnet24(ip);
        if (net) putBest(ourByNetNorm, net + "|" + nh, a);
      });
    });

    // Subnet -> store_name map from /admin/stores for seats without direct store_name
    var storeByNet = {};
    storesList.forEach(function (s) {
      if (!s || !s.name) return;
      var k = subnet24(s.server) || (s.subnet ? String(s.subnet) : "");
      if (k) storeByNet[k] = s.name;
    });

    var merged = [];
    var matchedOurIds = {};

    winhipsClients.forEach(function (c) {
      if (!c.pcname || c.streamable === false) return;
      var id = c.agent_id || ("onpxe-" + c.pcname);
      var r = byId[id] || null;
      var rfbFailed = !!(c.rfb && c.rfb.status === "fail");
      var hidden = ((!r || !r.online) && !(our && our.online)) || rfbFailed;
      if (hidden && id !== selectedId) return;

      var nh = normHost(c.pcname);
      var cip = nonLoopback(c.ip);
      var clan = nonLoopback(c.lanip);
      var our = (cip && ourByIpNorm[cip + "|" + nh]) ||
        (clan && ourByIpNorm[clan + "|" + nh]) ||
        (cip && subnet24(cip) && ourByNetNorm[subnet24(cip) + "|" + nh]) ||
        (clan && subnet24(clan) && ourByNetNorm[subnet24(clan) + "|" + nh]) ||
        null;
      if (our && our.id) matchedOurIds[our.id] = true;

      var ourOnline = !!(our && our.online);
      var ourGameId = ourOnline ? String(our.game_id || "") : "";
      var gameKey = ourGameId.toLowerCase();
      var ourBlackout = !!(ourOnline && our.game_active && BLACKOUT_GAMES[gameKey]);
      // 한게임 필터: 우리 agent(agent-*)가 없는 onpxe 좌석도 winhips 가 알려준
      // gamenames/gamelist 로 한게임 여부를 판정한다 (없으면 한게임만 필터가 0이 된다).
      var ourGameOk = !!(ourOnline && our.game_active && CARD_GAMES[gameKey]);
      var hgBroker = !ourGameOk && /한게임|hangame/i.test(String(c.gamenames || "") + " " + String(c.gamelist || ""));
      var ourActive = ourGameOk || hgBroker;
      // card filter fail-open: 초록(game_active)이 아니어도 놓칠 수 있는 근거가 있는 좌석은 후보로 남긴다
      var suspect = "";
      if (!ourActive) {
        if (ourOnline && our.game_active && ourGameId) {
          suspect = "id:" + ourGameId;
          unknownGameIdSeen(ourGameId, c.pcname);
        } else if (ourOnline && our.game_title) {
          suspect = "title:" + our.game_title;
        } else if (!ourOnline && hangameSetInList(c.gamelist)) {
          suspect = "gamelist:" + String(c.gamelist || "").trim();
        }
      }
      // Prefer real agent-* IP over broker 127.0.0.1!
      var addr = pickRealAddr(our, c, r);
      var ips = (our && Array.isArray(our.ips) && our.ips.length)
        ? our.ips.slice()
        : (nonLoopback(c.lanip) ? [nonLoopback(c.lanip)] : []);
      var storeName = (our && our.store_name) || (r && r.store_name) ||
        storeByNet[subnet24(addr)] || (ips[0] && storeByNet[subnet24(ips[0])]) || "(미상)";

      merged.push({
        id: id,
        our_agent_id: (our && our.id) || "",
        hostname: (our && our.hostname) || c.pcname,
        username: (our && our.username) || (r && r.username) || "-",
        remote_addr: addr,
        ips: ips,
        mac: c.mac || "",
        os: (our && our.os) || (r && r.os) || "-",
        arch: (our && our.arch) || (r && r.arch) || "",
        pid: (our && our.pid) || (r && r.pid) || 0,
        version: (our && our.version) || (r && r.version) || "-",
        last_seen: (our && our.last_seen) || (r && r.last_seen) || "",
        store_name: storeName,
        store_family: (our && our.store_family) || (r && r.store_family) || "",
        game_key: ourActive ? (gameKey || "hangame") : "",
        game_id: ourGameId || c.gamenames || "",
        game_title: (ourOnline && our.game_title) || "",
        game_pid: (ourOnline && our.game_pid) || 0,
        game_active: ourActive,
        online: !!(r && r.online) || ourOnline,
        hangame: ourActive,
        streamable: !!(r && r.online) || ourOnline,
        stream_kind: ourBlackout ? "jpeg" : ((r && r.online) ? "h264" : (ourOnline ? "jpeg" : "")),
        rfb_status: c.rfb ? c.rfb.status : "untested",
        _suspect: suspect
      });
    });

    // Include online real agents (agent-*) that are NOT present in WinHips broker so
    // their real IP/game/host info is never silently dropped from the dashboard.
    ourList.forEach(function (our) {
      if (!our || !our.online || matchedOurIds[our.id]) return;
      var ourGameId = String(our.game_id || "");
      var gameKey = ourGameId.toLowerCase();
      var ourActive = !!(our.game_active && CARD_GAMES[gameKey]);
      var suspect = "";
      if (!ourActive) {
        if (our.game_active && ourGameId) {
          suspect = "id:" + ourGameId;
          unknownGameIdSeen(ourGameId, our.hostname);
        } else if (our.game_title) {
          suspect = "title:" + our.game_title;
        }
      }
      var addr = pickRealAddr(our, null, null);
      var ips = (Array.isArray(our.ips) && our.ips.length) ? our.ips.slice() : [];
      var storeName = our.store_name || storeByNet[subnet24(addr)] || (ips[0] && storeByNet[subnet24(ips[0])]) || "(미상)";
      merged.push({
        id: our.id,
        our_agent_id: our.id,
        hostname: our.hostname || our.id,
        username: our.username || "-",
        remote_addr: addr,
        ips: ips,
        mac: "",
        os: our.os || "-",
        arch: our.arch || "",
        pid: our.pid || 0,
        version: our.version || "-",
        last_seen: our.last_seen || "",
        store_name: storeName,
        store_family: our.store_family || "",
        game_key: ourActive ? gameKey : "",
        game_id: ourGameId,
        game_title: our.game_title || "",
        game_pid: our.game_pid || 0,
        game_active: ourActive,
        online: true,
        hangame: ourActive,
        streamable: true,
        stream_kind: "jpeg",
        rfb_status: "agent-jpeg",
        _suspect: suspect
      });
    });

    merged.sort(function (x, y) {
      if (x.game_active !== y.game_active) return x.game_active ? -1 : 1;
      if (x.streamable !== y.streamable) return x.streamable ? -1 : 1;
      return (x.hostname || x.id || "").localeCompare(y.hostname || y.id || "", undefined, { numeric: true });
    });

    lastMergedSeats = merged;
    seatById = {};
    merged.forEach(function (s) { seatById[s.id] = s; });
    return merged;
  }

  function renderStoreSelect() {
    var sel = document.getElementById("store-filter");
    if (!sel) return;
    var counts = {};
    lastMergedSeats.forEach(function (s) {
      counts[s.store_name] = (counts[s.store_name] || 0) + 1;
    });
    storesList.forEach(function (st) {
      if (st && st.name && !(st.name in counts)) counts[st.name] = 0;
    });
    var names = Object.keys(counts).sort(function (a, b) {
      if (a === "(미상)") return 1;
      if (b === "(미상)") return -1;
      return (counts[b] - counts[a]) || a.localeCompare(b);
    });
    var sig = names.map(function (n) { return n + ":" + counts[n]; }).join("|") + "|" + lang;
    if (sel.dataset.sig === sig) return;
    sel.dataset.sig = sig;
    var cur = selectedStore;
    sel.innerHTML = '<option value="">' + t("filter.allstores") + " (" + lastMergedSeats.length + ")</option>";
    names.forEach(function (n) {
      var opt = document.createElement("option");
      opt.value = n;
      opt.textContent = n + " (" + counts[n] + ")";
      if (n === cur) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function renderGameChips(allSeats) {
    var wrap = document.getElementById("game-chips");
    if (!wrap) return;
    var counts = {};
    var totalCard = 0;
    allSeats.forEach(function (s) {
      if (s.game_key) {
        counts[s.game_key] = (counts[s.game_key] || 0) + 1;
        totalCard++;
      }
    });
    var keys = Object.keys(CARD_GAMES);
    var html = '<button class="game-chip' + (selectedGame === "" ? " active" : "") + '" data-game="">' +
      t("filter.allgames") + " " + totalCard + "</button>";
    keys.forEach(function (k) {
      var c = counts[k] || 0;
      if (c === 0 && selectedGame !== k) return;
      html += '<button class="game-chip' + (selectedGame === k ? " active" : "") + '" data-game="' + k + '">' +
        CARD_GAMES[k] + " " + c + "</button>";
    });
    if (wrap.dataset.html !== html) {
      wrap.dataset.html = html;
      wrap.innerHTML = html;
    }
  }

  function renderAgents() {
    var list = document.getElementById("dev-list");
    var q = (document.getElementById("dev-search").value || "").toLowerCase().trim();
    var oc = document.getElementById("only-card");
    var cardOnly = !!(oc && oc.checked);

    var all = buildSeats();
    var onlineN = all.filter(function (a) { return a.online; }).length;
    var cardN = all.filter(function (a) { return a.game_key === "hangame"; }).length;

    document.getElementById("sum-total").textContent = (lang === "ko" ? "전체 " : "全部 ") + all.length;
    document.getElementById("sum-online").textContent = (lang === "ko" ? "온라인 " : "在线 ") + onlineN;
    document.getElementById("sum-card").textContent = (lang === "ko" ? "한게임 " : "牌类 ") + cardN;
    document.getElementById("st-online").textContent = onlineN + " / " + all.length;

    renderStoreSelect();
    renderGameChips(all);

    var shown = all.slice();
    if (selectedStore) {
      shown = shown.filter(function (a) { return a.store_name === selectedStore; });
    }
    if (cardOnly) {
      // 뷰어에는 한게임만: 게임 배지가 한게임(game_key === "hangame")인 좌석만 표시
      shown = shown.filter(function (a) { return a.game_key === "hangame"; });
    }
    if (selectedGame) {
      shown = shown.filter(function (a) { return a.game_key === selectedGame; });
    }
    if (q) {
      shown = shown.filter(function (a) {
        var ipBlob = (a.ips || []).join(" ").toLowerCase();
        return (a.hostname || "").toLowerCase().indexOf(q) >= 0 ||
          (a.remote_addr || "").toLowerCase().indexOf(q) >= 0 ||
          ipBlob.indexOf(q) >= 0 ||
          (a.username || "").toLowerCase().indexOf(q) >= 0 ||
          (a.our_agent_id || "").toLowerCase().indexOf(q) >= 0 ||
          (a.store_name || "").toLowerCase().indexOf(q) >= 0;
      });
    }

    document.getElementById("dev-count").textContent = shown.length;

    if (selectedId && seatById[selectedId]) {
      updateInfo(seatById[selectedId]);
    }

    if (!shown.length) {
      devRows = {}; devRowsSig = {}; devRowsOrder = "";
      if (cardOnly && all.length > 0) {
        list.innerHTML = '<div class="dev-empty"><div>' + t("empty.card") + '</div>' +
          '<button id="btn-show-all-seats">' + t("empty.showall") + ' (' + all.length + ')</button></div>';
        var btn = document.getElementById("btn-show-all-seats");
        if (btn) btn.onclick = function () { oc.checked = false; selectedGame = ""; renderAgents(); };
      } else {
        list.innerHTML = '<div class="dev-empty"><div>' + t("empty.none") + '</div></div>';
      }
      return;
    }

    var orderKey = shown.map(function (a) { return a.id; }).join("\n");
    if (orderKey !== devRowsOrder) {
      list.innerHTML = "";
      devRows = {}; devRowsSig = {};
      devRowsOrder = orderKey;
    }

    var multiSet = {};
    multiSlots.forEach(function (sl) { if (sl && sl.agentId) multiSet[sl.agentId] = true; });

    shown.forEach(function (a) {
      var dotCls = !a.online ? "offline" : (!a.streamable ? "nosig" : (a.game_active ? "online" : "idle"));
      var nameText = a.hostname || a.id;
      var gameLabel = a.game_key ? CARD_GAMES[a.game_key] : "";
      var ipShow = a.remote_addr || (a.ips && a.ips[0]) || "-";
      var subText = ipShow + (a.store_name && a.store_name !== "(미상)" ? " · " + a.store_name : "");
      if (cardOnly && a._suspect) subText += " · cand(" + a._suspect + ")";
      var active = a.id === selectedId;
      var inMulti = !!multiSet[a.id];
      var sig = dotCls + "|" + nameText + "|" + gameLabel + "|" + subText + "|" +
        (active ? "1" : "0") + "|" + (inMulti ? "1" : "0") + "|" + (a.streamable ? "1" : "0");

      var row = devRows[a.id];
      if (!row) {
        row = document.createElement("div");
        row.dataset.id = a.id;
        list.appendChild(row);
        devRows[a.id] = row;
      }
      if (devRowsSig[a.id] !== sig) {
        row.className = "dev-item" + (active ? " active" : "");
        row.innerHTML =
          '<div class="dev-dot ' + dotCls + '"></div>' +
          '<div class="dev-info">' +
            '<div class="dev-top">' +
              '<span class="dev-name"></span>' +
              (gameLabel ? '<span class="dev-badge game">' + gameLabel + '</span>' : '') +
              (cardOnly && a._suspect ? '<span class="dev-badge novnc">CAND</span>' : '') +
              (!a.streamable ? '<span class="dev-badge novnc">NO-VNC</span>' : '') +
              (inMulti ? '<span class="dev-badge live">2×2</span>' : '') +
            '</div>' +
            '<div class="dev-ip"></div>' +
          '</div>';
        row.querySelector(".dev-name").textContent = nameText;
        row.querySelector(".dev-ip").textContent = subText;
        devRowsSig[a.id] = sig;
      }
    });
  }

  function updateInfo(a) {
    if (!a) return;
    document.getElementById("info-host").textContent = a.hostname || a.id;
    document.getElementById("info-store").textContent = a.store_name || "-";
    document.getElementById("info-addr").textContent = a.remote_addr || "-";
    document.getElementById("info-ips").textContent = (a.ips && a.ips.length) ? a.ips.join(", ") : "-";
    document.getElementById("info-user").textContent = a.username || "-";
    document.getElementById("info-os").textContent = ((a.os || "-") + " " + (a.arch || "")).trim();
    document.getElementById("info-ver-pid").textContent = (a.version || "-") + (a.pid ? " · PID " + a.pid : "");
    var st = document.getElementById("info-state");
    st.textContent = a.online ? t("state.online") : t("state.offline");
    st.style.color = a.online ? "#22c55e" : "#64748b";
    document.getElementById("info-agent-id").textContent = a.our_agent_id || "-";
    document.getElementById("info-id").textContent = a.streamable ? a.id : "-";
    var gText = a.game_key ? (a.game_key === "hangame" ? "(?)" : CARD_GAMES[a.game_key] + " (" + a.game_id + ")") : (a.game_id || "-");
    if (a.game_pid) gText += " #" + a.game_pid;
    document.getElementById("info-game").textContent = gText;
    document.getElementById("info-last").textContent = a.last_seen ? String(a.last_seen).replace("T", " ").slice(0, 19) : "-";
    document.getElementById("info-rfb").textContent = a.rfb_status || "-";
    var feedSel = document.getElementById("info-feed-select");
    if (feedSel) feedSel.value = getFeedOverride(a.id);
  }

  function updateHUD(m) {
    var seat = m && m.agentId ? seatById[m.agentId] : null;
    var hudSeatTxt = (seat && seat.hostname) || (m && m.agentId) || "-";
    if (seat && seat.store_name && seat.store_name !== "(미상)") hudSeatTxt += " · " + seat.store_name;
    document.getElementById("hud-seat").textContent = hudSeatTxt;

    var pEl = document.getElementById("hud-proto");
    if (m && m.proto && m.proto !== "-") {
      pEl.textContent = m.proto;
      pEl.className = "hud-pill " + m.proto.toLowerCase();
      pEl.classList.remove("hidden");
    } else {
      pEl.classList.add("hidden");
    }

    document.getElementById("hud-res").textContent = (m && m.width) ? (m.width + "×" + m.height) : "-";
    document.getElementById("hud-fps").textContent = (m && m.fps) ? (m.fps + " fps") : "-";
    document.getElementById("hud-ttff").textContent = (m && m.ttffMs !== null) ? ("TTFF " + m.ttffMs + "ms") : "-";

    document.getElementById("diag-proto").textContent = (m && m.proto) || "-";
    document.getElementById("diag-cmd").textContent = (m && m.cmdMs !== null) ? (m.cmdMs + " ms") : "-";
    document.getElementById("diag-init").textContent = (m && m.initMs !== null) ? (m.initMs + " ms") : "-";
    document.getElementById("diag-media").textContent = (m && m.mediaMs !== null) ? (m.mediaMs + " ms") : "-";
    document.getElementById("diag-ttff").textContent = (m && m.ttffMs !== null) ? (m.ttffMs + " ms") : "-";

    document.getElementById("st-ver").textContent = m && m.proto !== "-"
      ? m.proto + (m.ttffMs !== null ? " · " + m.ttffMs + "ms" : "")
      : "-";
  }

  var toastTimer = null;
  function showToast(msg) {
    var el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg || "";
    el.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add("hidden"); }, 1400);
  }

  function copyText(text) {
    var v = String(text === undefined || text === null ? "" : text);
    if (!v || v === "-") return;
    if (typeof navigator === "undefined" || !navigator.clipboard || typeof navigator.clipboard.writeText !== "function") return;
    var p = navigator.clipboard.writeText(v);
    if (p && typeof p.then === "function") {
      p.then(function () { showToast("복사됨"); }).catch(function (e) { return e; });
    } else {
      showToast("복사됨");
    }
  }

  function currentMainFrameSource() {
    if (mainPlayer && mainPlayer.video && mainPlayer.video.videoWidth && mainPlayer.video.videoHeight) {
      return mainPlayer.video;
    }
    var img = document.querySelector("#live-screen img.live-img");
    if (img && img.naturalWidth && img.naturalHeight) return img;
    return null;
  }

  function copyMainFrame() {
    var src = currentMainFrameSource();
    if (!src) return;
    var w = src.videoWidth || src.naturalWidth || 0;
    var h = src.videoHeight || src.naturalHeight || 0;
    if (!w || !h) return;
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    var ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(src, 0, 0, w, h);
    if (typeof c.toBlob !== "function") return;
    c.toBlob(function (blob) {
      if (!blob) return;
      if (typeof navigator === "undefined" || !navigator.clipboard || typeof navigator.clipboard.write !== "function") return;
      if (typeof ClipboardItem === "undefined") return;
      var p = navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      if (p && typeof p.then === "function") {
        p.then(function () { showToast("복사됨"); }).catch(function (e) { return e; });
      } else {
        showToast("복사됨");
      }
    }, "image/png");
  }

  function feedOverrideKey(seatId) {
    return "docviewer.feed." + seatId;
  }

  function getFeedOverride(seatId) {
    if (!seatId) return "auto";
    try {
      var v = localStorage.getItem(feedOverrideKey(seatId));
      if (v === "auto" || v === "jpeg" || v === "h264") return v;
    } catch (e) {
      return "auto";
    }
    return "auto";
  }

  function setFeedOverride(seatId, v) {
    if (!seatId) return;
    if (v !== "auto" && v !== "jpeg" && v !== "h264") v = "auto";
    try {
      localStorage.setItem(feedOverrideKey(seatId), v);
    } catch (e) {
      return;
    }
  }

  function resolveStreamKind(seat) {
    if (!seat) return "";
    var ov = getFeedOverride(seat.id);
    if (ov === "jpeg" || ov === "h264") return ov;
    return seat.stream_kind || "";
  }

  function updateRoiButtons() {
    var group = document.getElementById("roi-group");
    if (!group) return;
    var cur = (mainPlayer && !mainPlayer.stopped && mainPlayer.roiMode) || "";
    group.querySelectorAll("button[data-roi]").forEach(function (b) {
      b.classList.toggle("active", !!cur && b.dataset.roi === cur);
    });
  }

  function restartMainWithRoi(roiMode) {
    if (!mainPlayer || !mainPlayer.agentId) return;
    var aid = mainPlayer.agentId;
    mainPlayer.stop(aid);
    mainPlayer.start(aid, "jpeg", true, roiMode);
    updateRoiButtons();
  }

  function cycleRoiMode() {
    if (!mainPlayer || !mainPlayer.agentId) return;
    var order = ["hand6", "game", "full"];
    var idx = order.indexOf(mainPlayer.roiMode);
    restartMainWithRoi(order[(idx + 1) % order.length]);
  }

  var miniMode = false;
  function toggleMiniMode() {
    miniMode = !miniMode;
    var sb = document.getElementById("sidebar");
    var rp = document.getElementById("right-panel");
    if (rp) rp.classList.toggle("collapsed", miniMode);
    if (sb) sb.style.display = miniMode ? "none" : "";
  }

  function selectDevice(a) {
    if (!a) return;
    selectedId = a.id;
    updateInfo(a);
    renderAgents();

    // On mobile, close drawer after selecting seat
    var sb = document.getElementById("sidebar");
    if (sb) sb.classList.remove("open");

    if (activeTab !== "screen") showTab("screen");

    if (!mainPlayer) {
      mainPlayer = new LivePlayer(document.getElementById("live-screen"), { onUpdate: updateHUD });
    }
    if (a.online && a.streamable) {
      mainPlayer.start(a.id, resolveStreamKind(a) === "jpeg" ? "jpeg" : streamMode, true);
    } else {
      mainPlayer.stop();
      var msg = (a.online && !a.streamable) ? t("screen.nobroker") : t("screen.connecting");
      document.getElementById("live-screen").innerHTML = '<div class="idle">' + msg + '</div>';
      updateHUD(null);
    }
    updateRoiButtons();
  }

  function stopAllStreams() {
    if (mainPlayer) mainPlayer.stop();
    multiSlots.forEach(function (sl) { if (sl && sl.player) sl.player.stop(); });
    multiSlots = [null, null, null, null];
  }

  window.addEventListener("pagehide", function () {
    if (!token) return;
    var ids = {};
    if (mainPlayer && !mainPlayer.stopped && mainPlayer.agentId) ids[mainPlayer.agentId] = true;
    multiSlots.forEach(function (sl) {
      if (sl && sl.player && !sl.player.stopped && sl.player.agentId) ids[sl.player.agentId] = true;
    });
    Object.keys(ids).forEach(function (id) {
      try {
        fetch("/admin/cmd", {
          method: "POST",
          keepalive: true,
          headers: { "Content-Type": "application/json", "X-Auth-Token": token },
          body: JSON.stringify({ agent_id: id, cmd_type: "stream_stop", payload: "{}" })
        }).catch(function () {});
      } catch (e) {}
    });
  });

  function updateFitBtn() {
    var b = document.getElementById("btn-fit");
    if (b) b.textContent = fitCover ? t("hud.fill") : t("hud.fit");
    var stage = document.getElementById("screen-stage");
    if (stage) stage.classList.toggle("fit-cover", fitCover);
  }

  function takeSnapshot() {
    if (!mainPlayer || !mainPlayer.video || !mainPlayer.video.videoWidth) return;
    var v = mainPlayer.video;
    var c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
    var a = document.createElement("a");
    var seat = seatById[selectedId];
    var nm = (seat && seat.hostname) || selectedId || "snap";
    a.download = nm + "_" + new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + ".png";
    a.href = c.toDataURL("image/png");
    a.click();
  }

  function toggleFullscreen() {
    var el = document.getElementById("screen-stage");
    if (!el) return;
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) el.requestFullscreen();
    } else {
      if (document.exitFullscreen) document.exitFullscreen();
    }
  }

  /* =========================================================================
   * Multiview 2x2
   * ========================================================================= */
  function assignMultiSlot(idx, agentId) {
    if (idx < 0 || idx >= 4) return;
    if (multiSlots[idx] && multiSlots[idx].player) {
      multiSlots[idx].player.stop();
    }
    if (!agentId) {
      multiSlots[idx] = null;
      renderMultiGrid();
      renderAgents();
      return;
    }
    multiSlots[idx] = { agentId: agentId, player: null };
    renderMultiGrid();
    renderAgents();
  }

  function addCurrentToMulti() {
    if (!selectedId) return;
    for (var i = 0; i < 4; i++) {
      if (multiSlots[i] && multiSlots[i].agentId === selectedId) {
        showTab("multi");
        return;
      }
    }
    var emptyIdx = -1;
    for (var j = 0; j < 4; j++) { if (!multiSlots[j]) { emptyIdx = j; break; } }
    if (emptyIdx < 0) emptyIdx = 3;
    assignMultiSlot(emptyIdx, selectedId);
    showTab("multi");
  }

  function autoFillMulti() {
    var cands = lastMergedSeats.filter(function (s) { return s.online && s.streamable; });
    for (var i = 0; i < 4; i++) {
      var id = cands[i] ? cands[i].id : null;
      if (multiSlots[i] && multiSlots[i].agentId === id) continue;
      if (multiSlots[i] && multiSlots[i].player) multiSlots[i].player.stop();
      multiSlots[i] = id ? { agentId: id, player: null } : null;
    }
    renderMultiGrid();
    renderAgents();
  }

  function clearMulti() {
    for (var i = 0; i < 4; i++) {
      if (multiSlots[i] && multiSlots[i].player) multiSlots[i].player.stop();
      multiSlots[i] = null;
    }
    renderMultiGrid();
    renderAgents();
  }

  function renderMultiGrid() {
    var grid = document.getElementById("multi-grid");
    if (!grid) return;
    var isVisible = (activeTab === "multi");

    for (var i = 0; i < 4; i++) {
      var tile = document.getElementById("multi-tile-" + i);
      if (!tile) {
        tile = document.createElement("div");
        tile.className = "multi-tile";
        tile.id = "multi-tile-" + i;
        tile.innerHTML =
          '<div class="multi-tile-hdr">' +
            '<span class="multi-tile-name" id="mt-name-' + i + '">-</span>' +
            '<button type="button" class="copy-btn" data-copy-tile="name" data-tile="' + i + '" title="좌석명 복사">⧉</button>' +
            '<button type="button" class="copy-btn" data-copy-tile="ip" data-tile="' + i + '" title="IP 복사">IP</button>' +
            '<span class="multi-tile-meta" id="mt-meta-' + i + '"></span>' +
            '<button class="hud-btn" data-expand="' + i + '">⤢</button>' +
            '<button class="hud-btn" data-remove="' + i + '">×</button>' +
          '</div>' +
          '<div class="multi-tile-body" id="mt-body-' + i + '"></div>';
        grid.appendChild(tile);
      }
      var sl = multiSlots[i];
      var nameEl = document.getElementById("mt-name-" + i);
      var metaEl = document.getElementById("mt-meta-" + i);
      var bodyEl = document.getElementById("mt-body-" + i);

      if (!sl) {
        nameEl.textContent = "#" + (i + 1) + " —";
        metaEl.textContent = "";
        var onlineSeats = lastMergedSeats.filter(function (s) { return s.online && s.streamable; });
        var selSig = lang + "|" + onlineSeats.map(function (s) { return s.id + ":" + (s.game_key || ""); }).join(",");
        if (bodyEl.dataset.sig !== selSig) {
          bodyEl.dataset.sig = selSig;
          var selOpts = '<option value="">' + t("multi.empty") + '</option>';
          onlineSeats.forEach(function (s) {
            var gl = s.game_key ? " [" + CARD_GAMES[s.game_key] + "]" : "";
            var ssn = (s.store_name && s.store_name !== "(미상)") ? " · " + s.store_name : "";
            selOpts += '<option value="' + s.id + '">' + (s.hostname || s.id) + ssn + gl + '</option>';
          });
          bodyEl.innerHTML = '<div class="multi-tile-empty"><select class="multi-tile-select" data-slot="' + i + '">' + selOpts + '</select></div>';
        }
      } else {
        bodyEl.dataset.sig = "";
        var seat = seatById[sl.agentId];
        var gl2 = (seat && seat.game_key) ? " · " + CARD_GAMES[seat.game_key] : "";
        var sn2 = (seat && seat.store_name && seat.store_name !== "(미상)") ? " · " + seat.store_name : "";
        nameEl.textContent = ((seat && seat.hostname) || sl.agentId) + sn2 + gl2;
        if (isVisible && !sl.player) {
          (function (slotIdx, slotObj, bEl, mEl) {
            slotObj.player = new LivePlayer(bEl, {
              noWebRTCUpgrade: true, // keep multiview lightweight via MSE-WS
              onUpdate: function (m) {
                if (!m) return;
                mEl.textContent = (m.proto !== "-" ? m.proto : "") +
                  (m.fps ? " " + m.fps + "fps" : "") +
                  (m.ttffMs !== null ? " " + m.ttffMs + "ms" : "");
              }
            });
            slotObj.player.start(slotObj.agentId, resolveStreamKind(seat) === "jpeg" ? "jpeg" : "mse", true);
          })(i, sl, bodyEl, metaEl);
        }
      }
    }
  }

  function showTab(name) {
    activeTab = name;
    ["screen", "multi", "fleet"].forEach(function (tb) {
      var btn = document.getElementById("tab-" + tb);
      var pane = document.getElementById("pane-" + tb);
      if (btn) btn.classList.toggle("active", tb === name);
      if (pane) {
        pane.classList.toggle("active", tb === name);
        pane.classList.toggle("hidden", tb !== name);
      }
    });
    if (name === "multi") {
      if (mainPlayer) mainPlayer.stop();
      renderMultiGrid();
    } else if (name === "fleet") {
      if (mainPlayer) mainPlayer.stop();
      multiSlots.forEach(function (sl) {
        if (sl && sl.player) { sl.player.stop(); sl.player = null; }
      });
      refreshOurAgents();
      refreshStores();
      renderFleet();
    } else {
      // Stop multiview tiles when focusing single view to preserve encoder budget (max 8)
      multiSlots.forEach(function (sl) {
        if (sl && sl.player) { sl.player.stop(); sl.player = null; }
      });
      if (selectedId && seatById[selectedId] && seatById[selectedId].online && seatById[selectedId].streamable) {
        if (!mainPlayer) mainPlayer = new LivePlayer(document.getElementById("live-screen"), { onUpdate: updateHUD });
        mainPlayer.start(selectedId, resolveStreamKind(seatById[selectedId]) === "jpeg" ? "jpeg" : streamMode, true);
      }
    }
    updateRoiButtons();
  }

  /* =========================================================================
   * Fleet Tab — Store Summary & Our Agents (agent-*) View
   * ========================================================================= */
  function agentFleetSubnet(a) {
    if (!a) return "";
    var s = subnet24(nonLoopback(a.store_server));
    if (s) return s;
    s = subnet24(nonLoopback(a.remote_addr));
    if (s) return s;
    if (Array.isArray(a.ips)) {
      for (var i = 0; i < a.ips.length; i++) {
        s = subnet24(nonLoopback(a.ips[i]));
        if (s) return s;
      }
    }
    return "";
  }

  function mergeOnlineOurAgents(agentsArr) {
    if (!Array.isArray(agentsArr)) return;
    var onlineMap = {};
    agentsArr.forEach(function (a) {
      if (a && a.id && String(a.id).indexOf("agent-") === 0) {
        onlineMap[a.id] = a;
      }
    });
    var seen = {};
    ourAgentsAll = ourAgentsAll.map(function (prev) {
      if (!prev || !prev.id) return prev;
      seen[prev.id] = true;
      var live = onlineMap[prev.id];
      if (live) {
        return Object.assign({}, prev, live, { online: !!live.online });
      }
      if (prev.online) {
        return Object.assign({}, prev, {
          online: false,
          game_active: false,
          game_id: "",
          game_title: "",
          game_pid: 0
        });
      }
      return prev;
    });
    Object.keys(onlineMap).forEach(function (id) {
      if (!seen[id]) ourAgentsAll.push(Object.assign({}, onlineMap[id]));
    });
  }

  function refreshOurAgents() {
    if (!token) return Promise.resolve();
    return api("/admin/agents?prefix=agent-", { cache: "no-store" }).then(function (j) {
      ourAgentsAll = (j && j.agents) || [];
      ourAgentsLoaded = true;
      fleetLastSyncAt = Date.now();
      if (activeTab === "fleet") renderFleet();
    }).catch(function () {});
  }

  function buildFleetModel() {
    var storeMap = {};
    var subnetToKey = {};
    var ensureStore = function (key, seed) {
      if (!storeMap[key]) {
        storeMap[key] = {
          key: key,
          name: (seed && seed.name) || key,
          family: (seed && seed.family) || "",
          server: (seed && seed.server) || "",
          seq: (seed && seed.seq) || "",
          subnet: (seed && seed.subnet) || "",
          our_total: 0,
          our_online: 0,
          our_game: 0,
          broker_total: (seed && seed.broker_total) || 0,
          broker_online: (seed && seed.broker_online) || 0,
          seats_total: (seed && seed.seats_total) || 0,
          owner: (seed && seed.owner) || ""
        };
      } else if (seed) {
        var cur = storeMap[key];
        if (!cur.name && seed.name) cur.name = seed.name;
        if (!cur.family && seed.family) cur.family = seed.family;
        if (!cur.server && seed.server) cur.server = seed.server;
        if (!cur.seq && seed.seq) cur.seq = seed.seq;
        if (!cur.subnet && seed.subnet) cur.subnet = seed.subnet;
        if (!cur.owner && seed.owner) cur.owner = seed.owner;
      }
      return storeMap[key];
    };

    // Seed from server /admin/stores (retaining broker counts + metadata)
    storesList.forEach(function (st) {
      if (!st) return;
      var key = st.server || st.name || "";
      if (!key || st.name === "(미상)") return;
      var sub = st.subnet || subnet24(nonLoopback(st.server));
      var entry = ensureStore(key, {
        name: st.name || key,
        family: st.family || "",
        server: st.server || "",
        seq: st.seq || "",
        subnet: sub,
        broker_total: st.broker_total || 0,
        broker_online: st.broker_online || 0,
        owner: st.owner || ""
      });
      if (st.seats_total) entry.seats_total = st.seats_total;
      if (!ourAgentsLoaded) {
        entry.our_total = st.our_total || 0;
        entry.our_online = st.our_online || 0;
        entry.our_game = st.our_game || 0;
      }
      if (sub && !subnetToKey[sub]) subnetToKey[sub] = key;
    });

    // Pass 1 over ourAgentsAll: register explicit stores & subnet mappings
    ourAgentsAll.forEach(function (a) {
      if (!a) return;
      var key = a.store_server || a.store_name || "";
      if (!key) return;
      var sub = agentFleetSubnet(a);
      ensureStore(key, {
        name: a.store_name || a.store_server || key,
        family: a.store_family || "",
        server: a.store_server || "",
        seq: a.store_seq || "",
        subnet: sub
      });
      if (sub && !subnetToKey[sub]) subnetToKey[sub] = key;
    });

    // Pass 2 over ourAgentsAll: assign store label + compute counts
    var agentStoreName = {};
    var unknownEntry = null;
    ourAgentsAll.forEach(function (a) {
      if (!a) return;
      var key = a.store_server || a.store_name || "";
      var sub = agentFleetSubnet(a);
      var target = null;
      if (key) {
        target = storeMap[key] || ensureStore(key, { name: a.store_name || key, server: a.store_server || "", subnet: sub });
      } else if (sub && subnetToKey[sub]) {
        target = storeMap[subnetToKey[sub]];
      } else if (sub) {
        var netKey = "net:" + sub;
        target = ensureStore(netKey, { name: sub + ".0/24", subnet: sub });
      } else {
        if (!unknownEntry) {
          unknownEntry = {
            key: "__unknown__",
            name: "(미상)",
            family: "",
            server: "",
            seq: "",
            subnet: "",
            our_total: 0,
            our_online: 0,
            our_game: 0,
            broker_total: 0,
            broker_online: 0
          };
        }
        target = unknownEntry;
      }
      target.our_total++;
      if (a.online) {
        target.our_online++;
        if (a.game_active) target.our_game++;
      }
      agentStoreName[a.id] = target.name;
    });

    var stores = Object.keys(storeMap).map(function (k) { return storeMap[k]; });
    if (unknownEntry) stores.push(unknownEntry);
    // Server owner (24h peak-backed) wins; live counts fill the gap.
    stores.forEach(function (s) {
      if (s.owner) return;
      var owned = (s.our_online || 0) >= 2;
      var broker = (s.broker_total || 0) > 0;
      s.owner = (owned && broker) ? "both" : (owned ? "ours" : (broker ? "onpxe" : ""));
    });
    stores.sort(function (x, y) {
      var xu = x.name === "(미상)", yu = y.name === "(미상)";
      if (xu !== yu) return xu ? 1 : -1;
      var xa = (x.our_total || 0) >= 3, ya = (y.our_total || 0) >= 3;
      if (xa !== ya) return xa ? -1 : 1;
      return (y.our_online - x.our_online) ||
        (y.our_total - x.our_total) ||
        (y.broker_online - x.broker_online) ||
        String(x.name).localeCompare(String(y.name));
    });

    return { stores: stores, agentStoreName: agentStoreName };
  }

  function renderFleet() {
    var kpiEl = document.getElementById("fleet-kpis");
    var stBody = document.getElementById("fleet-store-body");
    var agBody = document.getElementById("fleet-agent-body");
    if (!kpiEl || !stBody || !agBody) return;

    var model = buildFleetModel();
    var stores = model.stores;
    var agentStoreName = model.agentStoreName;
    var knownStoreCount = stores.filter(function (s) { return s.name !== "(미상)"; }).length;
    var ourTotal = ourAgentsAll.length;
    var ourOnline = ourAgentsAll.filter(function (a) { return !!a.online; }).length;
    var ourOffline = Math.max(0, ourTotal - ourOnline);
    var ourGame = ourAgentsAll.filter(function (a) { return !!a.online && !!a.game_active; }).length;
    var brokerOnline = roster.filter(function (a) { return a && a.online && String(a.id).indexOf("onpxe-") === 0; }).length;

    var updEl = document.getElementById("fleet-updated");
    if (updEl) updEl.textContent = fleetLastSyncAt ? fmtHHMMSS(fleetLastSyncAt) : "-";

    kpiEl.innerHTML =
      '<div class="kpi-card"><span class="kpi-label">' + escHtml(t("fleet.kpi.stores")) + '</span><span class="kpi-val">' + knownStoreCount + '</span></div>' +
      '<div class="kpi-card"><span class="kpi-label">' + escHtml(t("fleet.kpi.ourtotal")) + '</span><span class="kpi-val">' + ourTotal + '</span></div>' +
      '<div class="kpi-card ok"><span class="kpi-label">' + escHtml(t("fleet.kpi.ouron")) + '</span><span class="kpi-val">' + ourOnline + '</span></div>' +
      '<div class="kpi-card off"><span class="kpi-label">' + escHtml(t("fleet.kpi.ouroff")) + '</span><span class="kpi-val">' + ourOffline + '</span></div>' +
      '<div class="kpi-card game"><span class="kpi-label">' + escHtml(t("fleet.kpi.game")) + '</span><span class="kpi-val">' + ourGame + '</span></div>' +
      '<div class="kpi-card broker"><span class="kpi-label">' + escHtml(t("fleet.kpi.broker")) + '</span><span class="kpi-val">' + brokerOnline + '</span></div>';

    var storeRows = stores.filter(function (s) {
      var acq = (s.our_total || 0) >= 3;
      if (fleetAcqFilter === "yes" && !acq) return false;
      if (fleetAcqFilter === "no" && acq) return false;
      if (fleetOwnFilter !== "all" && (s.owner || "") !== fleetOwnFilter) return false;
      return true;
    });
    var stCountEl = document.getElementById("fleet-store-count");
    if (stCountEl) stCountEl.textContent = storeRows.length;
    var clearBtn = document.getElementById("btn-fleet-clear-store");
    if (clearBtn) clearBtn.classList.toggle("hidden", !fleetSelectedStore);
    var activeStorePill = document.getElementById("fleet-active-store");
    if (activeStorePill) {
      activeStorePill.classList.toggle("hidden", !fleetSelectedStore);
      activeStorePill.textContent = fleetSelectedStore;
    }

    if (!storeRows.length) {
      stBody.innerHTML = '<tr><td colspan="10" class="fleet-empty-cell">' + escHtml(t("fleet.empty.stores")) + '</td></tr>';
    } else {
      stBody.innerHTML = storeRows.map(function (s, idx) {
        var srv = s.server || (s.subnet ? s.subnet + ".0/24" : "-");
        var denom = s.our_total || 0;  // 분모 = 확보좌석(한 번이라도 온라인한 우리 좌석)
        var pct = denom > 0 ? Math.round((s.our_online / denom) * 100) : 0;
        var selCls = (fleetSelectedStore === s.name) ? " selected" : "";
        var ownTxt = s.owner ? t("fleet.owner." + s.owner) : "-";
        var ownCls = s.owner ? (" owner-badge owner-" + s.owner) : "";
        var acqCell = denom >= 3
          ? '<span class="fleet-pill online">' + escHtml(t("fleet.acq.yes")) + '</span>'
          : '<span class="fleet-pill offline">' + escHtml(t("fleet.acq.no")) + '</span>';
        return '<tr class="fleet-row' + selCls + '" data-store="' + escHtml(s.name) + '">' +
          '<td class="mono">' + (idx + 1) + '</td>' +
          '<td class="fleet-name-cell">' + escHtml(s.name) + '</td>' +
          '<td>' + escHtml(s.family || "-") + '</td>' +
          '<td><span class="' + ownCls.trim() + '">' + escHtml(ownTxt) + '</span></td>' +
          '<td>' + acqCell + '</td>' +
          '<td class="mono" data-label="' + escHtml(t("fleet.col.server")) + '">' + escHtml(srv) + '</td>' +
          '<td class="mono" data-label="' + escHtml(t("fleet.col.our")) + '">' + s.our_online + ' / ' + denom + '</td>' +
          '<td class="mono" data-label="' + escHtml(t("fleet.col.game")) + '">' + s.our_game + '</td>' +
          '<td class="mono" data-label="' + escHtml(t("fleet.col.broker")) + '">' + s.broker_online + ' / ' + s.broker_total + '</td>' +
          '<td><span class="fleet-bar-wrap"><span class="fleet-bar"><span style="width:' + pct + '%"></span></span><span class="mono">' + pct + '%</span></span></td>' +
        '</tr>';
      }).join("");
    }

    // Build lookup from our_agent_id -> merged viewable seat
    var seatByOurId = {};
    lastMergedSeats.forEach(function (ms) {
      if (ms.our_agent_id) seatByOurId[ms.our_agent_id] = ms;
      if (String(ms.id || "").indexOf("agent-") === 0 && !seatByOurId[ms.id]) seatByOurId[ms.id] = ms;
    });

    var qEl = document.getElementById("fleet-search");
    var q = ((qEl && qEl.value) || "").toLowerCase().trim();
    var filtered = ourAgentsAll.filter(function (a) {
      if (!a) return false;
      var stName = agentStoreName[a.id] || "(미상)";
      if (fleetSelectedStore && stName !== fleetSelectedStore) return false;
      if (fleetStatusFilter === "online" && !a.online) return false;
      if (fleetStatusFilter === "offline" && a.online) return false;
      if (fleetStatusFilter === "game" && !(a.online && a.game_active)) return false;
      if (q) {
        var ipBlob = (a.ips || []).join(" ").toLowerCase();
        var hit = (a.hostname || "").toLowerCase().indexOf(q) >= 0 ||
          (a.id || "").toLowerCase().indexOf(q) >= 0 ||
          stName.toLowerCase().indexOf(q) >= 0 ||
          (a.remote_addr || "").toLowerCase().indexOf(q) >= 0 ||
          ipBlob.indexOf(q) >= 0 ||
          (a.username || "").toLowerCase().indexOf(q) >= 0 ||
          (a.game_id || "").toLowerCase().indexOf(q) >= 0;
        if (!hit) return false;
      }
      return true;
    });

    filtered.sort(function (x, y) {
      if (!!x.online !== !!y.online) return x.online ? -1 : 1;
      if (!!x.game_active !== !!y.game_active) return x.game_active ? -1 : 1;
      return String(x.hostname || x.id || "").localeCompare(String(y.hostname || y.id || ""), undefined, { numeric: true });
    });

    var agCountEl = document.getElementById("fleet-agent-count");
    if (agCountEl) agCountEl.textContent = filtered.length;

    if (!filtered.length) {
      agBody.innerHTML = '<tr><td colspan="10" class="fleet-empty-cell">' + escHtml(t("fleet.empty.agents")) + '</td></tr>';
    } else {
      agBody.innerHTML = filtered.map(function (a, idx) {
        var stName = agentStoreName[a.id] || "(미상)";
        var ipShow = nonLoopback(a.remote_addr) || (Array.isArray(a.ips) && a.ips.length ? nonLoopback(a.ips[0]) : "") || "-";
        var stPill = a.online
          ? '<span class="fleet-pill online">' + escHtml(t("state.online")) + '</span>'
          : '<span class="fleet-pill offline">' + escHtml(t("state.offline")) + '</span>';
        var gameCell = "-";
        if (a.online && a.game_active) {
          var gk = String(a.game_id || "").toLowerCase();
          var gLabel = CARD_GAMES[gk] || a.game_id || "GAME";
          gameCell = '<span class="fleet-pill game">' + escHtml(gLabel) + '</span>';
        } else if (a.game_id) {
          gameCell = escHtml(a.game_id);
        }
        var verOs = ((a.version || "-") + " · " + (a.os || "-")).trim();
        var lastStr = a.last_seen ? String(a.last_seen).replace("T", " ").slice(0, 19) : "-";
        var matched = seatByOurId[a.id];
        var actionCell = "-";
        if (matched && matched.streamable) {
          actionCell = '<button type="button" class="fleet-action-btn stream" data-seat-id="' + escHtml(matched.id) + '">' + escHtml(t("fleet.action.view")) + '</button>';
        } else if (matched) {
          actionCell = '<button type="button" class="fleet-action-btn" data-seat-id="' + escHtml(matched.id) + '">' + escHtml(t("fleet.action.info")) + '</button>';
        }
        return '<tr>' +
          '<td class="mono">' + (idx + 1) + '</td>' +
          '<td>' + stPill + '</td>' +
          '<td class="mono">' + escHtml(a.hostname || a.id) + '</td>' +
          '<td>' + escHtml(stName) + '</td>' +
          '<td class="mono">' + escHtml(ipShow) + '</td>' +
          '<td>' + gameCell + '</td>' +
          '<td class="mono">' + escHtml(verOs) + '</td>' +
          '<td>' + escHtml(a.username || "-") + '</td>' +
          '<td class="mono">' + escHtml(lastStr) + '</td>' +
          '<td>' + actionCell + '</td>' +
        '</tr>';
      }).join("");
    }
  }

  /* =========================================================================
   * Real-time Roster Sync (WebSocket /admin/wsevents + HTTP Polling Fallback)
   * ========================================================================= */
  function mapRosterAgents(arr) {
    return (arr || []).map(function (a) {
      a.hangame = !!a.game_active || !!a.game_id;
      a.streamable = a.stream_enable !== false;
      return a;
    });
  }

  function fmtHHMMSS(ms) {
    var d = new Date(ms);
    var pad = function (n) { return n < 10 ? "0" + n : "" + n; };
    return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }

  function updateSyncStatus() {
    var el = document.getElementById("st-state");
    var dot = document.getElementById("conn-dot");
    var txt = document.getElementById("conn-text");
    if (!el) return;
    if (!lastSyncAt) {
      el.textContent = syncTransport !== "idle" ? syncTransport : "ready";
      return;
    }
    var ageSec = Math.floor((Date.now() - lastSyncAt) / 1000);
    if (ageSec > 25) {
      el.textContent = "stale " + ageSec + "s";
      if (dot) dot.classList.add("offline");
      if (txt) txt.textContent = t("state.offline");
    } else {
      el.textContent = syncTransport + " · " + fmtHHMMSS(lastSyncAt);
      if (dot) dot.classList.remove("offline");
      if (txt) txt.textContent = t("status.connected");
    }
  }

  function applyRosterPayload(agentsArr, whObj, storesArr) {
    if (Array.isArray(agentsArr)) {
      roster = mapRosterAgents(agentsArr);
      mergeOnlineOurAgents(agentsArr);
    }
    if (whObj && typeof whObj === "object") {
      winhipsClients = whObj.clients || [];
    }
    if (Array.isArray(storesArr)) {
      storesList = storesArr;
      renderStoreSelect();
    }
    lastSyncAt = Date.now();
    updateSyncStatus();
    renderAgents();
    if (activeTab === "multi") renderMultiGrid();
    if (activeTab === "fleet") renderFleet();
  }

  function stopFallbackPoll() {
    if (fallbackTimer) {
      clearInterval(fallbackTimer);
      fallbackTimer = null;
    }
  }

  function startFallbackPoll() {
    if (fallbackTimer) return;
    syncTransport = "Poll";
    refreshAll();
    fallbackTimer = setInterval(function () {
      if (!token) { stopFallbackPoll(); return; }
      refreshAll();
    }, 5000);
  }

  function stopEventsWS() {
    if (wsRetryTimer) {
      clearTimeout(wsRetryTimer);
      wsRetryTimer = null;
    }
    stopFallbackPoll();
    if (staleCheckTimer) {
      clearInterval(staleCheckTimer);
      staleCheckTimer = null;
    }
    if (wsEvents) {
      var old = wsEvents;
      wsEvents = null;
      try { old.onopen = null; old.onmessage = null; old.onclose = null; old.onerror = null; old.close(); } catch (e) {}
    }
  }

  function scheduleEventsReconnect() {
    if (!token || wsRetryTimer) return;
    var wait = wsRetryMs;
    wsRetryMs = Math.min(10000, wsRetryMs * 2);
    wsRetryTimer = setTimeout(function () {
      wsRetryTimer = null;
      if (token) connectEventsWS();
    }, wait);
  }

  function connectEventsWS() {
    if (!token) return;
    if (wsEvents) {
      var old = wsEvents;
      wsEvents = null;
      try { old.onopen = null; old.onmessage = null; old.onclose = null; old.onerror = null; old.close(); } catch (e) {}
    }
    var url = (location.protocol === "https:" ? "wss://" : "ws://") + location.host +
      "/admin/wsevents?token=" + encodeURIComponent(token);
    var ws;
    try { ws = new WebSocket(url); } catch (e) {
      startFallbackPoll();
      scheduleEventsReconnect();
      return;
    }
    wsEvents = ws;
    ws.onopen = function () {
      if (wsEvents !== ws) return;
      wsRetryMs = 1000;
      syncTransport = "WS";
      stopFallbackPoll();
      setConn(true);
    };
    ws.onmessage = function (ev) {
      if (wsEvents !== ws) return;
      var msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (!msg) return;
      if (msg.type === "snapshot") {
        syncTransport = "WS";
        applyRosterPayload(msg.agents || [], msg.winhips, msg.stores);
      } else if (msg.type === "tick") {
        lastSyncAt = Date.now();
        updateSyncStatus();
      }
    };
    ws.onclose = function () {
      if (wsEvents !== ws) return;
      wsEvents = null;
      if (token) {
        startFallbackPoll();
        scheduleEventsReconnect();
      }
    };
    ws.onerror = function () {
      if (wsEvents !== ws) return;
      try { ws.close(); } catch (e) {}
    };
  }

  function refreshAll() {
    if (refreshInFlight) return;
    refreshInFlight = true;
    Promise.all([
      api("/admin/agents?online_only=1", { cache: "no-store" }).catch(function () { return null; }),
      api("/tools/winhips_clients.json", { cache: "no-store" }).catch(function () { return null; })
    ]).then(function (res) {
      var ag = res[0], wh = res[1];
      if (ag) {
        if (!wsEvents) syncTransport = "Poll";
        applyRosterPayload(ag.agents || [], wh, null);
      } else {
        setConn(false);
        if (wh) {
          winhipsClients = (wh && wh.clients) || [];
          renderAgents();
          if (activeTab === "multi") renderMultiGrid();
        }
      }
    }).finally(function () {
      refreshInFlight = false;
    });
  }

  function refreshStores() {
    api("/admin/stores", { cache: "no-store" }).then(function (j) {
      storesList = (j && j.stores) || [];
      renderStoreSelect();
      renderAgents();
      if (activeTab === "fleet") renderFleet();
    }).catch(function () {});
  }

  function startSession(tok, usernameHint) {
    token = tok;
    return api("/admin/agents?online_only=1", { cache: "no-store" }).then(function (j) {
      sessionStorage.setItem("docviewer_token", tok);
      authUser = usernameHint || "";
      updateAuthUserBadge();
      setLoginErr("");
      showLogin(false);
      document.getElementById("st-server").textContent = location.host;
      pollTimers.forEach(clearInterval);
      pollTimers = [];
      stopEventsWS();
      roster = mapRosterAgents(j.agents || []);
      mergeOnlineOurAgents(j.agents || []);
      lastSyncAt = Date.now();
      syncTransport = "WS";
      setConn(true);
      refreshAll();
      refreshStores();
      refreshOurAgents();
      connectEventsWS();
      staleCheckTimer = setInterval(updateSyncStatus, 5000);
      api("/admin/me", { cache: "no-store" }).then(function (me) {
        if (me && me.username) {
          authUser = me.username;
          updateAuthUserBadge();
        }
      }).catch(function () {});
    });
  }

  function logout() {
    var oldTok = token;
    if (oldTok) {
      fetch("/admin/logout", {
        method: "POST",
        headers: { "X-Auth-Token": oldTok }
      }).catch(function () {});
    }
    pollTimers.forEach(clearInterval);
    pollTimers = [];
    stopEventsWS();
    stopAllStreams();
    token = null;
    authUser = "";
    updateAuthUserBadge();
    selectedId = null;
    ourAgentsAll = [];
    ourAgentsLoaded = false;
    fleetSelectedStore = "";
    fleetLastSyncAt = 0;
    lastSyncAt = 0;
    syncTransport = "idle";
    sessionStorage.removeItem("docviewer_token");
    var tokInp = document.getElementById("login-token");
    var passInp = document.getElementById("login-pass");
    if (tokInp) tokInp.value = "";
    if (passInp) passInp.value = "";
    showLogin(true);
  }

  function performLogin() {
    setLoginErr("");
    if (loginMode === "pw") {
      var u = (document.getElementById("login-user").value || "").trim();
      var p = document.getElementById("login-pass").value || "";
      if (!u || !p) {
        setLoginErr(t("login.err.pw"));
        return;
      }
      fetch("/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: u, password: p })
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.status === 429) {
            setLoginErr(t("login.err.locked") + (j.retry_after_sec ? " (" + j.retry_after_sec + "s)" : ""));
            return;
          }
          if (r.status === 503) {
            pwLoginEnabled = false;
            var hint = document.getElementById("login-pw-hint");
            if (hint) hint.classList.remove("hidden");
            setLoginErr(t("login.pw.unconfigured"));
            return;
          }
          if (!r.ok || !j.token) {
            setLoginErr(t("login.err.pw"));
            return;
          }
          startSession(j.token, j.username || u).catch(function () { setLoginErr(t("login.err.pw")); });
        });
      }).catch(function () { setLoginErr(t("login.err.pw")); });
      return;
    }

    var v = (document.getElementById("login-token").value || "").trim();
    if (!v) return;
    fetch("/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: v })
    }).then(function (r) {
      if (r.status === 404) {
        return startSession(v, "").catch(function () { setLoginErr(t("login.err")); });
      }
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 429) {
          setLoginErr(t("login.err.locked") + (j.retry_after_sec ? " (" + j.retry_after_sec + "s)" : ""));
          return;
        }
        if (!r.ok || !j.token) {
          setLoginErr(t("login.err"));
          return;
        }
        return startSession(j.token, "").catch(function () { setLoginErr(t("login.err")); });
      });
    }).catch(function () { setLoginErr(t("login.err")); });
  }

  /* =========================================================================
   * Init & Event Wiring
   * ========================================================================= */
  function init() {
    applyI18n();

    // Language switchers
    document.getElementById("lang-ko").onclick = function () { setLang("ko", true); localStorage.setItem("docviewer_lang", "ko"); };
    document.getElementById("lang-zh").onclick = function () { setLang("zh-CN", true); localStorage.setItem("docviewer_lang", "zh-CN"); };
    document.getElementById("btn-logout").onclick = logout;

    // Login (dual: ID/PW or ADMIN_TOKEN)
    document.getElementById("login-tab-pw").onclick = function () { setLoginMode("pw"); };
    document.getElementById("login-tab-token").onclick = function () { setLoginMode("token"); };
    document.getElementById("login-btn").onclick = performLogin;
    ["login-user", "login-pass", "login-token"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.onkeydown = function (e) { if (e.key === "Enter") performLogin(); };
    });

    // Toolbar
    document.getElementById("btn-refresh").onclick = function () {
      refreshAll();
      refreshStores();
      refreshOurAgents();
      if (!wsEvents && token) connectEventsWS();
    };
    document.getElementById("tab-screen").onclick = function () { showTab("screen"); };
    document.getElementById("tab-multi").onclick = function () { showTab("multi"); };
    document.getElementById("tab-fleet").onclick = function () { showTab("fleet"); };

    // Fleet tab controls
    document.getElementById("btn-fleet-refresh").onclick = function () {
      refreshOurAgents();
      refreshStores();
    };
    document.getElementById("btn-fleet-clear-store").onclick = function () {
      fleetSelectedStore = "";
      renderFleet();
    };
    document.getElementById("fleet-search").oninput = renderFleet;
    document.getElementById("fleet-status-chips").onclick = function (e) {
      var btn = e.target.closest(".game-chip");
      if (!btn || !btn.dataset.status) return;
      fleetStatusFilter = btn.dataset.status;
      document.getElementById("fleet-status-chips").querySelectorAll(".game-chip").forEach(function (c) {
        c.classList.toggle("active", c.dataset.status === fleetStatusFilter);
      });
      renderFleet();
    };
    document.getElementById("fleet-acq-chips").onclick = function (e) {
      var btn = e.target.closest(".game-chip");
      if (!btn || !btn.dataset.acq) return;
      fleetAcqFilter = btn.dataset.acq;
      document.getElementById("fleet-acq-chips").querySelectorAll(".game-chip").forEach(function (c) {
        c.classList.toggle("active", c.dataset.acq === fleetAcqFilter);
      });
      renderFleet();
    };
    document.getElementById("fleet-own-chips").onclick = function (e) {
      var btn = e.target.closest(".game-chip");
      if (!btn || !btn.dataset.own) return;
      fleetOwnFilter = btn.dataset.own;
      document.getElementById("fleet-own-chips").querySelectorAll(".game-chip").forEach(function (c) {
        c.classList.toggle("active", c.dataset.own === fleetOwnFilter);
      });
      renderFleet();
    };
    document.getElementById("fleet-store-body").onclick = function (e) {
      var row = e.target.closest(".fleet-row");
      if (!row) return;
      var stName = row.dataset.store || "";
      fleetSelectedStore = (fleetSelectedStore === stName) ? "" : stName;
      renderFleet();
    };
    document.getElementById("fleet-agent-body").onclick = function (e) {
      var btn = e.target.closest("button[data-seat-id]");
      if (!btn) return;
      var sid = btn.dataset.seatId;
      if (sid && seatById[sid]) selectDevice(seatById[sid]);
    };
    document.getElementById("btn-toggle-sidebar").onclick = function () {
      document.getElementById("sidebar").classList.toggle("open");
    };
    document.getElementById("btn-toggle-info").onclick = function () {
      document.getElementById("right-panel").classList.toggle("collapsed");
    };
    var feedSel = document.getElementById("info-feed-select");
    if (feedSel) feedSel.onchange = function () {
      if (!selectedId) return;
      setFeedOverride(selectedId, feedSel.value);
      var seat = seatById[selectedId];
      if (seat) selectDevice(seat);
    };
    var rightPanelEl = document.getElementById("right-panel");
    if (rightPanelEl) rightPanelEl.onclick = function (e) {
      var cp = e.target.closest("button[data-copy-target]");
      if (!cp) return;
      var el = document.getElementById(cp.dataset.copyTarget);
      if (el) copyText(el.textContent);
    };

    // Sidebar filters & delegated seat click
    document.getElementById("dev-search").oninput = renderAgents;
    document.getElementById("only-card").onchange = renderAgents;
    document.getElementById("store-filter").onchange = function (e) {
      selectedStore = e.target.value || "";
      renderAgents();
    };
    document.getElementById("game-chips").onclick = function (e) {
      var btn = e.target.closest(".game-chip");
      if (!btn) return;
      selectedGame = btn.dataset.game || "";
      renderAgents();
    };
    document.getElementById("dev-list").onclick = function (e) {
      var row = e.target.closest(".dev-item");
      if (!row || !row.dataset.id) return;
      var seat = seatById[row.dataset.id];
      if (seat) selectDevice(seat);
    };

    // Viewer HUD controls
    var modeGroup = document.getElementById("mode-group");
    modeGroup.querySelectorAll("button[data-mode]").forEach(function (b) {
      b.classList.toggle("active", b.dataset.mode === streamMode);
    });
    modeGroup.onclick = function (e) {
      var btn = e.target.closest("button[data-mode]");
      if (!btn) return;
      streamMode = btn.dataset.mode;
      localStorage.setItem("docviewer_stream_mode", streamMode);
      modeGroup.querySelectorAll("button[data-mode]").forEach(function (b) {
        b.classList.toggle("active", b.dataset.mode === streamMode);
      });
      if (selectedId && seatById[selectedId] && seatById[selectedId].online && seatById[selectedId].streamable) {
        selectDevice(seatById[selectedId]);
      }
    };
    document.getElementById("btn-fit").onclick = function () { fitCover = !fitCover; updateFitBtn(); };
    document.getElementById("btn-add-multi").onclick = addCurrentToMulti;
    document.getElementById("btn-snap").onclick = takeSnapshot;
    document.getElementById("btn-fullscreen").onclick = toggleFullscreen;
    document.getElementById("btn-reconnect").onclick = function () {
      if (selectedId && seatById[selectedId]) selectDevice(seatById[selectedId]);
    };
    var roiGroup = document.getElementById("roi-group");
    if (roiGroup) {
      roiGroup.onclick = function (e) {
        var btn = e.target.closest("button[data-roi]");
        if (!btn) return;
        if (!mainPlayer || !mainPlayer.agentId) return;
        restartMainWithRoi(btn.dataset.roi);
      };
      updateRoiButtons();
    }
    document.addEventListener("keydown", function (e) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      var tgt = e.target || null;
      if (tgt) {
        var tag = String(tgt.tagName || "").toLowerCase();
        if (tag === "input" || tag === "select" || tag === "textarea" || tgt.isContentEditable) return;
      }
      if (e.key === "c" || e.key === "C" || e.code === "KeyC") {
        cycleRoiMode();
      } else if (e.key === "m" || e.key === "M" || e.code === "KeyM") {
        toggleMiniMode();
      } else if (e.key === " " || e.key === "Spacebar" || e.code === "Space") {
        if (e.preventDefault) e.preventDefault();
        copyMainFrame();
      }
    });

    // Multiview controls (delegated)
    document.getElementById("btn-multi-autofill").onclick = autoFillMulti;
    document.getElementById("btn-multi-clear").onclick = clearMulti;
    var mg = document.getElementById("multi-grid");
    mg.onchange = function (e) {
      var sel = e.target.closest(".multi-tile-select");
      if (!sel) return;
      var idx = parseInt(sel.dataset.slot, 10);
      if (sel.value) assignMultiSlot(idx, sel.value);
    };
    mg.onclick = function (e) {
      var cp = e.target.closest("button[data-copy-tile]");
      if (cp) {
        var ci = parseInt(cp.dataset.tile, 10);
        var csl = multiSlots[ci];
        var cseat = csl ? seatById[csl.agentId] : null;
        if (cseat) {
          if (cp.dataset.copyTile === "ip") {
            copyText(cseat.remote_addr || (cseat.ips && cseat.ips[0]) || "");
          } else {
            copyText(cseat.hostname || cseat.id || "");
          }
        }
        return;
      }
      var rm = e.target.closest("button[data-remove]");
      if (rm) { assignMultiSlot(parseInt(rm.dataset.remove, 10), null); return; }
      var ex = e.target.closest("button[data-expand]");
      if (ex) {
        var idx = parseInt(ex.dataset.expand, 10);
        if (multiSlots[idx] && seatById[multiSlots[idx].agentId]) selectDevice(seatById[multiSlots[idx].agentId]);
        return;
      }
      var body = e.target.closest(".multi-tile-body");
      if (body && !e.target.closest("select")) {
        var idx2 = parseInt(body.id.replace("mt-body-", ""), 10);
        if (multiSlots[idx2] && seatById[multiSlots[idx2].agentId]) selectDevice(seatById[multiSlots[idx2].agentId]);
      }
    };

    // Check auth modes (non-blocking)
    fetch("/admin/auth-config", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j) return;
        pwLoginEnabled = !!j.password_login;
        if (!token) {
          setLoginMode(pwLoginEnabled ? "pw" : "token");
        }
      })
      .catch(function () {});

    // Auto-restore session if token cached in sessionStorage
    var savedTok = sessionStorage.getItem("docviewer_token");
    if (savedTok) {
      startSession(savedTok, "").catch(function () {
        sessionStorage.removeItem("docviewer_token");
        showLogin(true);
      });
    } else {
      showLogin(true);
    }
  }

  init();
})();
