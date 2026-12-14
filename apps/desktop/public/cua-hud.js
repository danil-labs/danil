(function () {
  var focusBtn = document.getElementById("focus-btn");
  var stopBtn = document.getElementById("stop-btn");
  var dot = document.getElementById("scope-dot");
  var modeLabel = document.getElementById("mode-label");
  var detailLabel = document.getElementById("detail-label");

  var state = {
    scope: "observe",
    lastTool: "",
    targetApp: "",
    taskId: null,
    shortcut: "Cmd+Shift+Esc",
  };

  function isEnglish() {
    var lang = (navigator.language || "es").toLowerCase();
    return lang.indexOf("en") === 0;
  }

  function render() {
    var en = isEnglish();
    var act = state.scope === "act";
    if (dot) dot.setAttribute("data-scope", act ? "act" : "observe");
    if (modeLabel) {
      modeLabel.textContent = act ? (en ? "Act" : "Actuar") : en ? "Observe" : "Observar";
    }
    if (detailLabel) {
      var parts = [];
      if (state.targetApp) parts.push(state.targetApp);
      if (state.lastTool) parts.push(state.lastTool);
      detailLabel.textContent = parts.length > 0
        ? parts.join(" · ")
        : en
          ? "Screen control active"
          : "Control de pantalla activo";
    }
    if (stopBtn) {
      stopBtn.textContent = en ? "Stop" : "Detener";
      if (state.shortcut) stopBtn.title = state.shortcut;
    }
  }

  function applyPayload(payload) {
    if (!payload || typeof payload !== "object") return;
    state.scope = payload.scope === "act" ? "act" : "observe";
    state.lastTool = typeof payload.last_tool === "string" ? payload.last_tool : "";
    state.targetApp = typeof payload.target_app === "string" ? payload.target_app : "";
    state.taskId = typeof payload.task_id === "string" && payload.task_id ? payload.task_id : null;
    if (typeof payload.shortcut === "string" && payload.shortcut) {
      state.shortcut = payload.shortcut;
    }
    render();
  }

  function invoke(command, args) {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") return Promise.resolve();
    return internals.invoke(command, args || {});
  }

  if (focusBtn) {
    focusBtn.addEventListener("click", function () {
      var args = state.taskId ? { taskId: state.taskId } : {};
      void invoke("cua_focus_main", args).catch(function () {});
    });
  }

  if (stopBtn) {
    stopBtn.addEventListener("click", function () {
      stopBtn.disabled = true;
      void invoke("cua_stop", { revokeDaemon: true })
        .catch(function () {})
        .finally(function () {
          stopBtn.disabled = false;
        });
    });
  }

  function subscribe() {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.transformCallback !== "function") return;
    var handler = internals.transformCallback(function (event) {
      if (event && event.payload) applyPayload(event.payload);
    });
    void invoke("plugin:event|listen", {
      event: "cua-hud-state",
      target: { kind: "Any" },
      handler: handler,
    }).catch(function () {});
  }

  window.__DANIL_CUA_HUD_APPLY__ = applyPayload;
  render();
  subscribe();
})();
