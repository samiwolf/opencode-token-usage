// UI for Token Usage: the session side panel and the settings page.
// Built from semantic @opencode/ui nodes; every color is a theme token.

const ui = require("@opencode/ui");
const fmt = require("./format");
const data = require("./data");

const view = {};

const CARD = Object.freeze({
    w: "full",
    gap: 10,
    pad: 12,
    radius: 8,
    fill: "surface-1",
    border: "border-weak",
});

const HEADING = Object.freeze({
    size: 13,
    weight: "semibold",
    color: "text-strong",
    lineHeight: 18,
});

const SUBTLE = Object.freeze({
    size: 12,
    weight: "regular",
    color: "text-weak",
    lineHeight: 16,
});

const TINY = Object.freeze({
    size: 11,
    weight: "regular",
    color: "text-weak",
    lineHeight: 14,
});

const CELL = Object.freeze({
    size: 12,
    weight: "regular",
    lineHeight: 16,
    noWrap: true,
    truncate: true,
    shrink: true,
    minW: 0,
});

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

function dot(color, size) {
    const s = size || 8;
    return ui.box({ w: s, h: s, radius: s / 2, fill: color });
}

function track(fill, color) {
    const f = Math.min(1, Math.max(0, Number(fill) || 0));
    const ink = color || "surface-inverse";
    const children = [];
    if (f > 0) {
        children.push(ui.box({ h: 8, grow: f, fill: ink }));
    }
    if (f < 1) {
        children.push(ui.spacer({ grow: 1 - f }));
    }
    return ui.row({ w: "full", h: 8, radius: 4, fill: "surface-3", clip: true }, children);
}

function card(key, children, extra) {
    const props = Object.assign({ key }, CARD, extra || {});
    // Remove undefined extras so a caller can pass e.g. `w: undefined`.
    if (extra && extra.w === undefined) {
        delete props.w;
    }
    return ui.col(props, children);
}

function sectionHead(title, description) {
    const children = [ui.text(title, HEADING)];
    if (description) {
        children.push(ui.text(description, { ...SUBTLE, wrap: true, w: "full" }));
    }
    return ui.col({ w: "full", gap: 2 }, children);
}

function banner(key, title, body, kind) {
    const accent = kind === "danger" ? "status-danger" : "status-warning";
    const bg = kind === "danger" ? "status-danger-bg" : "status-warning-bg";
    const ink = kind === "danger" ? "status-danger-strong" : "text-base";
    const lines = [ui.text(title, { size: 12, weight: "semibold", color: ink, wrap: true, w: "full" })];
    if (body) {
        lines.push(ui.text(body, { size: 12, color: ink, wrap: true, w: "full" }));
    }
    return ui.row({ key, w: "full", align: "stretch", gap: 0, radius: 6, fill: bg, clip: true }, [
        ui.box({ w: 3, fill: accent }),
        ui.col({ grow: 1, shrink: true, minW: 0, gap: 3, pad: 10 }, lines),
    ]);
}

function emptyNote(text) {
    return ui.text(text, { ...SUBTLE, wrap: true, w: "full", py: 4 });
}

function statusPill(status) {
    return ui.row({ gap: 5, align: "center" }, [
        dot(status.color, 7),
        ui.text(status.label, { size: 11, weight: "medium", color: status.kind === "offline" ? "text-weak" : status.color, noWrap: true }),
    ]);
}

// ---------------------------------------------------------------------------
// Header and metric cards
// ---------------------------------------------------------------------------

function headerNode(state) {
    const snapshot = state.snapshot;
    const status = data.statusSpec(snapshot);
    const left = [];
    const titleRow = [
        ui.icon("usage", { size: 16, color: "text-strong" }),
        ui.text("Token usage", { size: 16, weight: "semibold", color: "text-strong", lineHeight: 20 }),
    ];
    if (snapshot) {
        titleRow.push(statusPill(status));
    }
    left.push(ui.row({ gap: 7, align: "center" }, titleRow));

    let subtitle;
    if (!snapshot) {
        subtitle = "Loading limits, token speed, and today's usage…";
    } else if (snapshot.error) {
        subtitle = "Offline — " + snapshot.error + ". Check that the OpenCode server is running, then Refresh.";
    } else {
        subtitle = "OpenCode Go allowances, today's usage, and token speed · Updated " + fmt.fmtAgo(state.nowMs - snapshot.at);
    }
    left.push(ui.text(subtitle, { size: 12, color: "text-weak", wrap: true, w: "full" }));

    const busy = state.loadingQuick || state.loadingFull;
    const buttons = [
        ui.button({
            key: "token-usage-refresh",
            text: "Refresh",
            icon: "refresh",
            variant: "neutral",
            size: "small",
            loading: busy,
            disabled: busy,
            help: "Refresh limits, usage, speed, and model reports",
            onPress: state.handlers.onRefresh,
        }),
        ui.button({
            key: "token-usage-open-page",
            text: "Usage page",
            icon: "arrow-up-right",
            variant: "outline",
            size: "small",
            help: "Open the OpenCode Console usage page",
            onPress: state.handlers.onOpenUsage,
        }),
    ];
    if (state.viewData && !state.viewData.error) {
        buttons.push(
            ui.button({
                key: "token-usage-copy-tsv",
                text: "Copy TSV",
                icon: "copy",
                variant: "ghost",
                size: "small",
                help: "Copy this report as tab-separated text",
                onPress: state.handlers.onCopyTsv,
            }),
            ui.button({
                key: "token-usage-copy-csv",
                text: "Copy CSV",
                icon: "copy",
                variant: "ghost",
                size: "small",
                help: "Copy this report as CSV",
                onPress: state.handlers.onCopyCsv,
            })
        );
    }

    return ui.row(
        { w: "full", gap: 10, align: "start", justify: "between", wrap: true },
        [
            ui.col({ grow: 1, shrink: true, minW: 220, gap: 5 }, left),
            ui.row({ gap: 6, align: "center", wrap: true }, buttons),
        ]
    );
}

function kpiCard(key, label, valueText, valueNumber, sub, statusColor) {
    const labelRow = [
        ui.text(label, { size: 11, weight: "medium", color: "text-weak", noWrap: true, truncate: true, shrink: true, minW: 0, grow: 1 }),
    ];
    if (statusColor) {
        labelRow.push(dot(statusColor, 6));
    }
    return ui.col({ key, grow: 1, minW: 124, gap: 4, pad: 12, radius: 8, fill: "surface-1", border: "border-weak" }, [
        ui.row({ w: "full", gap: 6, align: "center" }, labelRow),
        ui.metric({
            value: Number.isFinite(valueNumber) ? valueNumber : 0,
            text: valueText,
            size: 20,
            weight: "semibold",
            color: "text-strong",
            lineHeight: 24,
        }),
        ui.text(sub, { size: 11, color: "text-weak", lineHeight: 14, wrap: true, maxLines: 2 }),
    ]);
}

function tokenBreakdown(today) {
    if (!today) {
        return "No stats yet";
    }
    const t = today.tokens;
    const total = fmt.totalTokens(t);
    if (total <= 0) {
        return "No tokens recorded today";
    }
    return (
        "In " +
        fmt.fmtTokens(t.input) +
        " · Out " +
        fmt.fmtTokens(t.output) +
        " · Think " +
        fmt.fmtTokens(t.reasoning) +
        " · Cache " +
        fmt.fmtTokens(t.cache.read)
    );
}

function kpiRow(state) {
    const snapshot = state.snapshot;
    const today = snapshot && !snapshot.error ? snapshot.today : null;
    const speed = snapshot ? snapshot.speed : null;
    const active = snapshot ? snapshot.active : false;
    const sessions = today ? today.sessions : 0;
    const sub =
        today != null
            ? fmt.fmtInt(today.steps) + " steps · " + fmt.fmtInt(today.prompts) + " prompts"
            : "No stats yet";
    return ui.row({ w: "full", gap: 10, wrap: true, align: "stretch" }, [
        kpiCard(
            "kpi-speed",
            "Token speed",
            speed != null ? fmt.fmtSpeed(speed) : "—",
            speed != null ? speed : 0,
            active ? "Session active · latest completed step" : "Latest completed step",
            active ? "status-success" : null
        ),
        kpiCard(
            "kpi-tokens",
            "Today tokens",
            today ? fmt.fmtTokens(fmt.totalTokens(today.tokens)) : "—",
            today ? fmt.totalTokens(today.tokens) : 0,
            tokenBreakdown(today)
        ),
        kpiCard("kpi-cost", "Today cost", today ? fmt.fmtMoney(today.cost) : "—", today ? today.cost : 0, "USD across all models"),
        kpiCard("kpi-sessions", "Sessions", today ? fmt.fmtInt(sessions) : "—", sessions, sub),
    ]);
}

// ---------------------------------------------------------------------------
// Limits and budgets
// ---------------------------------------------------------------------------

function meterRow(name, label, meter, nowMs, I18n) {
    const tone = data.meterTone(meter);
    const ink = tone.kind === "danger" ? "status-danger" : tone.kind === "warning" ? "status-warning" : "status-success";
    const pct = fmt.fmtPct(meter.percent);
    const head = [
        ui.text(label, { size: 12, weight: "medium", color: "text-strong", grow: 1, noWrap: true, truncate: true, shrink: true, minW: 0 }),
    ];
    if (meter.limited) {
        head.push(ui.text("LIMITED", { size: 11, weight: "semibold", color: "status-danger", noWrap: true }));
    }
    head.push(ui.text(pct + "%", { size: 12, weight: "semibold", color: ink, tabular: true, noWrap: true }));
    let resetLine = "Reset time not reported";
    if (meter.resetsAt != null) {
        resetLine = "Resets in " + fmt.fmtResetMs(meter.resetsAt, nowMs) + " · " + I18n.Date(meter.resetsAt, "monthDayTime");
    }
    return ui.col({ key: "meter-" + name, w: "full", gap: 5 }, [
        ui.row({ w: "full", gap: 8, align: "center" }, head),
        track(meter.percent / 100, ink),
        ui.text(resetLine, { size: 11, color: "text-weak", tabular: true, noWrap: true, truncate: true }),
    ]);
}

function limitsCard(state, shareRow) {
    const snapshot = state.snapshot;
    const meters = data.metersList(snapshot.go);
    const children = [
        sectionHead(
            "Subscription limits",
            "OpenCode Go allowance used in each rolling window. Green under 70%, amber from 70%, red at 90% or when limited."
        ),
    ];
    if (meters.length === 0) {
        children.push(
            ui.col({ w: "full", gap: 4, pad: 10, radius: 6, fill: "surface-2" }, [
                ui.text("No usage limits reported", { size: 12, weight: "medium", color: "text-strong" }),
                ui.text(
                    "Sign in to OpenCode Console or OpenCode Go in this workspace to see the 5-hour, weekly, and monthly allowances.",
                    { ...SUBTLE, wrap: true, w: "full" }
                ),
            ])
        );
        return card("limits-card", children);
    }
    for (let i = 0; i < meters.length; i++) {
        if (i > 0) {
            children.push(ui.divider({ w: "full" }));
        }
        const m = meters[i];
        children.push(meterRow(m.name, m.long, m.meter, state.nowMs, state.I18n));
    }
    return card("limits-card", children, shareRow ? { grow: 1, minW: 250 } : null);
}

function budgetsCard(state) {
    const snapshot = state.snapshot;
    const budgets = snapshot.budgets || [];
    if (budgets.length === 0) {
        return null;
    }
    const children = [
        sectionHead("Console budgets", "Spending caps reported for this OpenCode Console workspace."),
    ];
    const shown = budgets.slice(0, 5);
    for (let i = 0; i < shown.length; i++) {
        if (i > 0) {
            children.push(ui.divider({ w: "full" }));
        }
        const b = shown[i];
        const fill = b.limit > 0 ? Math.min(1, b.spent / b.limit) : 1;
        const reached = b.limit <= 0 ? false : b.spent >= b.limit;
        const color = reached ? "status-danger" : fill >= 0.9 ? "status-danger" : fill >= 0.7 ? "status-warning" : "status-success";
        const head = [
            ui.text(b.id, { size: 12, weight: "medium", color: "text-strong", grow: 1, noWrap: true, truncate: true, shrink: true, minW: 0 }),
        ];
        if (b.picked) {
            head.push(ui.badge({ text: "Active" }));
        }
        head.push(
            ui.text(fmt.fmtMoney(b.spent) + " of " + fmt.fmtMoney(b.limit), {
                size: 12,
                weight: "medium",
                color: reached ? "status-danger" : "text-base",
                tabular: true,
                noWrap: true,
            })
        );
        const row = [ui.row({ w: "full", gap: 8, align: "center" }, head), track(fill, color)];
        if (b.resetsAt != null) {
            row.push(
                ui.text(
                    "Resets in " + fmt.fmtResetMs(b.resetsAt, state.nowMs) + " · " + state.I18n.Date(b.resetsAt, "monthDayTime"),
                    { size: 11, color: "text-weak", tabular: true, noWrap: true, truncate: true }
                )
            );
        }
        children.push(ui.col({ key: "budget-" + i, w: "full", gap: 5 }, row));
    }
    if (budgets.length > shown.length) {
        children.push(ui.text("…and " + (budgets.length - shown.length) + " more budgets", { ...TINY }));
    }
    return card("budgets-card", children, { grow: 1, minW: 250 });
}

// ---------------------------------------------------------------------------
// Report tables
// ---------------------------------------------------------------------------

function textCell(text, grow, align, color, weight) {
    return ui.text(String(text), {
        ...CELL,
        grow,
        textAlign: align || "start",
        color: color || "text-base",
        weight: weight || "regular",
        tabular: align === "end",
    });
}

function headerCell(text, grow, align) {
    return ui.text(String(text), {
        ...CELL,
        size: 11,
        weight: "medium",
        color: "text-weak",
        grow,
        textAlign: align || "start",
        tabular: align === "end",
    });
}

function headerRow(cells) {
    return ui.row({ w: "full", gap: 8, px: 2, py: 3, align: "center" }, cells.map((c) => headerCell(c.text, c.grow, c.align)));
}

function sortHeaderCell(label, column, activeColumn, desc, grow, align, onPress) {
    const active = activeColumn === column;
    const arrow = active ? (desc ? " ▼" : " ▲") : "";
    return ui.row(
        {
            role: "button",
            label: "Sort by " + label,
            grow,
            shrink: true,
            minW: 0,
            align: "center",
            justify: align === "end" ? "end" : "start",
            hover: "surface-hover",
            press: "surface-press",
            radius: 4,
            py: 2,
            px: 2,
            onPress,
        },
        [
            ui.text(label + arrow, {
                size: 11,
                weight: "medium",
                color: active ? "text-strong" : "text-weak",
                noWrap: true,
                truncate: true,
                shrink: true,
                minW: 0,
            }),
        ]
    );
}

function rowWithDividers(rows) {
    const out = [];
    for (let i = 0; i < rows.length; i++) {
        if (i > 0) {
            out.push(ui.divider({ w: "full" }));
        }
        out.push(rows[i]);
    }
    return out;
}

function usagePeriodCard(state) {
    const viewData = state.viewData;
    const compact = state.width > 0 && state.width < 480;
    const children = [
        sectionHead("Usage by period", "Totals for the current local day, week (Monday start), month, and year."),
    ];
    if (!viewData || viewData.periods.length === 0) {
        children.push(emptyNote("No period usage data yet."));
        return card("period-card", children);
    }
    const header = compact
        ? [
              { text: "Period", grow: 1.1, align: "start" },
              { text: "Tokens", grow: 1.2, align: "end" },
              { text: "Cost", grow: 1, align: "end" },
          ]
        : [
              { text: "Period", grow: 1.1, align: "start" },
              { text: "Tokens", grow: 1.1, align: "end" },
              { text: "Cost", grow: 1, align: "end" },
              { text: "Sessions", grow: 0.9, align: "end" },
              { text: "Steps", grow: 0.9, align: "end" },
          ];
    const rows = [];
    for (let i = 0; i < viewData.periods.length; i++) {
        const p = viewData.periods[i];
        const cells = compact
            ? [
                  textCell(p.label, 1.1, "start", p.label === "Day" ? "text-strong" : "text-base", p.label === "Day" ? "semibold" : "regular"),
                  textCell(p.available ? fmt.fmtTokens(p.tokens) : "—", 1.2, "end", "text-base", p.label === "Day" ? "semibold" : "regular"),
                  textCell(p.available ? fmt.fmtMoney(p.cost) : "—", 1, "end"),
              ]
            : [
                  textCell(p.label, 1.1, "start", p.label === "Day" ? "text-strong" : "text-base", p.label === "Day" ? "semibold" : "regular"),
                  textCell(p.available ? fmt.fmtTokens(p.tokens) : "—", 1.1, "end", "text-base", p.label === "Day" ? "semibold" : "regular"),
                  textCell(p.available ? fmt.fmtMoney(p.cost) : "—", 1, "end"),
                  textCell(p.available ? fmt.fmtInt(p.sessions) : "—", 0.9, "end"),
                  textCell(p.available ? fmt.fmtInt(p.steps) : "—", 0.9, "end"),
              ];
        rows.push(ui.row({ key: "period-" + p.label, w: "full", gap: 8, px: 2, py: 5, align: "center" }, cells));
    }
    children.push(headerRow(header));
    const body = rowWithDividers(rows);
    for (let i = 0; i < body.length; i++) {
        children.push(body[i]);
    }
    return card("period-card", children);
}

function toolReliabilityCard(state) {
    const viewData = state.viewData;
    const compact = state.width > 0 && state.width < 480;
    const children = [sectionHead("Tool reliability", "Tool call outcomes reported for each period.")];
    if (!viewData || viewData.periods.length === 0) {
        children.push(emptyNote("No tool data yet."));
        return card("tools-card", children);
    }
    const header = compact
        ? [
              { text: "Period", grow: 1.1, align: "start" },
              { text: "Calls", grow: 0.9, align: "end" },
              { text: "Failed", grow: 0.9, align: "end" },
              { text: "Success", grow: 1, align: "end" },
          ]
        : [
              { text: "Period", grow: 1.1, align: "start" },
              { text: "Calls", grow: 0.9, align: "end" },
              { text: "Succeeded", grow: 1, align: "end" },
              { text: "Failed", grow: 0.9, align: "end" },
              { text: "Unfinished", grow: 1, align: "end" },
              { text: "Success", grow: 0.9, align: "end" },
          ];
    const rows = [];
    for (let i = 0; i < viewData.periods.length; i++) {
        const p = viewData.periods[i];
        const tools = p.available ? p.tools : null;
        const success =
            tools && tools.calls > 0 ? (tools.succeeded / tools.calls) * 100 : null;
        const successText = success == null ? "—" : success.toFixed(1) + "%";
        const successColor = success == null ? "text-weak" : success >= 95 ? "status-success" : success >= 80 ? "status-warning" : "status-danger";
        let cells;
        if (compact) {
            cells = [
                textCell(p.label, 1.1, "start", p.label === "Day" ? "text-strong" : "text-base", p.label === "Day" ? "semibold" : "regular"),
                textCell(tools ? fmt.fmtInt(tools.calls) : "—", 0.9, "end"),
                textCell(tools ? fmt.fmtInt(tools.failed) : "—", 0.9, "end", tools && tools.failed > 0 ? "status-danger" : "text-base"),
                textCell(successText, 1, "end", successColor, "medium"),
            ];
        } else {
            cells = [
                textCell(p.label, 1.1, "start", p.label === "Day" ? "text-strong" : "text-base", p.label === "Day" ? "semibold" : "regular"),
                textCell(tools ? fmt.fmtInt(tools.calls) : "—", 0.9, "end"),
                textCell(tools ? fmt.fmtInt(tools.succeeded) : "—", 1, "end"),
                textCell(tools ? fmt.fmtInt(tools.failed) : "—", 0.9, "end", tools && tools.failed > 0 ? "status-danger" : "text-base"),
                textCell(tools ? fmt.fmtInt(tools.unfinished) : "—", 1, "end"),
                textCell(successText, 0.9, "end", successColor, "medium"),
            ];
        }
        rows.push(ui.row({ key: "tools-" + p.label, w: "full", gap: 8, px: 2, py: 5, align: "center" }, cells));
    }
    children.push(headerRow(header));
    const body = rowWithDividers(rows);
    for (let i = 0; i < body.length; i++) {
        children.push(body[i]);
    }
    return card("tools-card", children);
}

function speedCard(state) {
    const viewData = state.viewData;
    const compact = state.width > 0 && state.width < 480;
    const uiState = state.uiState;
    const children = [
        sectionHead("Token speed by model", "Weighted average generation speed from completed assistant steps."),
    ];
    if (!viewData) {
        children.push(emptyNote("Loading token speed…"));
        return card("speed-card", children);
    }
    if (viewData.speeds.length === 0) {
        children.push(emptyNote(viewData.speedNote || (viewData.error ? "Token speed is unavailable." : "No token speed data.")));
        return card("speed-card", children);
    }
    const rowsSorted = data.sortSpeedRows(viewData.speeds, uiState.speedCol, uiState.speedDesc);
    const header = compact
        ? [
              sortHeaderCell("Model", "model", uiState.speedCol, uiState.speedDesc, 1.6, "start", () => state.handlers.onSortSpeed("model")),
              sortHeaderCell("Token/s", "speed", uiState.speedCol, uiState.speedDesc, 1, "end", () => state.handlers.onSortSpeed("speed")),
          ]
        : [
              sortHeaderCell("Model", "model", uiState.speedCol, uiState.speedDesc, 1.5, "start", () => state.handlers.onSortSpeed("model")),
              sortHeaderCell("Provider", "provider", uiState.speedCol, uiState.speedDesc, 1, "start", () => state.handlers.onSortSpeed("provider")),
              sortHeaderCell("Token/s", "speed", uiState.speedCol, uiState.speedDesc, 1, "end", () => state.handlers.onSortSpeed("speed")),
          ];
    children.push(ui.row({ w: "full", gap: 8, px: 2, py: 3, align: "center" }, header));
    const rows = [];
    for (let i = 0; i < rowsSorted.length; i++) {
        const s = rowsSorted[i];
        const model = data.parseModelRef(s.model);
        const name = s.displayName || fmt.modelDisplayName(model);
        const cells = compact
            ? [
                  textCell(name, 1.6, "start", "text-base", "medium"),
                  textCell(fmt.fmtSpeed(s.tokensPerS), 1, "end"),
              ]
            : [
                  textCell(name, 1.5, "start", "text-base", "medium"),
                  textCell(model.providerID, 1, "start", "text-weak"),
                  textCell(fmt.fmtSpeed(s.tokensPerS), 1, "end"),
              ];
        rows.push(ui.row({ key: "speed-" + s.key, w: "full", gap: 8, px: 2, py: 5, align: "center" }, cells));
    }
    const body = rowWithDividers(rows);
    for (let i = 0; i < body.length; i++) {
        children.push(body[i]);
    }
    return card("speed-card", children);
}

function modelExpanded(row) {
    const lines = [];
    for (let i = 0; i < data.PERIOD_LABELS.length; i++) {
        lines.push(
            ui.row({ key: "expanded-" + i, w: "full", gap: 8, align: "center" }, [
                ui.text(data.PERIOD_LABELS[i], { size: 11, weight: "medium", color: "text-weak", w: 54 }),
                ui.text(fmt.fmtTokens(row.tokens[i]) + " tokens", { size: 11, color: "text-base", grow: 1, tabular: true, noWrap: true }),
                ui.text(fmt.fmtMoney(row.cost[i]), { size: 11, color: "text-base", tabular: true, noWrap: true }),
                ui.text(fmt.fmtInt(row.steps[i]) + " steps", { size: 11, color: "text-weak", tabular: true, noWrap: true, w: 64, textAlign: "end" }),
            ])
        );
    }
    return ui.col({ key: "expanded-" + row.key, w: "full", gap: 4, px: 12, py: 8, radius: 6, fill: "surface-2" }, lines);
}

function usageByModelCard(state) {
    const viewData = state.viewData;
    const uiState = state.uiState;
    const compact = state.width > 0 && state.width < 480;
    const children = [
        sectionHead("Usage by model", "Tokens, cost, and steps per model for the selected period. Click headers to sort, rows to expand."),
    ];
    if (!viewData) {
        children.push(emptyNote("Loading model usage…"));
        return card("models-card", children);
    }
    const tabs = [];
    for (let i = 0; i < data.PERIOD_LABELS.length; i++) {
        const selected = uiState.periodIndex === i;
        tabs.push(
            ui.button({
                key: "models-tab-" + i,
                text: data.PERIOD_LABELS[i],
                size: "small",
                variant: selected ? "neutral" : "ghost",
                pressed: selected,
                onPress: () => state.handlers.onSelectPeriod(i),
            })
        );
    }
    children.push(
        ui.row({ w: "full", gap: 10, align: "center", justify: "between", wrap: true }, [
            ui.row({ gap: 4, align: "center", wrap: true }, tabs),
            ui.text(
                viewData.models.length + (viewData.models.length === 1 ? " model" : " models") + " in the report",
                { ...TINY }
            ),
        ])
    );
    if (viewData.models.length === 0) {
        children.push(emptyNote("No model usage in the selected periods."));
        return card("models-card", children);
    }
    const periodIndex = uiState.periodIndex;
    const sorted = data.sortModelRows(viewData.models, periodIndex, uiState.usageCol, uiState.usageDesc);
    const onSort = state.handlers.onSortUsage;
    const header = compact
        ? [
              sortHeaderCell("Model", "model", uiState.usageCol, uiState.usageDesc, 1.7, "start", () => onSort("model")),
              sortHeaderCell("Tokens", "tokens", uiState.usageCol, uiState.usageDesc, 1, "end", () => onSort("tokens")),
              sortHeaderCell("Cost", "cost", uiState.usageCol, uiState.usageDesc, 0.9, "end", () => onSort("cost")),
              sortHeaderCell("Token/s", "speed", uiState.usageCol, uiState.usageDesc, 0.9, "end", () => onSort("speed")),
          ]
        : [
              sortHeaderCell("Model", "model", uiState.usageCol, uiState.usageDesc, 1.6, "start", () => onSort("model")),
              sortHeaderCell("Provider", "provider", uiState.usageCol, uiState.usageDesc, 1, "start", () => onSort("provider")),
              sortHeaderCell("Tokens", "tokens", uiState.usageCol, uiState.usageDesc, 1, "end", () => onSort("tokens")),
              sortHeaderCell("Cost", "cost", uiState.usageCol, uiState.usageDesc, 0.9, "end", () => onSort("cost")),
              sortHeaderCell("Steps", "steps", uiState.usageCol, uiState.usageDesc, 0.7, "end", () => onSort("steps")),
              sortHeaderCell("Token/s", "speed", uiState.usageCol, uiState.usageDesc, 0.9, "end", () => onSort("speed")),
          ];
    children.push(ui.row({ w: "full", gap: 8, px: 2, py: 3, align: "center" }, header));

    for (let i = 0; i < sorted.length; i++) {
        const row = sorted[i];
        const expanded = uiState.expanded === row.key;
        const chevron = ui.icon(expanded ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" });
        const modelCell = ui.row(
            { grow: compact ? 1.7 : 1.6, shrink: true, minW: 0, gap: 3, align: "center", justify: "start" },
            [
                chevron,
                ui.text(row.displayName, { ...CELL, weight: "medium", color: "text-strong", grow: 1 }),
            ]
        );
        const cells = [modelCell];
        if (!compact) {
            cells.push(textCell(row.provider, 1, "start", "text-weak"));
        }
        cells.push(textCell(fmt.fmtTokens(row.tokens[periodIndex]), 1, "end", "text-base", "medium"));
        cells.push(textCell(fmt.fmtMoney(row.cost[periodIndex]), 0.9, "end"));
        if (!compact) {
            cells.push(textCell(fmt.fmtInt(row.steps[periodIndex]), 0.7, "end"));
        }
        cells.push(textCell(row.speed == null ? "—" : fmt.fmtSpeed(row.speed), 0.9, "end"));
        children.push(
            ui.row(
                {
                    key: "model-row-" + row.key,
                    role: "button",
                    label: (expanded ? "Collapse " : "Expand ") + row.displayName,
                    w: "full",
                    gap: 8,
                    px: 4,
                    py: 5,
                    radius: 4,
                    align: "center",
                    hover: "surface-hover",
                    press: "surface-press",
                    onPress: () => state.handlers.onToggleExpand(row.key),
                },
                cells
            )
        );
        if (expanded) {
            children.push(modelExpanded(row));
        }
        if (i < sorted.length - 1) {
            children.push(ui.divider({ w: "full" }));
        }
    }
    return card("models-card", children);
}

// ---------------------------------------------------------------------------
// Local history charts
// ---------------------------------------------------------------------------

function tokenChart(daily) {
    let max = 1;
    let total = 0;
    for (let i = 0; i < daily.length; i++) {
        if (daily[i].tokens > max) max = daily[i].tokens;
        total += daily[i].tokens;
    }
    const bars = [];
    for (let i = 0; i < daily.length; i++) {
        const d = daily[i];
        const h = d.tokens > 0 ? Math.max(3, Math.round((d.tokens / max) * 64)) : 2;
        bars.push(
            ui.col({ key: "day-" + d.date, grow: 1, h: 64, justify: "end" }, [
                ui.box({
                    w: "full",
                    h,
                    radius: 2,
                    fill: d.tokens > 0 ? "status-info" : "surface-3",
                    help: fmt.fmtDayKey(d.date) + " · " + fmt.fmtInt(d.tokens) + " tokens",
                }),
            ])
        );
    }
    return ui.col({ w: "full", gap: 5 }, [
        ui.row({ w: "full", h: 64, gap: 2, align: "end" }, bars),
        ui.row({ w: "full", gap: 8, align: "center", justify: "between" }, [
            ui.text(fmt.fmtDayKey(daily[0].date), { size: 10, color: "text-weaker", noWrap: true }),
            ui.text("max " + fmt.fmtTokens(max) + " · total " + fmt.fmtTokens(total), { size: 10, color: "text-weaker", tabular: true, noWrap: true }),
            ui.text(fmt.fmtDayKey(daily[daily.length - 1].date), { size: 10, color: "text-weaker", noWrap: true }),
        ]),
    ]);
}

function speedChart(points, I18n) {
    let max = 0.0001;
    for (let i = 0; i < points.length; i++) {
        if (points[i].tokPerS > max) max = points[i].tokPerS;
    }
    const bars = [];
    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const h = Math.max(3, Math.round((p.tokPerS / max) * 64));
        bars.push(
            ui.col({ key: "speed-" + i, grow: 1, h: 64, justify: "end" }, [
                ui.box({
                    w: "full",
                    h,
                    radius: 2,
                    fill: "accent",
                    help: I18n.Date(p.at, "monthDayTime") + " · " + fmt.fmtSpeed(p.tokPerS),
                }),
            ])
        );
    }
    return ui.col({ w: "full", gap: 5 }, [
        ui.row({ w: "full", h: 64, gap: 2, align: "end" }, bars),
        ui.row({ w: "full", gap: 8, align: "center", justify: "between" }, [
            ui.text(I18n.Date(points[0].at, "time"), { size: 10, color: "text-weaker", noWrap: true }),
            ui.text("max " + fmt.fmtSpeed(max) + " · " + points.length + (points.length === 1 ? " sample" : " samples"), {
                size: 10,
                color: "text-weaker",
                tabular: true,
                noWrap: true,
            }),
            ui.text(I18n.Date(points[points.length - 1].at, "time"), { size: 10, color: "text-weaker", noWrap: true }),
        ]),
    ]);
}

function historyCard(state) {
    const rawHistory = state.history;
    const daily = data.dailyHistory(rawHistory, state.todayKey, 30);
    if (state.todayOverride != null && daily.length > 0) {
        daily[daily.length - 1].tokens = state.todayOverride;
    }
    const speedPoints = data.recentSpeed(rawHistory, 120);
    const children = [
        sectionHead("Local history", "Recorded locally while the plugin runs: daily token totals and one token/s sample per minute."),
        ui.col({ w: "full", gap: 4 }, [
            ui.text("Tokens per day · last 30 days", { ...TINY, weight: "medium", color: "text-muted" }),
            tokenChart(daily),
        ]),
    ];
    if (speedPoints.length === 0) {
        children.push(ui.text("Token/s · collecting speed samples…", { ...TINY, color: "text-weaker" }));
    } else {
        children.push(
            ui.col({ w: "full", gap: 4 }, [
                ui.text("Token/s · recent samples", { ...TINY, weight: "medium", color: "text-muted" }),
                speedChart(speedPoints, state.I18n),
            ])
        );
    }
    return card("history-card", children);
}

function reportSection(state) {
    const viewData = state.viewData;
    if (!state.report && state.snapshot && state.snapshot.error) {
        return null;
    }
    const children = [];
    children.push(ui.text("Detailed report", { size: 14, weight: "semibold", color: "text-strong", lineHeight: 18 }));
    if (!state.report && state.loadingFull) {
        children.push(
            card("report-loading", [
                ui.shimmer("Loading period totals, tool reliability, and model speed…", { ...SUBTLE }),
            ])
        );
        return ui.col({ w: "full", gap: 10 }, children);
    }
    if (!state.report) {
        children.push(
            card("report-empty", [
                emptyNote("No detailed report loaded yet."),
                ui.button({
                    key: "report-load",
                    text: "Load report",
                    icon: "refresh",
                    size: "small",
                    variant: "neutral",
                    loading: state.loadingFull,
                    onPress: state.handlers.onRefreshReport,
                }),
            ])
        );
        return ui.col({ w: "full", gap: 10 }, children);
    }
    if (viewData && viewData.error) {
        children.push(
            card("report-error", [
                ui.text("Could not load the detailed report", { size: 13, weight: "semibold", color: "text-strong" }),
                ui.text(viewData.error, { ...SUBTLE, wrap: true, w: "full" }),
                ui.button({
                    key: "report-retry",
                    text: "Retry",
                    icon: "refresh",
                    size: "small",
                    variant: "neutral",
                    loading: state.loadingFull,
                    onPress: state.handlers.onRefreshReport,
                }),
            ])
        );
        return ui.col({ w: "full", gap: 10 }, children);
    }
    if (viewData && viewData.warnings.length > 0) {
        children.push(banner("report-warning", "Some report sections are incomplete", viewData.warnings.join(" · "), "warning"));
    }
    children.push(usagePeriodCard(state));
    children.push(toolReliabilityCard(state));
    children.push(speedCard(state));
    children.push(usageByModelCard(state));
    children.push(historyCard(state));
    return ui.col({ w: "full", gap: 10 }, children);
}

view.renderPanel = function (state) {
    const snapshot = state.snapshot;
    const children = [headerNode(state)];
    if (snapshot && snapshot.warning) {
        children.push(banner("quick-warning", "Some live data could not be refreshed", snapshot.warning, "warning"));
    }
    if (!snapshot) {
        children.push(card("initial-loading", [ui.shimmer("Loading usage data…", { ...SUBTLE })]));
    } else if (snapshot.error) {
        children.push(
            card("offline-card", [
                ui.text("OpenCode offline", { size: 14, weight: "semibold", color: "text-strong" }),
                ui.text(snapshot.error, { ...SUBTLE, wrap: true, w: "full" }),
                ui.text(
                    "Token Usage reads limits, today's stats, and token speed from the active OpenCode server. Start or reconnect the server, then press Refresh.",
                    { ...TINY, wrap: true, w: "full" }
                ),
            ])
        );
    } else {
        children.push(kpiRow(state));
        const budgets = budgetsCard(state);
        if (budgets) {
            children.push(ui.row({ w: "full", gap: 10, align: "start", wrap: true }, [limitsCard(state, true), budgets]));
        } else {
            children.push(limitsCard(state, false));
        }
    }
    const details = reportSection(state);
    if (details) {
        children.push(details);
    }
    children.push(
        ui.text(
            "Data comes from the local OpenCode server. Title bar summary, refresh interval, and history can be changed in Settings › Token Usage.",
            { size: 11, color: "text-weaker", wrap: true, w: "full" }
        )
    );
    return ui.col({ key: "token-usage-panel", w: "full", h: "full", fill: "bg-base", scrollY: true }, [
        ui.col({ w: "full", pad: 16, gap: 14 }, children),
    ]);
};

// ---------------------------------------------------------------------------
// Settings page
// ---------------------------------------------------------------------------

view.renderSettings = function (state) {
    const ui_ = ui;
    const displayOptions = data.DISPLAY_MODES.map((m) => ({ value: m.value, label: m.label }));
    const intervalOptions = data.REFRESH_SECONDS.map((s) => ({ value: String(s), label: fmt.fmtInterval(s) }));
    return ui_.col({ key: "token-usage-settings", w: "full", maxW: 720, pad: 16, gap: 14 }, [
        ui_.col({ gap: 4, w: "full" }, [
            ui_.text("Token Usage", { size: 18, weight: "semibold", color: "text-strong" }),
            ui_.text(
                "Choose what the title bar pill shows and how often usage refreshes. While a session is active, live data refreshes at least every 5 seconds.",
                { ...SUBTLE, wrap: true, w: "full" }
            ),
        ]),
        ui_.settingsList({ title: "Title bar" }, [
            ui_.settingsRow(
                {
                    id: "display",
                    title: "Title bar summary",
                    description: "What the pill at the end of the title bar shows. Cycle rotates limits, speed, today's tokens, and today's cost every 5 seconds.",
                },
                ui_.select({
                    key: "display-select",
                    w: 220,
                    value: state.display,
                    options: displayOptions,
                    onChange: state.handlers.onDisplayChange,
                })
            ),
            ui_.settingsRow(
                {
                    id: "refresh",
                    title: "Refresh interval",
                    description: "How often limits, today's usage, and token speed are polled while idle. Active sessions poll every 5 seconds.",
                },
                ui_.select({
                    key: "refresh-select",
                    w: 160,
                    value: String(state.refreshSeconds),
                    options: intervalOptions,
                    onChange: state.handlers.onRefreshChange,
                })
            ),
        ]),
        ui_.settingsList({ title: "Local history" }, [
            ui_.settingsRow(
                {
                    id: "history",
                    title: "Clear local history",
                    description: "Removes the local daily token totals and token/s samples used for the two history charts.",
                },
                ui_.button({
                    key: "clear-history",
                    text: "Clear history",
                    variant: "outline",
                    size: "small",
                    disabled: state.historyEmpty,
                    onPress: state.handlers.onClearHistory,
                })
            ),
        ]),
        ui_.text(
            "Commands: “Token usage: Toggle panel” (Ctrl/Cmd+Shift+U or /tokens), “Token usage: Refresh now”, and “Token usage: Open usage page”.",
            { size: 11, color: "text-weaker", wrap: true, w: "full" }
        ),
    ]);
};

module.exports = view;
