// Data model for Token Usage: parses OpenCode server responses, calculates token speed,
// derives taskbar-style labels, keeps local history and builds report exports.
// This module is pure (no host services) so it can be unit tested with Node.

const fmt = require("./format");

const DISPLAY_MODES = [
    { value: "limits-speed", label: "Limits + token/s" },
    { value: "limits", label: "Limits only" },
    { value: "speed", label: "Token/s only" },
    { value: "tokens", label: "Today's tokens" },
    { value: "cost", label: "Today's cost" },
    { value: "cycle", label: "Cycle all (every 5s)" },
];

const CYCLE_METRICS = ["limits", "speed", "tokens", "cost"];
const REFRESH_SECONDS = [5, 10, 30, 60, 300, 600, 900, 1200, 1800];
const PERIOD_LABELS = ["Day", "Week", "Month", "Year"];
const MAX_HISTORY_DAYS = 366;
const SPEED_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_SPEED_POINTS = 1440;
const DEFAULT_DISPLAY = "limits-speed";
const DEFAULT_REFRESH = 60;

function num(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback === undefined ? 0 : fallback;
}

function nonNegative(value) {
    return Math.max(0, num(value, 0));
}

function normalizeDisplay(value) {
    for (let i = 0; i < DISPLAY_MODES.length; i++) {
        if (DISPLAY_MODES[i].value === value) {
            return value;
        }
    }
    return DEFAULT_DISPLAY;
}

function normalizeRefresh(value) {
    const n = Number(value);
    for (let i = 0; i < REFRESH_SECONDS.length; i++) {
        if (REFRESH_SECONDS[i] === n) {
            return n;
        }
    }
    return DEFAULT_REFRESH;
}

function resolveMetric(display, cycleIndex) {
    const mode = normalizeDisplay(display);
    if (mode !== "cycle") {
        return mode;
    }
    const i = ((Math.floor(num(cycleIndex, 0)) % CYCLE_METRICS.length) + CYCLE_METRICS.length) % CYCLE_METRICS.length;
    return CYCLE_METRICS[i];
}

// ---------------------------------------------------------------------------
// JSON parsing helpers
// ---------------------------------------------------------------------------

function unwrap(raw) {
    if (typeof raw === "string") {
        const text = raw.trim();
        if (text === "") {
            return null;
        }
        try {
            raw = JSON.parse(text);
        } catch (_) {
            return null;
        }
    }
    if (!raw || typeof raw !== "object") {
        return null;
    }
    if (raw.data !== undefined && typeof raw.data === "object" && raw.data !== null) {
        // Usage limits responses may wrap the info in `{ data: ... }`; stats always do.
        return raw.data;
    }
    return raw;
}

function toEpochMs(value) {
    if (typeof value === "number" && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === "string" && value.trim() !== "") {
        const n = Number(value);
        if (Number.isFinite(n)) {
            return n;
        }
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed)) {
            return parsed;
        }
    }
    return null;
}

function isSignedOutResponse(res) {
    if (!res || !res.ok) {
        return false;
    }
    const text = typeof res.text === "string" ? res.text.trim() : "";
    if (text === "null") {
        return true;
    }
    if (res.json && typeof res.json === "object" && res.json.workspace == null && res.json.data == null) {
        return /"data"\s*:\s*null/.test(text);
    }
    return false;
}

// ---------------------------------------------------------------------------
// Usage limits (`GET /api/experimental/usage/limits`)
// ---------------------------------------------------------------------------

function parseMeter(raw) {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const percent = Number(raw.percent);
    if (!Number.isFinite(percent)) {
        return null;
    }
    const resetsAt = toEpochMs(raw.resetsAt);
    return {
        percent: Math.min(100, Math.max(0, percent)),
        limited: raw.limited === true,
        resetsAt: resetsAt == null ? null : Math.floor(resetsAt),
    };
}

function parseGo(raw) {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const rolling = parseMeter(raw.rolling);
    const weekly = parseMeter(raw.weekly);
    const monthly = parseMeter(raw.monthly);
    if (!rolling && !weekly && !monthly) {
        return null;
    }
    return { rolling, weekly, monthly };
}

function parseBudget(raw) {
    if (!raw || typeof raw !== "object") {
        return null;
    }
    const limit = Number(raw.limit);
    const spent = Number(raw.spent);
    if (!Number.isFinite(limit) || !Number.isFinite(spent)) {
        return null;
    }
    const resetsAt = toEpochMs(raw.resetsAt);
    return {
        id: typeof raw.id === "string" && raw.id !== "" ? raw.id : "Budget",
        limit,
        spent,
        resetsAt: resetsAt == null ? null : Math.floor(resetsAt),
        picked: raw.picked === true,
    };
}

function parseLimits(raw) {
    const value = unwrap(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return null;
    }
    // A signed-out response is `{ data: null }` or `null`, both resolved before this point.
    const workspace = value.workspace && typeof value.workspace === "object" ? value.workspace : {};
    const usageUrl =
        typeof workspace.usageURL === "string" && workspace.usageURL !== ""
            ? workspace.usageURL
            : typeof workspace.usageUrl === "string" && workspace.usageUrl !== ""
              ? workspace.usageUrl
              : null;
    const go = parseGo(value.go);
    const budgets = [];
    if (Array.isArray(value.budgets)) {
        for (let i = 0; i < value.budgets.length; i++) {
            const budget = parseBudget(value.budgets[i]);
            if (budget) {
                budgets.push(budget);
            }
        }
    }
    if (!go && budgets.length === 0 && usageUrl == null) {
        return null;
    }
    return {
        workspace: {
            id: typeof workspace.id === "string" ? workspace.id : "",
            name: typeof workspace.name === "string" ? workspace.name : null,
            usageUrl,
        },
        go,
        budgets,
    };
}

// ---------------------------------------------------------------------------
// Stats and messages
// ---------------------------------------------------------------------------

function parseModelRef(raw) {
    const value = raw && typeof raw === "object" ? raw : {};
    const providerID =
        typeof value.providerID === "string"
            ? value.providerID
            : typeof value.providerId === "string"
              ? value.providerId
              : typeof value.provider === "string"
                ? value.provider
                : "";
    const variant = typeof value.variant === "string" && value.variant !== "" ? value.variant : null;
    return {
        id: typeof value.id === "string" ? value.id : typeof value.modelID === "string" ? value.modelID : "",
        providerID,
        variant,
    };
}

function modelKey(model) {
    const m = parseModelRef(model);
    return m.providerID + "\u0000" + m.id + "\u0000" + (m.variant || "");
}

function parseTokens(raw) {
    const value = raw && typeof raw === "object" ? raw : {};
    const cache = value.cache && typeof value.cache === "object" ? value.cache : {};
    return {
        input: nonNegative(value.input),
        output: nonNegative(value.output),
        reasoning: nonNegative(value.reasoning),
        cache: {
            read: nonNegative(cache.read),
            write: nonNegative(cache.write),
        },
    };
}

function emptyTokens() {
    return { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };
}

function emptyToolTotals() {
    return { calls: 0, succeeded: 0, failed: 0, unfinished: 0 };
}

function parseStats(raw) {
    const value = unwrap(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return null;
    }
    const toolsRaw = value.tools && typeof value.tools === "object" ? value.tools : {};
    const totalsRaw = toolsRaw.totals && typeof toolsRaw.totals === "object" ? toolsRaw.totals : {};
    const totals = {
        calls: nonNegative(totalsRaw.calls),
        succeeded: nonNegative(totalsRaw.succeeded),
        failed: nonNegative(totalsRaw.failed),
        unfinished: nonNegative(totalsRaw.unfinished),
    };
    const models = [];
    if (Array.isArray(value.models)) {
        for (let i = 0; i < value.models.length; i++) {
            const item = value.models[i];
            if (!item || typeof item !== "object") {
                continue;
            }
            models.push({
                model: parseModelRef(item.model),
                steps: nonNegative(item.steps),
                tokens: parseTokens(item.tokens),
                cost: nonNegative(item.cost),
            });
        }
    }
    return {
        range: value.range && typeof value.range === "object" ? value.range : null,
        sessions: nonNegative(value.sessions),
        subagents: nonNegative(value.subagents),
        prompts: nonNegative(value.prompts),
        steps: nonNegative(value.steps),
        tokens: parseTokens(value.tokens),
        cost: nonNegative(value.cost),
        tools: { mode: typeof toolsRaw.mode === "string" ? toolsRaw.mode : "summary", totals },
        activeDays: nonNegative(value.activeDays),
        streak: nonNegative(value.streak),
        activity: Array.isArray(value.activity) ? value.activity : [],
        models,
    };
}

function parseSessionList(raw) {
    const value = raw && typeof raw === "object" && Array.isArray(raw.data) ? raw.data : Array.isArray(raw) ? raw : [];
    const out = [];
    for (let i = 0; i < value.length; i++) {
        const item = value[i];
        if (item && typeof item === "object" && typeof item.id === "string" && item.id !== "") {
            out.push({ id: item.id });
        }
    }
    return out;
}

function parseMessages(raw) {
    if (Array.isArray(raw)) {
        return raw;
    }
    if (raw && typeof raw === "object" && Array.isArray(raw.data)) {
        return raw.data;
    }
    return [];
}

// Generated tokens (output + reasoning) over streaming time, matching oc-usage-tray.
function messageSpeedParts(message) {
    if (!message || typeof message !== "object") {
        return null;
    }
    const tokens = message.tokens;
    if (!tokens || typeof tokens !== "object") {
        return null;
    }
    const generated = nonNegative(tokens.output) + nonNegative(tokens.reasoning);
    if (generated <= 0) {
        return null;
    }
    const time = message.time && typeof message.time === "object" ? message.time : {};
    const firstToken = toEpochMs(time.firstToken);
    const created = toEpochMs(time.created);
    const start = firstToken != null ? firstToken : created;
    if (start == null) {
        return null;
    }
    const streamed = toEpochMs(time.streamed);
    const completed = toEpochMs(time.completed);
    let end = null;
    if (streamed != null && streamed > start) {
        end = streamed;
    } else if (completed != null && completed > start) {
        end = completed;
    }
    if (end == null) {
        return null;
    }
    const seconds = (end - start) / 1000;
    if (seconds <= 0) {
        return null;
    }
    return { tokens: generated, seconds };
}

function messageSpeed(message) {
    const parts = messageSpeedParts(message);
    return parts ? parts.tokens / parts.seconds : null;
}

// Batches are newest session first, each newest message first.
function latestSpeedFromBatches(batches) {
    if (!Array.isArray(batches)) {
        return null;
    }
    for (let i = 0; i < batches.length; i++) {
        const messages = batches[i];
        if (!Array.isArray(messages)) {
            continue;
        }
        for (let j = 0; j < messages.length; j++) {
            const speed = messageSpeed(messages[j]);
            if (speed != null && Number.isFinite(speed) && speed > 0) {
                return speed;
            }
        }
    }
    return null;
}

// entries: [{ model, tokens, seconds }] -> weighted token/s per model, fastest first.
function aggregateModelSpeeds(entries) {
    const totals = {};
    if (Array.isArray(entries)) {
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (!entry || !entry.model || !(entry.seconds > 0)) {
                continue;
            }
            const model = parseModelRef(entry.model);
            if (model.id === "") {
                continue;
            }
            const key = modelKey(model);
            let total = totals[key];
            if (!total) {
                total = { key, model, tokens: 0, seconds: 0 };
                totals[key] = total;
            }
            total.tokens += nonNegative(entry.tokens);
            total.seconds += nonNegative(entry.seconds);
        }
    }
    const keys = Object.keys(totals);
    const out = [];
    for (let i = 0; i < keys.length; i++) {
        const total = totals[keys[i]];
        if (total.seconds > 0) {
            out.push({
                key: total.key,
                model: total.model,
                displayName: fmt.modelDisplayName(total.model),
                tokensPerS: total.tokens / total.seconds,
            });
        }
    }
    out.sort(function (a, b) {
        if (b.tokensPerS !== a.tokensPerS) {
            return b.tokensPerS - a.tokensPerS;
        }
        const nameA = a.displayName;
        const nameB = b.displayName;
        if (nameA < nameB) return -1;
        if (nameA > nameB) return 1;
        return 0;
    });
    return out;
}

// ---------------------------------------------------------------------------
// Local calendar helpers (using the host's UTC offset, no local Date math)
// ---------------------------------------------------------------------------

function pad2(value) {
    return value < 10 ? "0" + value : String(value);
}

function localParts(ms, offsetFn) {
    const offsetSeconds = offsetFn(ms);
    const date = new Date(ms + offsetSeconds * 1000);
    return {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth(),
        day: date.getUTCDate(),
        weekday: date.getUTCDay(),
    };
}

function localDateStartMs(year, month, day, offsetFn) {
    const approx = Date.UTC(year, month, day);
    const offsetSeconds = offsetFn(approx);
    return approx - offsetSeconds * 1000;
}

// Start-of-period timestamps for the current local day, week (Monday), month, and year.
function localPeriodStarts(nowMs, offsetFn) {
    const p = localParts(nowMs, offsetFn);
    const dayStart = localDateStartMs(p.year, p.month, p.day, offsetFn);
    const sinceMonday = (p.weekday + 6) % 7;
    const weekDate = new Date(Date.UTC(p.year, p.month, p.day - sinceMonday));
    const weekStart = localDateStartMs(weekDate.getUTCFullYear(), weekDate.getUTCMonth(), weekDate.getUTCDate(), offsetFn);
    const monthStart = localDateStartMs(p.year, p.month, 1, offsetFn);
    const yearStart = localDateStartMs(p.year, 0, 1, offsetFn);
    return [
        { label: PERIOD_LABELS[0], from: dayStart },
        { label: PERIOD_LABELS[1], from: weekStart },
        { label: PERIOD_LABELS[2], from: monthStart },
        { label: PERIOD_LABELS[3], from: yearStart },
    ];
}

function localDateKey(ms, offsetFn) {
    const p = localParts(ms, offsetFn);
    return p.year + "-" + pad2(p.month + 1) + "-" + pad2(p.day);
}

function parseDayKey(key) {
    const parts = String(key || "").split("-");
    if (parts.length !== 3) {
        return null;
    }
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    const day = Number(parts[2]);
    if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
        return null;
    }
    return { year, month, day };
}

function addDaysKey(key, delta) {
    const p = parseDayKey(key);
    if (!p) {
        return key;
    }
    const date = new Date(Date.UTC(p.year, p.month - 1, p.day + delta));
    return date.getUTCFullYear() + "-" + pad2(date.getUTCMonth() + 1) + "-" + pad2(date.getUTCDate());
}

// ---------------------------------------------------------------------------
// Status and title bar labels
// ---------------------------------------------------------------------------

function metersList(go) {
    if (!go) {
        return [];
    }
    const out = [];
    if (go.rolling) out.push({ name: "rolling", short: "5h", long: "5-hour rolling", meter: go.rolling });
    if (go.weekly) out.push({ name: "weekly", short: "wk", long: "Weekly", meter: go.weekly });
    if (go.monthly) out.push({ name: "monthly", short: "mo", long: "Monthly", meter: go.monthly });
    return out;
}

function headlinePct(snapshot) {
    if (!snapshot || !snapshot.go) {
        return null;
    }
    const meters = metersList(snapshot.go);
    if (meters.length === 0) {
        return null;
    }
    let max = 0;
    for (let i = 0; i < meters.length; i++) {
        if (meters[i].meter.percent > max) {
            max = meters[i].meter.percent;
        }
    }
    return max;
}

function isLimited(snapshot) {
    if (!snapshot || !snapshot.go) {
        return false;
    }
    const meters = metersList(snapshot.go);
    for (let i = 0; i < meters.length; i++) {
        if (meters[i].meter.limited) {
            return true;
        }
    }
    return false;
}

function meterTone(meter) {
    if (meter.limited || meter.percent >= 90) {
        return { kind: "danger", color: "status-danger", text: "status-danger" };
    }
    if (meter.percent >= 70) {
        return { kind: "warning", color: "status-warning", text: "status-warning" };
    }
    return { kind: "ok", color: "status-success", text: "status-success" };
}

// statusSpec: taskbar dot semantics, mapped onto theme color tokens and icon names.
function statusSpec(snapshot) {
    if (!snapshot) {
        return { kind: "loading", label: "Loading", color: "text-weak", icon: "usage" };
    }
    if (snapshot.error) {
        return { kind: "offline", label: "Offline", color: "text-weak", icon: "circle-x" };
    }
    const pct = headlinePct(snapshot);
    if (pct == null) {
        return { kind: "none", label: "No limits reported", color: "status-info", icon: "status" };
    }
    if (isLimited(snapshot) || pct >= 90) {
        return {
            kind: "danger",
            label: isLimited(snapshot) ? "Limit reached" : "Usage high",
            color: "status-danger",
            icon: "warning",
        };
    }
    if (pct >= 70) {
        return { kind: "warning", label: "Usage high", color: "status-warning", icon: "circle-exclamation" };
    }
    return { kind: "ok", label: "Usage normal", color: "status-success", icon: "usage" };
}

function limitsLabel(snapshot) {
    if (!snapshot || !snapshot.go) {
        return "No limits";
    }
    const meters = metersList(snapshot.go);
    if (meters.length === 0) {
        return "No limits";
    }
    const parts = [];
    for (let i = 0; i < meters.length; i++) {
        parts.push(meters[i].short + " " + fmt.fmtPct(meters[i].meter.percent) + "%");
    }
    return parts.join(" · ");
}

// One-line summary for the title bar, matching oc-usage-tray's taskbar label.
function titlebarLabel(snapshot, metric) {
    if (!snapshot) {
        return "Token usage…";
    }
    if (snapshot.error) {
        return "OpenCode offline";
    }
    const mode = metric === "limits-speed" ? "limits-speed" : metric;
    if (mode === "limits-speed" || mode === "cycle") {
        const parts = [limitsLabel(snapshot)];
        if (snapshot.speed != null) {
            parts.push(fmt.fmtSpeed(snapshot.speed));
        }
        return parts.join(" · ");
    }
    if (mode === "limits") {
        return limitsLabel(snapshot);
    }
    if (mode === "speed") {
        return snapshot.speed != null ? fmt.fmtSpeed(snapshot.speed) : "— tok/s";
    }
    if (mode === "tokens") {
        return snapshot.today ? "Today " + fmt.fmtTokens(fmt.totalTokens(snapshot.today.tokens)) + " tokens" : "Today — tokens";
    }
    if (mode === "cost") {
        return snapshot.today ? "Today " + fmt.fmtMoney(snapshot.today.cost) : "Today —";
    }
    return limitsLabel(snapshot);
}

// Multi-line tooltip/accessible name for the title bar item.
function snapshotTitle(snapshot, nowMs, dateFn) {
    if (!snapshot) {
        return "Loading token usage";
    }
    if (snapshot.error) {
        return "OpenCode offline: " + snapshot.error + "\nClick to open Token usage";
    }
    const lines = ["OpenCode usage"];
    const meters = metersList(snapshot.go);
    if (meters.length > 0) {
        for (let i = 0; i < meters.length; i++) {
            const m = meters[i];
            let line = m.long + " " + fmt.fmtPct(m.meter.percent) + "%";
            if (m.meter.limited) {
                line = "LIMITED · " + line;
            }
            if (m.meter.resetsAt != null) {
                line += " · resets in " + fmt.fmtResetMs(m.meter.resetsAt, nowMs);
            }
            lines.push(line);
        }
        if (snapshot.go.monthly && snapshot.go.monthly.resetsAt != null && dateFn) {
            lines.push("Renews " + dateFn(snapshot.go.monthly.resetsAt));
        }
    } else {
        lines.push("No usage limits reported");
    }
    if (snapshot.budgets && snapshot.budgets.length > 0) {
        let spent = 0;
        let limit = 0;
        for (let i = 0; i < snapshot.budgets.length; i++) {
            spent += snapshot.budgets[i].spent;
            limit += snapshot.budgets[i].limit;
        }
        lines.push("Budgets: " + fmt.fmtMoney(spent) + " of " + fmt.fmtMoney(limit));
    }
    if (snapshot.today) {
        lines.push(
            "Today: " +
                fmt.fmtMoney(snapshot.today.cost) +
                " · " +
                fmt.fmtTokens(fmt.totalTokens(snapshot.today.tokens)) +
                " tokens · " +
                snapshot.today.sessions +
                " sessions"
        );
    }
    if (snapshot.speed != null) {
        lines.push("Speed: " + fmt.fmtSpeed(snapshot.speed));
    }
    if (snapshot.active) {
        lines.push("Session active");
    }
    if (snapshot.warning) {
        lines.push("Warning: " + snapshot.warning);
    }
    lines.push("Click to open Token usage");
    return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Local history
// ---------------------------------------------------------------------------

function emptyHistory() {
    return { days: {}, speed: [] };
}

function normalizeHistory(raw) {
    const out = emptyHistory();
    if (!raw || typeof raw !== "object") {
        return out;
    }
    if (raw.days && typeof raw.days === "object" && !Array.isArray(raw.days)) {
        const keys = Object.keys(raw.days).sort();
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i];
            if (!parseDayKey(key)) {
                continue;
            }
            const entry = raw.days[key];
            if (!entry || typeof entry !== "object") {
                continue;
            }
            out.days[key] = {
                tokens: nonNegative(entry.tokens),
                cost: nonNegative(entry.cost),
                sessions: nonNegative(entry.sessions),
                steps: nonNegative(entry.steps),
            };
        }
    }
    if (Array.isArray(raw.speed)) {
        for (let i = 0; i < raw.speed.length; i++) {
            const point = raw.speed[i];
            if (!point || typeof point !== "object") {
                continue;
            }
            const at = toEpochMs(point.at);
            const speed = Number(point.tokPerS != null ? point.tokPerS : point.tok_per_s);
            if (at != null && Number.isFinite(speed) && speed > 0) {
                out.speed.push({ at: Math.floor(at), tokPerS: speed });
            }
        }
        out.speed.sort(function (a, b) {
            return a.at - b.at;
        });
    }
    return out;
}

// Fold one snapshot into history: overwrite today's cumulative totals and keep one
// token/s sample per minute (latest sample wins), bounded to 24h / 1440 points.
function recordHistory(rawHistory, atMs, offsetFn, today, speed) {
    const history = normalizeHistory(rawHistory);
    const before = JSON.stringify(history);
    if (today) {
        const key = localDateKey(atMs, offsetFn);
        history.days[key] = {
            tokens: fmt.totalTokens(today.tokens),
            cost: nonNegative(today.cost),
            sessions: nonNegative(today.sessions),
            steps: nonNegative(today.steps),
        };
    }
    if (typeof speed === "number" && Number.isFinite(speed) && speed > 0) {
        const minute = Math.floor(atMs / 60000);
        const last = history.speed.length > 0 ? history.speed[history.speed.length - 1] : null;
        if (last && Math.floor(last.at / 60000) === minute) {
            if (last.tokPerS !== speed) {
                last.at = Math.floor(atMs);
                last.tokPerS = speed;
            }
        } else if (!last || atMs >= last.at) {
            history.speed.push({ at: Math.floor(atMs), tokPerS: speed });
        }
    }
    const cutoff = addDaysKey(localDateKey(atMs, offsetFn), -MAX_HISTORY_DAYS);
    const dayKeys = Object.keys(history.days);
    for (let i = 0; i < dayKeys.length; i++) {
        if (dayKeys[i] < cutoff) {
            delete history.days[dayKeys[i]];
        }
    }
    const minSpeedAt = atMs - SPEED_WINDOW_MS;
    const keptSpeed = [];
    for (let i = 0; i < history.speed.length; i++) {
        if (history.speed[i].at >= minSpeedAt) {
            keptSpeed.push(history.speed[i]);
        }
    }
    if (keptSpeed.length > MAX_SPEED_POINTS) {
        keptSpeed.splice(0, keptSpeed.length - MAX_SPEED_POINTS);
    }
    history.speed = keptSpeed;
    return { history, changed: JSON.stringify(history) !== before };
}

function dailyHistory(rawHistory, todayKey, days) {
    const history = normalizeHistory(rawHistory);
    const count = Math.max(1, Math.floor(num(days, 30)));
    const out = [];
    for (let offset = count - 1; offset >= 0; offset--) {
        const key = addDaysKey(todayKey, -offset);
        const entry = history.days[key];
        out.push({ date: key, tokens: entry ? entry.tokens : 0 });
    }
    return out;
}

function recentSpeed(rawHistory, limit) {
    const history = normalizeHistory(rawHistory);
    const count = Math.max(0, Math.floor(num(limit, 120)));
    if (count === 0) {
        return [];
    }
    return history.speed.length <= count ? history.speed.slice() : history.speed.slice(history.speed.length - count);
}

// ---------------------------------------------------------------------------
// Report view model
// ---------------------------------------------------------------------------

function buildReportView(report) {
    if (!report) {
        return null;
    }
    if (report.error) {
        return { error: report.error, warnings: [], periods: [], speeds: [], speedNote: null, models: [] };
    }
    const speedMap = {};
    const speeds = [];
    for (let i = 0; i < report.speeds.length; i++) {
        const speed = report.speeds[i];
        speedMap[speed.key] = speed.tokensPerS;
        speeds.push(speed);
    }
    const warnings = [];
    const periods = [];
    const modelsByKey = {};
    for (let index = 0; index < PERIOD_LABELS.length; index++) {
        const label = PERIOD_LABELS[index];
        const period = report.periods && report.periods[index] ? report.periods[index] : null;
        const stats = period && period.stats ? period.stats : null;
        if (!stats) {
            periods.push({
                label,
                available: false,
                tokens: 0,
                cost: 0,
                sessions: 0,
                steps: 0,
                tools: null,
            });
            const error = (period && period.error) || "No data";
            warnings.push(label + ": " + fmt.truncate(error, 120));
            continue;
        }
        const tools = stats.tools && stats.tools.totals ? stats.tools.totals : emptyToolTotals();
        periods.push({
            label,
            available: true,
            tokens: fmt.totalTokens(stats.tokens),
            cost: stats.cost,
            sessions: stats.sessions,
            prompts: stats.prompts,
            steps: stats.steps,
            tools,
        });
        for (let i = 0; i < stats.models.length; i++) {
            const usage = stats.models[i];
            const model = parseModelRef(usage.model);
            if (model.id === "") {
                continue;
            }
            const key = modelKey(model);
            let row = modelsByKey[key];
            if (!row) {
                row = {
                    key,
                    model,
                    displayName: fmt.modelDisplayName(model),
                    provider: model.providerID,
                    tokens: [0, 0, 0, 0],
                    cost: [0, 0, 0, 0],
                    steps: [0, 0, 0, 0],
                    speed: speedMap[key] != null ? speedMap[key] : null,
                };
                modelsByKey[key] = row;
            }
            row.tokens[index] += fmt.totalTokens(usage.tokens);
            row.cost[index] += nonNegative(usage.cost);
            row.steps[index] += nonNegative(usage.steps);
        }
    }
    if (report.speedError) {
        warnings.push("Token speed: " + fmt.truncate(report.speedError, 120));
    }
    const models = [];
    const modelKeys = Object.keys(modelsByKey);
    for (let i = 0; i < modelKeys.length; i++) {
        models.push(modelsByKey[modelKeys[i]]);
    }
    models.sort(function (a, b) {
        if (a.displayName < b.displayName) return -1;
        if (a.displayName > b.displayName) return 1;
        if (a.provider < b.provider) return -1;
        if (a.provider > b.provider) return 1;
        return 0;
    });
    return {
        error: null,
        warnings,
        periods,
        speeds,
        speedNote:
            speeds.length === 0 && !report.speedError ? "No completed assistant steps with timings yet." : null,
        models,
    };
}

// Sort token-speed rows for the speed table.
function sortSpeedRows(rows, column, desc) {
    const list = rows.slice();
    function primary(row) {
        if (column === "model") return row.displayName || fmt.modelDisplayName(row.model);
        if (column === "provider") return parseModelRef(row.model).providerID;
        return row.tokensPerS;
    }
    list.sort(function (a, b) {
        const va = primary(a);
        const vb = primary(b);
        let c = 0;
        if (typeof va === "number" && typeof vb === "number") {
            c = va === vb ? 0 : va < vb ? -1 : 1;
        } else {
            const sa = String(va);
            const sb = String(vb);
            c = sa === sb ? 0 : sa < sb ? -1 : 1;
        }
        if (c !== 0) {
            return desc ? -c : c;
        }
        const nameA = a.displayName || fmt.modelDisplayName(a.model);
        const nameB = b.displayName || fmt.modelDisplayName(b.model);
        if (nameA < nameB) return -1;
        if (nameA > nameB) return 1;
        if (a.key < b.key) return -1;
        if (a.key > b.key) return 1;
        return 0;
    });
    return list;
}

// Sort model rows for the selected Day/Week/Month/Year tab and column.
function sortModelRows(rows, periodIndex, column, desc) {
    const list = rows.slice();
    const index = Math.min(3, Math.max(0, Math.floor(num(periodIndex, 0))));
    function primary(row) {
        if (column === "model") return row.displayName;
        if (column === "provider") return row.provider;
        if (column === "tokens") return row.tokens[index];
        if (column === "cost") return row.cost[index];
        if (column === "steps") return row.steps[index];
        if (column === "speed") return row.speed == null ? -1 : row.speed;
        return row.tokens[index];
    }
    list.sort(function (a, b) {
        const va = primary(a);
        const vb = primary(b);
        let c = 0;
        if (typeof va === "number" && typeof vb === "number") {
            c = va === vb ? 0 : va < vb ? -1 : 1;
        } else {
            const sa = String(va);
            const sb = String(vb);
            c = sa === sb ? 0 : sa < sb ? -1 : 1;
        }
        if (c !== 0) {
            return desc ? -c : c;
        }
        if (a.displayName < b.displayName) return -1;
        if (a.displayName > b.displayName) return 1;
        if (a.provider < b.provider) return -1;
        if (a.provider > b.provider) return 1;
        return 0;
    });
    return list;
}

// ---------------------------------------------------------------------------
// TSV / CSV exports
// ---------------------------------------------------------------------------

function csvField(text, delimiter) {
    const value = String(text == null ? "" : text);
    if (value.indexOf(delimiter) >= 0 || value.indexOf('"') >= 0 || value.indexOf("\n") >= 0 || value.indexOf("\r") >= 0) {
        return '"' + value.replace(/"/g, '""') + '"';
    }
    return value;
}

function pushLine(lines, fields, delimiter) {
    const out = [];
    for (let i = 0; i < fields.length; i++) {
        out.push(csvField(fields[i], delimiter));
    }
    lines.push(out.join(delimiter));
}

function buildDelimited(viewData, report, history, todayOverride, todayKey, delimiter, newline) {
    const lines = [];
    const sep = delimiter || "\t";
    const nl = newline || "\n";
    if (!viewData) {
        pushLine(lines, ["Error", "No report loaded yet"], sep);
        return lines.join(nl) + nl;
    }
    if (viewData.error) {
        pushLine(lines, ["Error", viewData.error], sep);
        return lines.join(nl) + nl;
    }
    pushLine(lines, ["Token speed by model"], sep);
    pushLine(lines, ["Model", "Provider", "Token/s"], sep);
    for (let i = 0; i < viewData.speeds.length; i++) {
        const speed = viewData.speeds[i];
        const model = parseModelRef(speed.model);
        pushLine(lines, [fmt.modelDisplayName(model), model.providerID, speed.tokensPerS.toFixed(2)], sep);
    }
    lines.push("");
    pushLine(lines, ["Usage by period"], sep);
    pushLine(lines, ["Period", "Tokens", "Cost", "Sessions", "Steps", "Tool calls", "Tool succeeded", "Tool failed", "Tool unfinished"], sep);
    for (let i = 0; i < viewData.periods.length; i++) {
        const period = viewData.periods[i];
        if (!period.available) {
            pushLine(lines, [period.label, "—", "—", "—", "—", "—", "—", "—", "—"], sep);
            continue;
        }
        const tools = period.tools || emptyToolTotals();
        pushLine(
            lines,
            [
                period.label,
                String(period.tokens),
                period.cost.toFixed(6),
                String(period.sessions),
                String(period.steps),
                String(tools.calls),
                String(tools.succeeded),
                String(tools.failed),
                String(tools.unfinished),
            ],
            sep
        );
    }
    lines.push("");
    pushLine(lines, ["Tool reliability"], sep);
    pushLine(lines, ["Period", "Calls", "Succeeded", "Failed", "Unfinished", "Success"], sep);
    for (let i = 0; i < viewData.periods.length; i++) {
        const period = viewData.periods[i];
        const tools = period.available ? period.tools || emptyToolTotals() : null;
        const success = tools && tools.calls > 0 ? ((tools.succeeded / tools.calls) * 100).toFixed(1) + "%" : "—";
        pushLine(
            lines,
            tools
                ? [
                      period.label,
                      String(tools.calls),
                      String(tools.succeeded),
                      String(tools.failed),
                      String(tools.unfinished),
                      success,
                  ]
                : [period.label, "—", "—", "—", "—", "—"],
            sep
        );
    }
    lines.push("");
    pushLine(lines, ["Usage by model"], sep);
    pushLine(lines, ["Model", "Provider", "Period", "Tokens", "Cost", "Steps", "Token/s"], sep);
    for (let i = 0; i < viewData.models.length; i++) {
        const row = viewData.models[i];
        for (let periodIndex = 0; periodIndex < PERIOD_LABELS.length; periodIndex++) {
            if (row.tokens[periodIndex] === 0 && row.cost[periodIndex] === 0 && row.steps[periodIndex] === 0) {
                continue;
            }
            pushLine(
                lines,
                [
                    row.displayName,
                    row.provider,
                    PERIOD_LABELS[periodIndex],
                    String(row.tokens[periodIndex]),
                    row.cost[periodIndex].toFixed(6),
                    String(row.steps[periodIndex]),
                    row.speed == null ? "—" : row.speed.toFixed(2),
                ],
                sep
            );
        }
    }
    const daily = dailyHistory(history, todayKey, 30);
    if (todayOverride && daily.length > 0) {
        daily[daily.length - 1].tokens = todayOverride;
    }
    lines.push("");
    pushLine(lines, ["Daily token history"], sep);
    pushLine(lines, ["Date", "Tokens"], sep);
    for (let i = 0; i < daily.length; i++) {
        pushLine(lines, [daily[i].date, String(daily[i].tokens)], sep);
    }
    if (viewData.warnings && viewData.warnings.length > 0) {
        lines.push("");
        pushLine(lines, ["Warnings", "Message"], sep);
        for (let i = 0; i < viewData.warnings.length; i++) {
            pushLine(lines, ["Warning", viewData.warnings[i]], sep);
        }
    }
    return lines.join(nl) + nl;
}

module.exports = {
    DISPLAY_MODES,
    CYCLE_METRICS,
    REFRESH_SECONDS,
    PERIOD_LABELS,
    DEFAULT_DISPLAY,
    DEFAULT_REFRESH,
    normalizeDisplay,
    normalizeRefresh,
    resolveMetric,
    unwrap,
    toEpochMs,
    isSignedOutResponse,
    parseMeter,
    parseGo,
    parseBudget,
    parseLimits,
    parseModelRef,
    modelKey,
    parseTokens,
    parseStats,
    parseSessionList,
    parseMessages,
    messageSpeedParts,
    messageSpeed,
    latestSpeedFromBatches,
    aggregateModelSpeeds,
    localParts,
    localDateKey,
    localPeriodStarts,
    addDaysKey,
    metersList,
    headlinePct,
    isLimited,
    meterTone,
    statusSpec,
    limitsLabel,
    titlebarLabel,
    snapshotTitle,
    emptyHistory,
    normalizeHistory,
    recordHistory,
    dailyHistory,
    recentSpeed,
    buildReportView,
    sortSpeedRows,
    sortModelRows,
    csvField,
    buildDelimited,
};
