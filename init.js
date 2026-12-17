// Token Usage — an OpenCode Desktop GUI plugin showing the same token data as
// oc-usage-tray (D:\Projects\opencode-taskbar): OpenCode Go limits, Console budgets,
// latest token/s, today's tokens and cost, period totals, tool reliability, model
// speed/usage tables, and local history charts.
//
// All data is read from the active local OpenCode server, so no privileged plugin
// capabilities are required.

const plugin = require("@opencode/plugin");
const fmt = require("./format");
const data = require("./data");
const view = require("./view");

const CONSOLE_USAGE_URL = "https://opencode.ai/console";
const EVENT_NAMES = [
    "session.execution",
    "session.step.ended",
    "session.usage",
    "session.updated",
    "session.idle",
    "message.updated",
    "credential.switched",
    "credential.updated",
    "integration.updated",
];

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const Server = ctx.GetService("Server");
    const Sessions = ctx.GetService("Sessions");
    const Composer = ctx.GetService("Composer");
    const Store = ctx.GetService("Store");
    const Layout = ctx.GetService("Layout");
    const System = ctx.GetService("System");
    const Toast = ctx.GetService("Toast");

    const displayStore = Store.Value("display", data.DEFAULT_DISPLAY);
    const refreshStore = Store.Value("refresh-seconds", data.DEFAULT_REFRESH);
    const historyStore = Store.Value("history", data.emptyHistory());

    const changed = ctx.CreateSignal();
    const uiState = {
        periodIndex: 0,
        speedCol: "speed",
        speedDesc: true,
        usageCol: "tokens",
        usageDesc: true,
        expanded: null,
    };

    ctx.BindHotState(
        () => ({
            periodIndex: uiState.periodIndex,
            speedCol: uiState.speedCol,
            speedDesc: uiState.speedDesc,
            usageCol: uiState.usageCol,
            usageDesc: uiState.usageDesc,
            expanded: uiState.expanded,
        }),
        (saved) => {
            if (!saved || typeof saved !== "object") return;
            if (typeof saved.periodIndex === "number" && saved.periodIndex >= 0 && saved.periodIndex <= 3) {
                uiState.periodIndex = Math.floor(saved.periodIndex);
            }
            if (saved.speedCol === "model" || saved.speedCol === "provider" || saved.speedCol === "speed") {
                uiState.speedCol = saved.speedCol;
                uiState.speedDesc = saved.speedDesc !== false;
            }
            if (
                saved.usageCol === "model" ||
                saved.usageCol === "provider" ||
                saved.usageCol === "tokens" ||
                saved.usageCol === "cost" ||
                saved.usageCol === "steps" ||
                saved.usageCol === "speed"
            ) {
                uiState.usageCol = saved.usageCol;
                uiState.usageDesc = saved.usageDesc !== false;
            }
            if (typeof saved.expanded === "string") {
                uiState.expanded = saved.expanded;
            }
        }
    );

    let disposed = false;
    let snapshot = null;
    let report = null;
    let reportAt = 0;
    let loadingQuick = false;
    let loadingFull = false;
    let quickPending = false;
    let reportPending = false;
    let quickSeq = 0;
    let reportSeq = 0;
    let initialReportRequested = false;
    let panelVisible = false;
    let cycleIndex = 0;
    let pollHandle = null;
    let debounceHandle = null;
    let initialReportHandle = null;
    let minuteHandle = null;
    let cycleHandle = null;

    function offsetFn(ms) {
        return System.UtcOffset(ms);
    }

    function cancelHandle(handle) {
        if (handle != null) {
            try {
                task.cancel(handle);
            } catch (err) {
                // Already settled.
            }
        }
        return null;
    }

    function notify() {
        if (!disposed) {
            changed.Fire();
        }
    }

    function displayMode() {
        return data.normalizeDisplay(displayStore.Get());
    }

    function refreshSeconds() {
        return data.normalizeRefresh(refreshStore.Get());
    }

    function currentMetric() {
        return data.resolveMetric(displayMode(), cycleIndex);
    }

    function historyEmpty() {
        const history = data.normalizeHistory(historyStore.Get());
        return Object.keys(history.days).length === 0 && history.speed.length === 0;
    }

    function scopeDirectory() {
        try {
            const directory = Composer.Directory();
            if (typeof directory === "string" && directory !== "") {
                return directory;
            }
        } catch (err) {
            // No composer active; fall back to the routed session below.
        }
        const routed = Sessions.Routed();
        if (routed && typeof routed.directory === "string") {
            return routed.directory;
        }
        return "";
    }

    function offlineSnapshot(message, nowMs) {
        return {
            at: nowMs,
            go: null,
            budgets: [],
            usageUrl: null,
            today: null,
            speed: null,
            active: false,
            error: fmt.truncate(String(message || "OpenCode server unavailable"), 140),
            warning: null,
        };
    }

    async function request(method, path, timeoutSeconds) {
        try {
            const res = await Server.RequestAsync(method, path, null, { timeout: timeoutSeconds || 15 });
            if (!res || typeof res !== "object") {
                return { ok: false, status: 0, error: "No response", text: "", json: null };
            }
            return res;
        } catch (err) {
            return {
                ok: false,
                status: 0,
                error: String(err && err.message ? err.message : err),
                text: "",
                json: null,
            };
        }
    }

    function responseError(res) {
        if (!res) return "No response";
        if (res.error) return fmt.truncate(String(res.error), 110);
        if (res.json && typeof res.json === "object" && typeof res.json.message === "string" && res.json.message !== "") {
            return fmt.truncate(res.json.message, 110);
        }
        if (typeof res.text === "string") {
            const text = res.text.trim().replace(/\s+/g, " ");
            if (text !== "") return fmt.truncate(text, 110);
        }
        return "HTTP " + (res.status || 0);
    }

    function statsPath(fromMs, nowMs) {
        const to = Math.max(1, Math.floor(nowMs));
        const from = Math.max(0, Math.min(Math.floor(fromMs), to - 1));
        return "/api/experimental/session/stats?from=" + from;
    }

    // ---------------------------------------------------------------------
    // Server reads
    // ---------------------------------------------------------------------

    async function fetchQuickSnapshot() {
        const nowMs = System.Now();
        if (!Server.IsLive()) {
            return offlineSnapshot("OpenCode server is offline", nowMs);
        }
        const starts = data.localPeriodStarts(nowMs, offsetFn);
        const limitsPath =
            "/api/experimental/usage/limits?location%5Bdirectory%5D=" + Server.EncodeUri(scopeDirectory());
        const [limitsRes, statsRes, activeRes, sessionsRes] = await Promise.all([
            request("GET", limitsPath),
            request("GET", statsPath(starts[0].from, nowMs)),
            request("GET", "/api/session/active"),
            request("GET", "/api/session?limit=5&order=desc"),
        ]);

        let limitsInfo = null;
        let limitsError = null;
        let signedOut = false;
        if (limitsRes.ok) {
            limitsInfo = data.parseLimits(limitsRes.json != null ? limitsRes.json : limitsRes.text);
            if (!limitsInfo) {
                signedOut = data.isSignedOutResponse(limitsRes);
            }
        } else {
            limitsError = "limits: " + responseError(limitsRes);
        }

        let today = null;
        let statsError = null;
        if (statsRes.ok) {
            today = data.parseStats(statsRes.json != null ? statsRes.json : statsRes.text);
            if (!today) {
                statsError = "today stats: invalid response";
            }
        } else {
            statsError = "today stats: " + responseError(statsRes);
        }

        let active = false;
        if (activeRes.ok) {
            const payload = activeRes.json && typeof activeRes.json === "object" ? activeRes.json.data : null;
            active = payload != null && typeof payload === "object" && Object.keys(payload).length > 0;
        }

        let speed = null;
        if (sessionsRes.ok) {
            const sessions = data.parseSessionList(sessionsRes.json);
            const ids = [];
            for (let i = 0; i < sessions.length && i < 5; i++) {
                ids.push(sessions[i].id);
            }
            if (ids.length > 0) {
                const responses = await Promise.all(
                    ids.map((id) =>
                        request(
                            "GET",
                            "/api/session/" + Server.EncodeUri(id) + "/message?type=assistant&order=desc&limit=10"
                        )
                    )
                );
                const batches = [];
                for (let i = 0; i < responses.length; i++) {
                    batches.push(responses[i].ok ? data.parseMessages(responses[i].json) : []);
                }
                speed = data.latestSpeedFromBatches(batches);
            }
        }

        const reachable = limitsRes.ok || statsRes.ok || activeRes.ok;
        if (!reachable) {
            return offlineSnapshot(limitsError || statsError || "OpenCode server unavailable", nowMs);
        }

        const warnings = [];
        if (limitsError && !signedOut) {
            warnings.push(limitsError);
        }
        if (statsError) {
            warnings.push(statsError);
        } else if (!today) {
            warnings.push("today stats: no data reported");
        }

        return {
            at: nowMs,
            go: limitsInfo ? limitsInfo.go : null,
            budgets: limitsInfo ? limitsInfo.budgets : [],
            usageUrl: limitsInfo ? limitsInfo.workspace.usageUrl : null,
            today,
            speed,
            active,
            error: null,
            warning: warnings.length > 0 ? fmt.truncate(warnings.join(" · "), 240) : null,
        };
    }

    async function fetchModelSpeeds() {
        const sessionsRes = await request("GET", "/api/session?limit=200&order=desc", 30);
        if (!sessionsRes.ok) {
            return { speeds: [], error: responseError(sessionsRes) };
        }
        const sessions = data.parseSessionList(sessionsRes.json).slice(0, 200);
        if (sessions.length === 0) {
            return { speeds: [], error: null };
        }
        const entries = [];
        const workerCount = Math.min(8, Math.max(1, sessions.length));
        let cursor = 0;

        async function worker() {
            while (true) {
                const index = cursor;
                cursor++;
                if (index >= sessions.length || disposed) {
                    return;
                }
                const session = sessions[index];
                const messagesRes = await request(
                    "GET",
                    "/api/session/" + Server.EncodeUri(session.id) + "/message?type=assistant&order=desc&limit=100",
                    30
                );
                if (!messagesRes.ok) {
                    continue;
                }
                const messages = data.parseMessages(messagesRes.json);
                for (let i = 0; i < messages.length; i++) {
                    const model = data.parseModelRef(messages[i].model);
                    if (model.id === "") {
                        continue;
                    }
                    const parts = data.messageSpeedParts(messages[i]);
                    if (parts) {
                        entries.push({ model, tokens: parts.tokens, seconds: parts.seconds });
                    }
                }
            }
        }

        const workers = [];
        for (let i = 0; i < workerCount; i++) {
            workers.push(worker());
        }
        await Promise.all(workers);
        return { speeds: data.aggregateModelSpeeds(entries), error: null };
    }

    async function fetchReportData() {
        const nowMs = System.Now();
        if (!Server.IsLive()) {
            return {
                at: nowMs,
                periods: [],
                speeds: [],
                speedError: null,
                error: "OpenCode server is offline",
            };
        }
        const starts = data.localPeriodStarts(nowMs, offsetFn);
        const statsPromises = [];
        for (let i = 0; i < starts.length; i++) {
            statsPromises.push(request("GET", statsPath(starts[i].from, nowMs), 20));
        }
        const speedPromise = fetchModelSpeeds();
        const statsResponses = await Promise.all(statsPromises);
        const speedResult = await speedPromise;
        const periods = [];
        for (let i = 0; i < starts.length; i++) {
            const res = statsResponses[i];
            if (res.ok) {
                const stats = data.parseStats(res.json != null ? res.json : res.text);
                if (stats) {
                    periods.push({ label: starts[i].label, stats, error: null });
                } else {
                    periods.push({ label: starts[i].label, stats: null, error: "invalid response" });
                }
            } else {
                periods.push({ label: starts[i].label, stats: null, error: responseError(res) });
            }
        }
        return {
            at: nowMs,
            periods,
            speeds: speedResult.speeds,
            speedError: speedResult.error,
            error: null,
        };
    }

    // ---------------------------------------------------------------------
    // Refresh cycle and history
    // ---------------------------------------------------------------------

    function recordHistoryFromSnapshot(snap) {
        if (!snap || snap.error || !snap.today) {
            return;
        }
        const current = data.normalizeHistory(historyStore.Get());
        const result = data.recordHistory(current, snap.at, offsetFn, snap.today, snap.speed);
        if (result.changed) {
            historyStore.Set(result.history);
        }
    }

    function schedulePoll() {
        pollHandle = cancelHandle(pollHandle);
        if (disposed) {
            return;
        }
        const base = refreshSeconds();
        const delay = snapshot && !snapshot.error && snapshot.active ? Math.min(base, 5) : base;
        pollHandle = task.delay(delay, () => {
            pollHandle = null;
            task.spawn(refreshQuick, false);
        });
    }

    function ensureInitialReport() {
        if (initialReportRequested || report || loadingFull || disposed) {
            return;
        }
        if (!snapshot || snapshot.error) {
            return;
        }
        initialReportRequested = true;
        initialReportHandle = task.delay(1.2, () => {
            initialReportHandle = null;
            if (!disposed && !report && !loadingFull) {
                task.spawn(refreshReport, false);
            }
        });
    }

    async function refreshQuick(manual) {
        if (disposed) {
            return;
        }
        if (loadingQuick) {
            quickPending = true;
            return;
        }
        loadingQuick = true;
        const seq = ++quickSeq;
        notify();
        const result = await fetchQuickSnapshot();
        if (disposed || seq !== quickSeq) {
            return;
        }
        snapshot = result;
        loadingQuick = false;
        recordHistoryFromSnapshot(result);
        schedulePoll();
        notify();
        ensureInitialReport();
        if (quickPending) {
            quickPending = false;
            task.spawn(refreshQuick, true);
        }
    }

    async function refreshReport(manual) {
        if (disposed) {
            return;
        }
        if (loadingFull) {
            if (manual) reportPending = true;
            return;
        }
        loadingFull = true;
        const seq = ++reportSeq;
        notify();
        const result = await fetchReportData();
        if (disposed || seq !== reportSeq) {
            return;
        }
        report = result;
        reportAt = System.Now();
        loadingFull = false;
        notify();
        if (reportPending) {
            reportPending = false;
            task.spawn(refreshReport, true);
        }
    }

    function refreshAll() {
        if (disposed) {
            return;
        }
        task.spawn(refreshQuick, true);
        task.spawn(refreshReport, true);
    }

    function scheduleEventRefresh() {
        if (disposed || debounceHandle != null) {
            return;
        }
        debounceHandle = task.delay(0.9, () => {
            debounceHandle = null;
            if (disposed) {
                return;
            }
            task.spawn(refreshQuick, false);
            if (panelVisible && !loadingFull && (!report || System.Now() - reportAt > 30000)) {
                task.spawn(refreshReport, false);
            }
        });
    }

    function scheduleMinuteTick() {
        if (disposed) {
            return;
        }
        minuteHandle = task.delay(60, () => {
            minuteHandle = null;
            if (disposed) {
                return;
            }
            notify();
            scheduleMinuteTick();
        });
    }

    function restartCycle() {
        cycleHandle = cancelHandle(cycleHandle);
        if (disposed || displayMode() !== "cycle") {
            return;
        }
        cycleHandle = task.delay(5, () => {
            cycleHandle = null;
            if (disposed || displayMode() !== "cycle") {
                return;
            }
            cycleIndex = (cycleIndex + 1) % data.CYCLE_METRICS.length;
            notify();
            restartCycle();
        });
    }

    // ---------------------------------------------------------------------
    // User actions
    // ---------------------------------------------------------------------

    function usagePageUrl() {
        return snapshot && snapshot.usageUrl ? snapshot.usageUrl : CONSOLE_USAGE_URL;
    }

    function openUsagePage() {
        System.OpenExternal(usagePageUrl());
    }

    function buildReportExport(delimiter) {
        const viewData = data.buildReportView(report);
        if (!viewData || viewData.error) {
            return null;
        }
        const nowMs = System.Now();
        const todayKey = data.localDateKey(nowMs, offsetFn);
        const history = data.normalizeHistory(historyStore.Get());
        const sameDay = snapshot && data.localDateKey(snapshot.at, offsetFn) === todayKey;
        const todayTotal = sameDay && snapshot.today ? fmt.totalTokens(snapshot.today.tokens) : null;
        return data.buildDelimited(
            viewData,
            report,
            history,
            todayTotal,
            todayKey,
            delimiter,
            delimiter === "," ? "\r\n" : "\n"
        );
    }

    function copyReport(delimiter, label) {
        const text = buildReportExport(delimiter);
        if (text == null) {
            Toast.Info("Token usage", "The detailed report is still loading. Try again in a moment.");
            return;
        }
        System.CopyText(text);
        Toast.Success("Copied usage report", label + " copied to the clipboard");
    }

    function togglePanel() {
        const routed = Sessions.Routed();
        if (routed == null) {
            Toast.Info("Token usage", "Open a session to see the full token usage panel.");
            return;
        }
        Layout.TogglePanel("main", { transition: "default" });
    }

    // ---------------------------------------------------------------------
    // Contributions
    // ---------------------------------------------------------------------

    ctx.AddCommand({
        id: "open",
        title: "Token usage: Toggle panel",
        description: "Show limits, token speed, today's usage, and model reports",
        keywords: "tokens usage cost speed limits quota stats",
        group: "Token usage",
        section: "session",
        bind: "mod+shift+u",
        slash: { name: "tokens" },
        requiresSession: true,
        run: togglePanel,
    });

    ctx.AddCommand({
        id: "refresh",
        title: "Token usage: Refresh now",
        description: "Refresh limits, usage, token speed, and model reports",
        keywords: "tokens usage refresh reload cost speed",
        group: "Token usage",
        run: refreshAll,
    });

    ctx.AddCommand({
        id: "usage-page",
        title: "Token usage: Open usage page",
        description: "Open the OpenCode Console usage page in the browser",
        keywords: "tokens usage console billing page",
        group: "Token usage",
        run: openUsagePage,
    });

    ctx.AddTitlebarItem({
        id: "summary",
        show: () => {
            const metric = currentMetric();
            const status = data.statusSpec(snapshot);
            return {
                label: data.titlebarLabel(snapshot, metric),
                title: data.snapshotTitle(snapshot, System.Now(), (ms) => I18n.Date(ms, "monthDayYear")),
                icon: status.icon,
            };
        },
        run: togglePanel,
    });

    ctx.AddPanel({
        id: "main",
        title: "Token usage",
        description: "Limits, speed, today's usage, and model reports",
        icon: "usage",
        order: 36,
        wide: true,
        width: 560,
        mobile: { title: "Token usage", order: 45, kind: "menu", icon: "usage" },
        onFocus: () => {
            panelVisible = true;
            if (!snapshot || System.Now() - snapshot.at > 15000) {
                task.spawn(refreshQuick, false);
            }
            if ((!report || System.Now() - reportAt > 60000) && (!snapshot || !snapshot.error)) {
                task.spawn(refreshReport, false);
            }
        },
        onClose: () => {
            panelVisible = false;
        },
        render: (v, props) => {
            const nowMs = System.Now();
            const todayKey = data.localDateKey(nowMs, offsetFn);
            const version = [
                changed.Version(),
                props.width,
                props.active,
                props.sessionId,
                displayStore.Version(),
                refreshStore.Version(),
                historyStore.Version(),
                I18n.Locale().id,
                todayKey,
                snapshot ? snapshot.at : 0,
                report ? reportAt : 0,
            ].join(":");
            return v.Memo("token-usage-panel", version, () => {
                const sameDay = snapshot && data.localDateKey(snapshot.at, offsetFn) === todayKey;
                const todayOverride = sameDay && snapshot.today ? fmt.totalTokens(snapshot.today.tokens) : null;
                const viewData = data.buildReportView(report);
                const history = data.normalizeHistory(historyStore.Get());
                return view.renderPanel({
                    I18n,
                    snapshot,
                    report,
                    viewData,
                    history,
                    todayKey,
                    todayOverride,
                    nowMs,
                    width: props.width,
                    loadingQuick,
                    loadingFull,
                    displayMode: displayMode(),
                    refreshSeconds: refreshSeconds(),
                    uiState,
                    handlers: {
                        onRefresh: refreshAll,
                        onRefreshReport: () => {
                            task.spawn(refreshReport, true);
                        },
                        onOpenUsage: openUsagePage,
                        onCopyTsv: () => copyReport("\t", "TSV"),
                        onCopyCsv: () => copyReport(",", "CSV"),
                        onSelectPeriod: (index) => {
                            uiState.periodIndex = index;
                            notify();
                        },
                        onSortSpeed: (column) => {
                            if (uiState.speedCol === column) {
                                uiState.speedDesc = !uiState.speedDesc;
                            } else {
                                uiState.speedCol = column;
                                uiState.speedDesc = column === "speed";
                            }
                            notify();
                        },
                        onSortUsage: (column) => {
                            if (uiState.usageCol === column) {
                                uiState.usageDesc = !uiState.usageDesc;
                            } else {
                                uiState.usageCol = column;
                                uiState.usageDesc = column !== "model" && column !== "provider";
                            }
                            notify();
                        },
                        onToggleExpand: (key) => {
                            uiState.expanded = uiState.expanded === key ? null : key;
                            notify();
                        },
                    },
                });
            });
        },
    });

    ctx.AddSettingsPage({
        id: "settings",
        title: "Token Usage",
        description: "Title bar summary, refresh interval, and local history",
        icon: "usage",
        entries: [
            {
                id: "display",
                title: "Title bar summary",
                description: "What the title bar pill shows",
                keywords: "titlebar pill limits speed tokens cost cycle",
            },
            {
                id: "refresh",
                title: "Refresh interval",
                description: "How often live usage is polled while idle",
                keywords: "refresh interval polling seconds minutes",
            },
            {
                id: "history",
                title: "Clear local history",
                description: "Remove local token and token/s history charts data",
                keywords: "history chart clear reset local",
            },
        ],
        render: (v) => {
            const version = [
                changed.Version(),
                displayStore.Version(),
                refreshStore.Version(),
                historyStore.Version(),
                historyEmpty(),
            ].join(":");
            return v.Memo("token-usage-settings", version, () =>
                view.renderSettings({
                    display: displayMode(),
                    refreshSeconds: refreshSeconds(),
                    historyEmpty: historyEmpty(),
                    handlers: {
                        onDisplayChange: (event) => {
                            displayStore.Set(data.normalizeDisplay(event.value));
                        },
                        onRefreshChange: (event) => {
                            refreshStore.Set(data.normalizeRefresh(Number(event.value)));
                        },
                        onClearHistory: () => {
                            historyStore.Set(data.emptyHistory());
                            Toast.Info("Token usage", "Local history cleared.");
                        },
                    },
                })
            );
        },
    });

    // ---------------------------------------------------------------------
    // Wiring
    // ---------------------------------------------------------------------

    displayStore.Changed.Connect(() => {
        cycleIndex = 0;
        restartCycle();
        notify();
    });
    refreshStore.Changed.Connect(() => {
        if (!loadingQuick) {
            schedulePoll();
        }
        notify();
    });
    historyStore.Changed.Connect(() => {
        notify();
    });
    I18n.Changed.Connect(() => {
        notify();
    });

    for (let i = 0; i < EVENT_NAMES.length; i++) {
        Server.OnEvent(EVENT_NAMES[i]).Connect(scheduleEventRefresh);
    }

    ctx.Disposing.Connect(() => {
        disposed = true;
        pollHandle = cancelHandle(pollHandle);
        debounceHandle = cancelHandle(debounceHandle);
        initialReportHandle = cancelHandle(initialReportHandle);
        minuteHandle = cancelHandle(minuteHandle);
        cycleHandle = cancelHandle(cycleHandle);
    });

    task.spawn(refreshQuick, false);
    scheduleMinuteTick();
    restartCycle();
});
