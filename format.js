// Formatting helpers shared by the title bar label, the panel, exports and tests.
// The output mirrors the oc-usage-tray taskbar widget so both tools read the same.

function fmtPct(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) {
        return "0";
    }
    return String(Math.round(Math.min(100, Math.max(0, n))));
}

function fmtMoney(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) {
        return "$0.00";
    }
    if (Math.abs(n) >= 1000) {
        return "$" + (n / 1000).toFixed(1) + "k";
    }
    return "$" + n.toFixed(2);
}

function fmtTokens(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
        return "0";
    }
    if (n >= 1000000000) {
        return (n / 1000000000).toFixed(1) + "B";
    }
    if (n >= 1000000) {
        return (n / 1000000).toFixed(1) + "M";
    }
    if (n >= 10000) {
        return Math.round(n / 1000) + "K";
    }
    return String(Math.floor(n));
}

function fmtSpeed(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
        return "—";
    }
    if (n >= 100) {
        return Math.round(n) + " tok/s";
    }
    return n.toFixed(1) + " tok/s";
}

// Whole number with grouping, for exact counts in tables and exports.
function fmtInt(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
        return "0";
    }
    return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// Countdown like "2d 3h", "4h 12m", "9m" or "now".
function fmtResetMs(resetsAt, nowMs) {
    const end = Number(resetsAt);
    const now = Number(nowMs);
    if (!Number.isFinite(end)) {
        return "";
    }
    const secs = Math.round((end - (Number.isFinite(now) ? now : 0)) / 1000);
    if (secs <= 0) {
        return "now";
    }
    const days = Math.floor(secs / 86400);
    const hours = Math.floor((secs % 86400) / 3600);
    const minutes = Math.floor((secs % 3600) / 60);
    if (days > 0) {
        return days + "d " + hours + "h";
    }
    if (hours > 0) {
        return hours + "h " + minutes + "m";
    }
    return minutes + "m";
}

function fmtDuration(seconds) {
    const s = Number(seconds);
    if (!Number.isFinite(s) || s <= 0) {
        return "0s";
    }
    if (s < 10) {
        return s.toFixed(1) + "s";
    }
    if (s < 60) {
        return Math.round(s) + "s";
    }
    const m = Math.floor(s / 60);
    const rem = Math.round(s % 60);
    return m + "m " + rem + "s";
}

function fmtAgo(elapsedMs) {
    const ms = Number(elapsedMs);
    if (!Number.isFinite(ms) || ms < 5000) {
        return "just now";
    }
    if (ms < 60000) {
        return Math.floor(ms / 1000) + "s ago";
    }
    if (ms < 3600000) {
        return Math.floor(ms / 60000) + "m ago";
    }
    return Math.floor(ms / 3600000) + "h ago";
}

function fmtInterval(seconds) {
    const s = Number(seconds);
    if (!Number.isFinite(s)) {
        return "60 sec";
    }
    if (s >= 60 && s % 60 === 0) {
        return Math.floor(s / 60) + " min";
    }
    return Math.floor(s) + " sec";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-12-18" -> "Dec 18", without constructing a Date so the local day never shifts.
function fmtDayKey(key) {
    const text = String(key || "");
    const parts = text.split("-");
    if (parts.length !== 3) {
        return text;
    }
    const month = Number(parts[1]);
    const day = Number(parts[2]);
    if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= 31)) {
        return text;
    }
    return MONTHS[month - 1] + " " + day;
}

function truncate(text, max) {
    const value = String(text == null ? "" : text);
    if (value.length <= max) {
        return value;
    }
    return value.slice(0, Math.max(0, max - 1)) + "…";
}

function totalTokens(tokens) {
    if (!tokens || typeof tokens !== "object") {
        return 0;
    }
    const n = (v) => {
        const x = Number(v);
        return Number.isFinite(x) && x > 0 ? x : 0;
    };
    const cache = tokens.cache && typeof tokens.cache === "object" ? tokens.cache : {};
    return n(tokens.input) + n(tokens.output) + n(tokens.reasoning) + n(cache.read);
}

function modelDisplayName(model) {
    if (!model || typeof model !== "object") {
        return "";
    }
    const id = String(model.id || "");
    const variant = model.variant == null ? "" : String(model.variant);
    if (variant !== "" && variant !== "default") {
        return id + " (" + variant + ")";
    }
    return id;
}

module.exports = {
    fmtPct,
    fmtMoney,
    fmtTokens,
    fmtSpeed,
    fmtInt,
    fmtResetMs,
    fmtDuration,
    fmtAgo,
    fmtInterval,
    fmtDayKey,
    truncate,
    totalTokens,
    modelDisplayName,
    MONTHS,
};
