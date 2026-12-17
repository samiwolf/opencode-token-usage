const test = require("node:test");
const assert = require("node:assert/strict");
const fmt = require("../format");
const data = require("../data");

test("formatting matches oc-usage-tray", () => {
    assert.equal(fmt.fmtTokens(0), "0");
    assert.equal(fmt.fmtTokens(9999), "9999");
    assert.equal(fmt.fmtTokens(10000), "10K");
    assert.equal(fmt.fmtTokens(1540000), "1.5M");
    assert.equal(fmt.fmtTokens(2300000000), "2.3B");
    assert.equal(fmt.fmtMoney(0), "$0.00");
    assert.equal(fmt.fmtMoney(0.198), "$0.20");
    assert.equal(fmt.fmtMoney(1234.5), "$1.2k");
    assert.equal(fmt.fmtSpeed(103.4), "103 tok/s");
    assert.equal(fmt.fmtSpeed(42.26), "42.3 tok/s");
    assert.equal(fmt.fmtSpeed(9.99), "10.0 tok/s");
    assert.equal(fmt.fmtSpeed(0), "—");
    assert.equal(fmt.fmtSpeed(NaN), "—");
    assert.equal(fmt.fmtPct(-3), "0");
    assert.equal(fmt.fmtPct(142), "100");
    assert.equal(fmt.fmtPct(42.4), "42");
    assert.equal(fmt.fmtResetMs(1000 + 2 * 86400000 + 3 * 3600000, 1000), "2d 3h");
    assert.equal(fmt.fmtResetMs(1000 + 4 * 3600000 + 12 * 60000, 1000), "4h 12m");
    assert.equal(fmt.fmtResetMs(1000 + 10 * 60000 + 30000, 1000), "10m");
    assert.equal(fmt.fmtResetMs(500, 1000), "now");
    assert.equal(fmt.fmtDayKey("2026-12-18"), "Dec 18");
    assert.equal(fmt.fmtDayKey("bad"), "bad");
    assert.equal(fmt.modelDisplayName({ id: "glm-5.3", variant: "default" }), "glm-5.3");
    assert.equal(fmt.modelDisplayName({ id: "glm-5.3", variant: "her" }), "glm-5.3 (her)");
    assert.equal(fmt.modelDisplayName({ id: "glm-5.3", variant: null }), "glm-5.3");
    assert.equal(fmt.fmtInterval(60), "1 min");
    assert.equal(fmt.fmtInterval(30), "30 sec");
    assert.equal(fmt.fmtAgo(2000), "just now");
    assert.equal(fmt.fmtAgo(42000), "42s ago");
    assert.equal(fmt.fmtAgo(120000), "2m ago");
});

test("local period starts use local midnight, Monday week start, month and year", () => {
    const offsetFn = () => -5 * 3600; // UTC-5
    const nowMs = Date.UTC(2026, 11, 18, 20, 30, 0); // Dec 18 2026 15:30 local (Friday)
    const starts = data.localPeriodStarts(nowMs, offsetFn);
    assert.deepEqual(
        starts.map((s) => s.label),
        ["Day", "Week", "Month", "Year"]
    );
    assert.equal(new Date(starts[0].from).toISOString(), "2026-12-18T05:00:00.000Z");
    assert.equal(new Date(starts[1].from).toISOString(), "2026-12-14T05:00:00.000Z");
    assert.equal(new Date(starts[2].from).toISOString(), "2026-12-01T05:00:00.000Z");
    assert.equal(new Date(starts[3].from).toISOString(), "2026-01-01T05:00:00.000Z");
    assert.equal(data.localDateKey(nowMs, offsetFn), "2026-12-18");
    assert.equal(data.localDateKey(Date.UTC(2026, 11, 18, 3, 0, 0), offsetFn), "2026-12-17");
});

test("day keys step across month and year boundaries", () => {
    assert.equal(data.addDaysKey("2026-12-31", 1), "2027-01-01");
    assert.equal(data.addDaysKey("2026-03-01", -1), "2026-02-28");
    assert.equal(data.addDaysKey("2024-03-01", -1), "2024-02-29");
});

test("parseLimits handles wrapped limits with Go meters, budgets, and ISO reset strings", () => {
    const raw = {
        data: {
            workspace: { id: "ws_1", name: "Acme", usageURL: "https://opencode.ai/console/ws_1" },
            go: {
                rolling: { percent: 42.4, limited: false, resetsAt: "2026-12-18T20:00:00Z" },
                weekly: { percent: 12, limited: false, resetsAt: 1790000000000 },
                monthly: { percent: 5, limited: false, resetsAt: 1790000000000 },
            },
            budgets: [
                { id: "team", limit: 50, spent: 12.5, resetsAt: "2026-12-31T00:00:00Z", picked: true },
                { id: "bad" },
            ],
        },
    };
    const info = data.parseLimits(raw);
    assert.ok(info);
    assert.equal(info.workspace.usageUrl, "https://opencode.ai/console/ws_1");
    assert.equal(info.go.rolling.percent, 42.4);
    assert.equal(info.go.rolling.resetsAt, Date.parse("2026-12-18T20:00:00Z"));
    assert.equal(info.budgets.length, 1);
    assert.equal(info.budgets[0].picked, true);
    assert.equal(data.parseLimits(null), null);
    assert.equal(data.parseLimits({ data: null }), null);
    assert.equal(data.isSignedOutResponse({ ok: true, text: "null", json: null }), true);
    assert.equal(data.isSignedOutResponse({ ok: true, text: '{"data":null}', json: { data: null } }), true);
    assert.equal(data.isSignedOutResponse({ ok: true, text: "{}", json: {} }), false);
});

test("parseLimits accepts a subset of meters and clamped percentages", () => {
    const info = data.parseLimits({
        workspace: { usageURL: "https://example.test/usage" },
        go: { rolling: { percent: 140, limited: true, resetsAt: 1000 } },
        budgets: [],
    });
    assert.equal(info.go.rolling.percent, 100);
    assert.equal(info.go.rolling.limited, true);
    assert.equal(info.go.weekly, null);
    assert.equal(info.go.monthly, null);
});

test("parseStats totals input + output + reasoning + cache read and keeps tool totals", () => {
    const stats = data.parseStats({
        data: {
            sessions: 2,
            prompts: 3,
            steps: 7,
            tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 300, write: 9 } },
            cost: 0.25,
            tools: { mode: "summary", totals: { calls: 12, succeeded: 10, failed: 1, unfinished: 1 } },
            models: [
                {
                    model: { id: "glm-5.3", providerID: "opencode-go", variant: "default" },
                    steps: 4,
                    tokens: { input: 10, output: 2, reasoning: 1, cache: { read: 30, write: 0 } },
                    cost: 0.01,
                },
            ],
        },
    });
    assert.ok(stats);
    assert.equal(fmt.totalTokens(stats.tokens), 425);
    assert.equal(stats.tools.totals.calls, 12);
    assert.equal(stats.tools.totals.succeeded, 10);
    assert.equal(stats.tools.totals.failed, 1);
    assert.equal(stats.tools.totals.unfinished, 1);
    assert.equal(stats.models.length, 1);
    assert.equal(fmt.modelDisplayName(stats.models[0].model), "glm-5.3");
    assert.equal(fmt.totalTokens(stats.models[0].tokens), 43);
    assert.equal(data.parseStats(null), null);
});

test("message speed uses output + reasoning over stream time, falling back to completed", () => {
    const msg = (time, output, reasoning) => ({
        model: { id: "m", providerID: "p" },
        time,
        tokens: { output, reasoning },
    });
    const complete = msg({ created: 500, firstToken: 1000, streamed: 5000, completed: 5400 }, 300, 100);
    assert.deepEqual(data.messageSpeedParts(complete), { tokens: 400, seconds: 4 });
    assert.equal(data.messageSpeed(complete), 100);
    assert.equal(data.messageSpeed(msg({ created: 500, firstToken: 1000, completed: 3000 }, 100, 0)), 50);
    assert.equal(data.messageSpeed({ time: complete.time, tokens: null }), null);
    assert.equal(data.messageSpeed(msg({ firstToken: 5000, streamed: 5000 }, 10, 0)), null);
    assert.equal(data.messageSpeed(msg({ firstToken: 1000, streamed: 2000 }, 0, 0)), null);
});

test("latest speed walks sessions newest first and messages newest first", () => {
    const good = { time: { firstToken: 0, streamed: 2000 }, tokens: { output: 100 } };
    const batches = [[{ tokens: null }, good], [{ time: { firstToken: 0, streamed: 1000 }, tokens: { output: 999 } }]];
    assert.equal(data.latestSpeedFromBatches(batches), 50);
    assert.equal(data.latestSpeedFromBatches([[], []]), null);
    assert.equal(data.latestSpeedFromBatches(null), null);
});

test("model speeds are weighted per provider/model/variant and sorted fastest first", () => {
    const speeds = data.aggregateModelSpeeds([
        { model: { id: "a", providerID: "p" }, tokens: 100, seconds: 2 },
        { model: { id: "a", providerID: "p" }, tokens: 300, seconds: 2 },
        { model: { id: "b", providerID: "p" }, tokens: 50, seconds: 1 },
        { model: { id: "a", providerID: "p", variant: "high" }, tokens: 60, seconds: 1 },
        { model: { id: "", providerID: "p" }, tokens: 999, seconds: 1 },
        { model: { id: "zero", providerID: "p" }, tokens: 10, seconds: 0 },
    ]);
    assert.equal(speeds.length, 3);
    assert.equal(speeds[0].displayName, "a");
    assert.equal(speeds[0].tokensPerS, 100);
    assert.equal(speeds[1].displayName, "a (high)");
    assert.equal(speeds[1].tokensPerS, 60);
    assert.equal(speeds[2].displayName, "b");
    assert.equal(speeds[2].tokensPerS, 50);
});

function sampleSnapshot(overrides) {
    return Object.assign(
        {
            at: Date.UTC(2026, 11, 18, 20, 0, 0),
            go: {
                rolling: { percent: 42, limited: false, resetsAt: 1000 + 2 * 3600000 },
                weekly: { percent: 12, limited: false, resetsAt: 1000 + 86400000 },
                monthly: { percent: 5, limited: false, resetsAt: 1000 + 864000000 },
            },
            budgets: [{ id: "b1", limit: 10, spent: 3.2, resetsAt: null, picked: true }],
            usageUrl: "https://example.test/usage",
            today: {
                sessions: 3,
                prompts: 7,
                steps: 33,
                tokens: { input: 100000, output: 6000, reasoning: 45000, cache: { read: 600000, write: 0 } },
                cost: 0,
                tools: { totals: { calls: 0, succeeded: 0, failed: 0, unfinished: 0 } },
                models: [],
            },
            speed: 42.26,
            active: false,
            error: null,
            warning: null,
        },
        overrides || {}
    );
}

test("title bar labels mirror the taskbar widget", () => {
    const snap = sampleSnapshot();
    assert.equal(data.titlebarLabel(snap, "limits-speed"), "5h 42% · wk 12% · mo 5% · 42.3 tok/s");
    assert.equal(data.titlebarLabel(snap, "limits"), "5h 42% · wk 12% · mo 5%");
    assert.equal(data.titlebarLabel(snap, "speed"), "42.3 tok/s");
    assert.equal(data.titlebarLabel(snap, "tokens"), "Today 751K tokens");
    assert.equal(data.titlebarLabel(snap, "cost"), "Today $0.00");
    assert.equal(data.titlebarLabel(snap, "cycle"), "5h 42% · wk 12% · mo 5% · 42.3 tok/s");

    const noSpeed = sampleSnapshot({ speed: null });
    assert.equal(data.titlebarLabel(noSpeed, "speed"), "— tok/s");
    const noToday = sampleSnapshot({ today: null, speed: null });
    assert.equal(data.titlebarLabel(noToday, "tokens"), "Today — tokens");
    assert.equal(data.titlebarLabel(noToday, "cost"), "Today —");
    const noLimits = sampleSnapshot({ go: null });
    assert.equal(data.titlebarLabel(noLimits, "limits"), "No limits");
    assert.equal(data.titlebarLabel(noLimits, "limits-speed"), "No limits · 42.3 tok/s");
    const offline = sampleSnapshot({ error: "down", today: null });
    assert.equal(data.titlebarLabel(offline, "tokens"), "OpenCode offline");
    assert.equal(data.titlebarLabel(null, "limits"), "Token usage…");
});

test("status dot thresholds and icons follow taskbar semantics", () => {
    assert.equal(data.statusSpec(null).kind, "loading");
    assert.equal(data.statusSpec(sampleSnapshot()).kind, "ok");
    assert.equal(data.statusSpec(sampleSnapshot()).color, "status-success");
    assert.equal(data.statusSpec(null).icon, "usage");

    const amber = sampleSnapshot();
    amber.go.weekly.percent = 75;
    assert.equal(data.statusSpec(amber).kind, "warning");
    assert.equal(data.statusSpec(amber).color, "status-warning");
    assert.equal(data.statusSpec(amber).icon, "circle-exclamation");

    const red = sampleSnapshot();
    red.go.monthly.percent = 95;
    assert.equal(data.statusSpec(red).kind, "danger");
    assert.equal(data.statusSpec(red).color, "status-danger");
    assert.equal(data.statusSpec(red).icon, "warning");

    const limited = sampleSnapshot();
    limited.go.rolling.limited = true;
    assert.equal(data.isLimited(limited), true);
    assert.equal(data.statusSpec(limited).kind, "danger");

    const none = sampleSnapshot({ go: null });
    assert.equal(data.headlinePct(none), null);
    assert.equal(data.statusSpec(none).kind, "none");
    assert.equal(data.statusSpec(none).color, "status-info");

    const offline = sampleSnapshot({ error: "down" });
    assert.equal(data.statusSpec(offline).kind, "offline");
    assert.equal(data.statusSpec(offline).color, "text-weak");
    assert.equal(data.statusSpec(offline).icon, "circle-x");
});

test("snapshot title includes limits, budgets, today, speed and click hint", () => {
    const snap = sampleSnapshot({ active: true });
    const title = data.snapshotTitle(snap, 1000, () => "Dec 21, 2026");
    assert.match(title, /^OpenCode usage/);
    assert.match(title, /5-hour rolling 42% · resets in 2h 0m/);
    assert.match(title, /Renews Dec 21, 2026/);
    assert.match(title, /Budgets: \$3\.20 of \$10\.00/);
    assert.match(title, /Today: \$0\.00 · 751K tokens · 3 sessions/);
    assert.match(title, /Speed: 42\.3 tok\/s/);
    assert.match(title, /Session active/);
    assert.match(title, /Click to open Token usage$/);
    assert.match(data.snapshotTitle(sampleSnapshot({ error: "boom" }), 1000), /OpenCode offline: boom/);
    assert.equal(data.snapshotTitle(null, 1000), "Loading token usage");
});

test("history records today's cumulative totals and one speed sample per minute", () => {
    const offsetFn = () => 0;
    const stats = (tokens) => ({
        tokens: { output: tokens, input: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        cost: 0.1,
        sessions: 1,
        steps: 2,
    });
    const t0 = Date.UTC(2026, 11, 18, 10, 0, 0);
    let res = data.recordHistory(data.emptyHistory(), t0, offsetFn, stats(1000), 80);
    assert.equal(res.changed, true);
    assert.equal(res.history.days["2026-12-18"].tokens, 1000);
    assert.equal(res.history.speed.length, 1);

    res = data.recordHistory(res.history, t0 + 10000, offsetFn, stats(2500), 95);
    assert.equal(res.history.days["2026-12-18"].tokens, 2500);
    assert.equal(res.history.speed.length, 1);
    assert.equal(res.history.speed[0].tokPerS, 95);
    assert.equal(res.history.speed[0].at, t0 + 10000);

    const unchanged = data.recordHistory(res.history, t0 + 20000, offsetFn, stats(2500), 95);
    assert.equal(unchanged.changed, false);

    res = data.recordHistory(res.history, t0 + 60000, offsetFn, null, 110);
    assert.equal(res.history.speed.length, 2);
    assert.equal(res.history.speed[1].tokPerS, 110);
});

test("history prunes old days and speed samples, fills missing days oldest first", () => {
    const offsetFn = () => 0;
    const old = Date.UTC(2024, 0, 1, 0, 0, 0);
    const recent = Date.UTC(2026, 11, 18, 0, 0, 0);
    let res = data.recordHistory(
        data.emptyHistory(),
        old,
        offsetFn,
        { tokens: { output: 10 }, cost: 0, sessions: 1, steps: 1 },
        50
    );
    assert.equal(Object.keys(res.history.days).length, 1);
    res = data.recordHistory(
        res.history,
        recent,
        offsetFn,
        { tokens: { output: 20 }, cost: 0, sessions: 1, steps: 1 },
        100
    );
    assert.equal(Object.keys(res.history.days).length, 1);
    assert.ok(!res.history.days["2024-01-01"]);
    const series = data.dailyHistory(res.history, "2026-12-18", 3);
    assert.deepEqual(series, [
        { date: "2026-12-16", tokens: 0 },
        { date: "2026-12-17", tokens: 0 },
        { date: "2026-12-18", tokens: 20 },
    ]);
    assert.equal(data.recentSpeed(res.history, 10).length, 1);
    assert.equal(data.recentSpeed(res.history, 2)[0].tokPerS, 100);
    assert.equal(data.recentSpeed(res.history, 0).length, 0);
});

test("resolveMetric cycles through limits, speed, tokens and cost", () => {
    assert.equal(data.resolveMetric("cycle", 0), "limits");
    assert.equal(data.resolveMetric("cycle", 1), "speed");
    assert.equal(data.resolveMetric("cycle", 2), "tokens");
    assert.equal(data.resolveMetric("cycle", 3), "cost");
    assert.equal(data.resolveMetric("cycle", 4), "limits");
    assert.equal(data.resolveMetric("bogus", 2), "limits-speed");
    assert.equal(data.normalizeRefresh("60"), 60);
    assert.equal(data.normalizeRefresh("7"), 60);
});

function reportFixture() {
    const a = (tokens, cost, steps, calls, ok, failed) => ({
        tokens: { input: tokens, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        cost,
        sessions: 1,
        steps,
        models: [
            { model: { id: "alpha", providerID: "prov" }, tokens: { output: tokens }, cost, steps },
            { model: { id: "beta", providerID: "prov" }, tokens: { output: tokens / 2 }, cost: cost / 2, steps: steps / 2 },
        ],
        tools: { totals: { calls, succeeded: ok, failed, unfinished: 0 } },
    });
    return {
        at: 1000,
        error: null,
        speedError: null,
        speeds: [
            { key: data.modelKey({ id: "alpha", providerID: "prov" }), model: { id: "alpha", providerID: "prov" }, tokensPerS: 80 },
            { key: data.modelKey({ id: "beta", providerID: "prov" }), model: { id: "beta", providerID: "prov" }, tokensPerS: 40 },
        ],
        periods: [
            { label: "Day", stats: a(1000, 0.1, 2, 4, 3, 1), error: null },
            { label: "Week", stats: a(5000, 0.5, 10, 20, 19, 1), error: null },
            { label: "Month", stats: a(20000, 2, 40, 100, 100, 0), error: null },
            { label: "Year", stats: a(100000, 10, 200, 500, 495, 5), error: null },
        ],
    };
}

test("buildReportView aggregates periods and models and carries speed", () => {
    const view = data.buildReportView(reportFixture());
    assert.equal(view.error, null);
    assert.equal(view.periods.length, 4);
    assert.equal(view.periods[0].tokens, 1000);
    assert.equal(view.periods[3].tokens, 100000);
    assert.equal(view.periods[0].tools.succeeded, 3);
    assert.equal(view.models.length, 2);
    const alpha = view.models.find((m) => m.displayName === "alpha");
    assert.deepEqual(alpha.tokens, [1000, 5000, 20000, 100000]);
    assert.deepEqual(alpha.cost, [0.1, 0.5, 2, 10]);
    assert.deepEqual(alpha.steps, [2, 10, 40, 200]);
    assert.equal(alpha.speed, 80);
    assert.equal(view.warnings.length, 0);
});

test("buildReportView reports partial period failures and speed errors", () => {
    const report = reportFixture();
    report.periods[1] = { label: "Week", stats: null, error: "timeout" };
    report.speedError = "no speed";
    report.speeds = [];
    const view = data.buildReportView(report);
    assert.equal(view.periods[1].available, false);
    assert.equal(view.warnings.length, 2);
    assert.match(view.warnings[0], /^Week: timeout/);
    assert.match(view.warnings[1], /^Token speed: no speed/);
    assert.equal(view.speedNote, null);
    assert.equal(data.buildReportView({ error: "offline" }).error, "offline");
    assert.equal(data.buildReportView({ ...reportFixture(), speedError: null, speeds: [] }).speedNote, "No completed assistant steps with timings yet.");
});

test("model and speed rows sort numerically and by name", () => {
    const view = data.buildReportView(reportFixture());
    const byTokens = data.sortModelRows(view.models, 0, "tokens", true);
    assert.deepEqual(byTokens.map((m) => m.displayName), ["alpha", "beta"]);
    const byName = data.sortModelRows(view.models, 0, "model", false);
    assert.deepEqual(byName.map((m) => m.displayName), ["alpha", "beta"]);
    const speeds = data.sortSpeedRows(view.speeds, "speed", false);
    assert.deepEqual(speeds.map((s) => s.tokensPerS), [40, 80]);
    const speedNames = data.sortSpeedRows(view.speeds, "model", false);
    assert.deepEqual(speedNames.map((s) => s.model.id), ["alpha", "beta"]);
});

test("TSV and CSV exports include every report section and quote delimiters", () => {
    const view = data.buildReportView(reportFixture());
    view.models[0].displayName = "alpha, special";
    const history = {
        days: { "2026-12-18": { tokens: 1234, cost: 0.1, sessions: 1, steps: 2 } },
        speed: [],
    };
    const tsv = data.buildDelimited(view, null, history, 1500, "2026-12-18", "\t", "\n");
    assert.match(tsv, /Token speed by model/);
    assert.match(tsv, /Usage by period/);
    assert.match(tsv, /Tool reliability/);
    assert.match(tsv, /Tool reliability\nPeriod\tCalls\tSucceeded\tFailed\tUnfinished\tSuccess/);
    assert.match(tsv, /Day\t4\t3\t1\t0\t75\.0%/);
    assert.match(tsv, /Usage by model/);
    assert.match(tsv, /alpha, special\tprov\tDay\t1000\t0\.100000\t2\t80\.00/);
    assert.match(tsv, /Daily token history/);
    assert.match(tsv, /2026-12-18\t1500/);

    const csv = data.buildDelimited(view, null, history, 1500, "2026-12-18", ",", "\r\n");
    assert.match(csv, /"alpha, special",prov,Day,1000,0\.100000,2,80\.00/);
    assert.match(csv, /\r\n/);

    const errorText = data.buildDelimited({ error: "offline" }, null, history, null, "2026-12-18", "\t", "\n");
    assert.equal(errorText, "Error\toffline\n");
    assert.equal(data.csvField('a"b', ","), '"a""b"');
});
