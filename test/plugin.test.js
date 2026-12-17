// End-to-end exercise of init.js with a mocked OpenCode host. It catches wiring,
// state and UI-tree mistakes without launching the desktop app.
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fmt = require("../format");
const data = require("../data");

function makeSignal() {
    let version = 0;
    const listeners = [];
    return {
        Version: () => version,
        Fire: (...args) => {
            version++;
            for (const listener of listeners.slice()) listener(...args);
        },
        Connect: (callback) => {
            listeners.push(callback);
            return { Connected: true, Disconnect() {} };
        },
        Once: (callback) => {
            const wrapped = (...args) => callback(...args);
            listeners.push(wrapped);
            return { Connected: true, Disconnect() {} };
        },
        Wait: () => Promise.resolve(),
        _listeners: listeners,
    };
}

function makeStoreValue(defaultValue) {
    let value = defaultValue;
    let version = 0;
    const changed = makeSignal();
    return {
        Get: () => value,
        Set: (next) => {
            if (next === value) return;
            value = next;
            version++;
            changed.Fire(next);
        },
        Version: () => version,
        Changed: changed,
    };
}

function makeUiNode(type, args) {
    if (type === "text" || type === "shimmer") {
        return { type, text: args[0], props: args[1] || {}, children: [] };
    }
    if (type === "icon") {
        return { type, name: args[0], props: args[1] || {}, children: [] };
    }
    if (type === "row" || type === "col" || type === "box" || type === "frame") {
        return { type, props: args[0] || {}, children: Array.isArray(args[1]) ? args[1] : [] };
    }
    if (type === "settingsRow") {
        return { type, props: args[0] || {}, control: args[1] || null, children: [] };
    }
    if (type === "settingsList") {
        return { type, props: args[0] || {}, children: args[1] || [] };
    }
    return { type, props: args[0] || {}, children: [] };
}

const ui = { hex: (value) => value };
for (const type of [
    "box",
    "row",
    "col",
    "frame",
    "spacer",
    "divider",
    "text",
    "rich",
    "icon",
    "metric",
    "shimmer",
    "button",
    "iconButton",
    "switch",
    "checkbox",
    "field",
    "select",
    "segmented",
    "loader",
    "progressCircle",
    "pill",
    "badge",
    "settingsRow",
    "settingsList",
    "tooltip",
]) {
    ui[type] = (...args) => makeUiNode(type, args);
}

function walk(node, visit) {
    if (!node) return;
    visit(node);
    if (Array.isArray(node.children)) {
        for (const child of node.children) walk(child, visit);
    }
    if (node.control) walk(node.control, visit);
}

function findAll(root, predicate) {
    const out = [];
    walk(root, (node) => {
        if (predicate(node)) out.push(node);
    });
    return out;
}

function collectText(root) {
    const parts = [];
    walk(root, (node) => {
        if (typeof node.text === "string") parts.push(node.text);
        if (node.props && typeof node.props.text === "string") parts.push(node.props.text);
        if (node.props && typeof node.props.help === "string") parts.push(node.props.help);
        if (typeof node.name === "string" && node.type === "icon") parts.push("icon:" + node.name);
    });
    return parts.join("\n");
}

test("plugin setup, polling, title bar, panel, settings, exports and dispose", async () => {
    const clock = { now: Date.UTC(2026, 11, 18, 20, 30, 0) }; // Dec 18 2026 20:30 UTC
    const offsetFn = () => 0;
    const starts = data.localPeriodStarts(clock.now, offsetFn);
    const statsFor = (tokens, cost, steps, calls, succeeded, failed) => ({
        range: { from: 0, to: clock.now },
        sessions: 2,
        subagents: 0,
        prompts: 3,
        steps,
        tokens: { input: tokens, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        cost,
        tools: { mode: "summary", totals: { calls, succeeded, failed, unfinished: 0 } },
        activeDays: 1,
        streak: 1,
        activity: [],
        models: [
            { model: { id: "alpha", providerID: "prov", variant: "default" }, steps, tokens: { output: tokens }, cost },
            { model: { id: "beta", providerID: "prov", variant: "high" }, steps: 1, tokens: { output: Math.floor(tokens / 2) }, cost: cost / 2 },
        ],
    });
    const statsByFrom = {};
    statsByFrom[String(starts[0].from)] = statsFor(751000, 0.25, 33, 10, 9, 1);
    statsByFrom[String(starts[1].from)] = statsFor(5000000, 1.5, 100, 50, 49, 1);
    statsByFrom[String(starts[2].from)] = statsFor(20000000, 6, 400, 200, 200, 0);
    statsByFrom[String(starts[3].from)] = statsFor(100000000, 30, 2000, 1000, 990, 10);

    const limitsJson = {
        data: {
            workspace: { id: "ws_1", name: "Work", usageURL: "https://opencode.ai/console/ws_1" },
            go: {
                rolling: { percent: 42, limited: false, resetsAt: clock.now + 2 * 3600000 },
                weekly: { percent: 12, limited: false, resetsAt: clock.now + 86400000 },
                monthly: { percent: 5, limited: false, resetsAt: clock.now + 864000000 },
            },
            budgets: [{ id: "team", limit: 50, spent: 12.5, resetsAt: clock.now + 86400000, picked: true }],
        },
    };
    const assistantMessages = [
        {
            type: "assistant",
            model: { id: "alpha", providerID: "prov", variant: "default" },
            time: { created: clock.now - 5000, firstToken: clock.now - 4000, streamed: clock.now - 2000, completed: clock.now - 1500 },
            tokens: { input: 100, output: 84.52, reasoning: 0, cache: { read: 0, write: 0 } },
        },
    ];

    const requests = [];
    const eventSignals = {};
    let activePayload = {};
    const server = {
        IsLive: () => true,
        EncodeUri: (text) => encodeURIComponent(text),
        OnEvent: (prefix) => {
            eventSignals[prefix] = makeSignal();
            return eventSignals[prefix];
        },
        RequestAsync: async (method, path, body, options) => {
            requests.push({ method, path, options });
            const ok = (json) => ({ ok: true, status: 200, json, text: JSON.stringify(json), error: null });
            if (path.startsWith("/api/experimental/usage/limits")) return ok(limitsJson);
            if (path.startsWith("/api/experimental/session/stats")) {
                const from = new URL("http://x" + path).searchParams.get("from");
                return ok({ data: statsByFrom[from] || statsFor(0, 0, 0, 0, 0, 0) });
            }
            if (path === "/api/session/active") return ok({ data: activePayload });
            if (path.startsWith("/api/session?limit=")) return ok({ data: [{ id: "s1" }] });
            if (path.startsWith("/api/session/s1/message")) return ok({ data: assistantMessages });
            return { ok: false, status: 404, json: null, text: "not found", error: "HTTP 404" };
        },
    };

    const timers = [];
    let nextTimerId = 1;
    global.task = {
        delay: (seconds, callback, ...args) => {
            const timer = { id: nextTimerId++, seconds, callback, args, cancelled: false, ran: false };
            timers.push(timer);
            return {
                cancel() {
                    timer.cancelled = true;
                },
            };
        },
        spawn: (callback, ...args) => {
            Promise.resolve().then(() => callback(...args));
            return { cancel() {} };
        },
        defer: (callback, ...args) => {
            Promise.resolve().then(() => callback(...args));
            return { cancel() {} };
        },
        wait: () => Promise.resolve(1),
        cancel: (handle) => {
            if (handle && handle.cancel) handle.cancel();
        },
    };

    function pendingTimers(predicate) {
        return timers.filter((t) => !t.cancelled && !t.ran && predicate(t));
    }

    function runTimer(predicate) {
        const timer = pendingTimers(predicate)[0];
        assert.ok(timer, "expected a matching timer");
        timer.ran = true;
        timer.callback(...timer.args);
        return timer;
    }

    async function settle() {
        for (let i = 0; i < 8; i++) await Promise.resolve();
        await new Promise((resolve) => setImmediate(resolve));
        for (let i = 0; i < 8; i++) await Promise.resolve();
    }

    const disposers = makeSignal();
    const commands = [];
    const titlebars = [];
    const panels = [];
    const settingsPages = [];
    const layoutCalls = [];
    const copied = [];
    const opened = [];
    const toasts = [];
    let hotSave = null;
    let hotLoad = null;
    const routedSession = { id: "s1", directory: "D:\\proj" };
    const services = {
        I18n: {
            Locale: () => ({ id: "en" }),
            Date: (ms) => "date(" + ms + ")",
            Changed: makeSignal(),
        },
        Server: server,
        Sessions: {
            Routed: () => routedSession,
        },
        Composer: {
            Directory: () => "D:\\proj",
        },
        Store: {
            Value: (name, defaultValue) => {
                const value = makeStoreValue(defaultValue);
                return value;
            },
        },
        Layout: {
            TogglePanel: (id, options) => layoutCalls.push({ id, options }),
        },
        System: {
            Now: () => clock.now,
            UtcOffset: () => 0,
            CopyText: (text) => copied.push(text),
            OpenExternal: (url) => opened.push(url),
        },
        Toast: {
            Info: (title, description) => toasts.push({ kind: "info", title, description }),
            Success: (title, description) => toasts.push({ kind: "success", title, description }),
            Error: (title, description) => toasts.push({ kind: "error", title, description }),
        },
    };
    const ctx = {
        GetService: (name) => services[name],
        CreateSignal: () => makeSignal(),
        BindHotState: (save, load) => {
            hotSave = save;
            hotLoad = load;
        },
        AddCommand: (spec) => {
            commands.push(spec);
            return { Withdraw() {}, Refresh() {} };
        },
        AddTitlebarItem: (spec) => {
            titlebars.push(spec);
            return { Withdraw() {}, Refresh() {} };
        },
        AddPanel: (spec) => {
            panels.push(spec);
            return { Withdraw() {}, Refresh() {} };
        },
        AddSettingsPage: (spec) => {
            settingsPages.push(spec);
            return { Withdraw() {}, Refresh() {} };
        },
        Disposing: disposers,
    };

    const fakePlugin = {
        defineWindow: (setup) => ({ setup }),
    };
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === "@opencode/plugin") return fakePlugin;
        if (request === "@opencode/ui") return ui;
        return originalLoad.apply(this, arguments);
    };
    let half;
    try {
        delete require.cache[require.resolve("../init.js")];
        half = require("../init.js");
    } finally {
        Module._load = originalLoad;
    }
    half.setup(ctx);
    await settle();

    // Contributions registered.
    assert.equal(commands.length, 3);
    assert.deepEqual(commands.map((c) => c.id), ["open", "refresh", "usage-page"]);
    assert.equal(titlebars.length, 1);
    assert.equal(panels.length, 1);
    assert.equal(settingsPages.length, 1);
    assert.equal(eventSignals["session.execution"] != null, true);

    // Initial title bar summary mirrors the taskbar label.
    let bar = titlebars[0].show();
    assert.equal(bar.label, "5h 42% · wk 12% · mo 5% · 42.3 tok/s");
    assert.equal(bar.icon, "usage");
    assert.match(bar.title, /^OpenCode usage/);
    assert.match(bar.title, /5-hour rolling 42%/);
    assert.match(bar.title, /Budgets: \$12\.50 of \$50\.00/);
    assert.match(bar.title, /Today: \$0\.25 · 751K tokens · 2 sessions/);
    assert.match(bar.title, /Speed: 42\.3 tok\/s/);
    titlebars[0].run();
    assert.equal(layoutCalls[0].id, "main");

    // Initial quick poll recorded history and scheduled the next poll.
    assert.ok(pendingTimers((t) => t.seconds === 60).length >= 1, "expected idle poll timer");
    const dataStores = services.Store;
    assert.ok(dataStores);

    // Open the panel before the delayed initial report; first render shows quick data.
    const fakeView = { dark: false, reducedMotion: false, Memo: (key, version, build) => build(), Handler: (cb) => cb };
    const panelProps = { sessionId: "s1", directory: "D:\\proj", active: true, width: 560, height: 900, placement: "side" };
    const firstTree = panels[0].render(fakeView, panelProps);
    let text = collectText(firstTree);
    assert.match(text, /Token usage/);
    assert.match(text, /Subscription limits/);
    assert.match(text, /5-hour rolling/);
    assert.match(text, /42%/);
    assert.match(text, /Today tokens/);
    assert.match(text, /751K/);
    assert.match(text, /Console budgets/);
    assert.match(text, /\$12\.50 of \$50\.00/);
    assert.match(text, /Detailed report/);

    // Trigger the delayed initial report fetch and settle it.
    runTimer((t) => t.seconds === 1.2);
    await settle();
    let tree = panels[0].render(fakeView, panelProps);
    text = collectText(tree);
    assert.match(text, /Tokens per day/);
    assert.match(text, /Token speed by model/);
    assert.match(text, /alpha/);
    assert.match(text, /beta \(high\)/);
    assert.match(text, /Tool reliability/);
    assert.match(text, /Usage by model/);
    assert.match(text, /42\.3 tok\/s/);

    // Model tab, sort, and expand interactions.
    const weekButton = findAll(tree, (n) => n.type === "button" && n.props.text === "Week")[0];
    assert.ok(weekButton);
    weekButton.props.onPress({});
    tree = panels[0].render(fakeView, panelProps);
    text = collectText(tree);
    assert.match(text, /5\.0M/);
    const sortCost = findAll(tree, (n) => n.props && n.props.label === "Sort by Cost")[0];
    assert.ok(sortCost);
    sortCost.props.onPress({});
    tree = panels[0].render(fakeView, panelProps);
    const modelRow = findAll(tree, (n) => typeof n.props.key === "string" && n.props.key.startsWith("model-row-"))[0];
    assert.ok(modelRow);
    modelRow.props.onPress({});
    tree = panels[0].render(fakeView, panelProps);
    text = collectText(tree);
    assert.match(text, /steps/);
    assert.match(text, /tokens/);

    // Copy TSV/CSV and open usage page.
    const copyTsv = findAll(tree, (n) => n.type === "button" && n.props.text === "Copy TSV")[0];
    assert.ok(copyTsv);
    copyTsv.props.onPress({});
    assert.ok(copied[0].includes("Token speed by model"));
    assert.ok(copied[0].includes("\t"));
    const copyCsv = findAll(tree, (n) => n.type === "button" && n.props.text === "Copy CSV")[0];
    assert.ok(copyCsv);
    copyCsv.props.onPress({});
    assert.ok(copied[1].includes("\r\n"));
    const openPage = findAll(tree, (n) => n.type === "button" && n.props.text === "Usage page")[0];
    assert.ok(openPage);
    openPage.props.onPress({});
    assert.equal(opened[0], "https://opencode.ai/console/ws_1");

    // Settings page: title bar display modes, cycling, refresh interval, clear history.
    const settingsTree = settingsPages[0].render(fakeView, {});
    const displaySelect = findAll(settingsTree, (n) => n.type === "select" && n.props.key === "display-select")[0];
    assert.ok(displaySelect);
    assert.equal(displaySelect.props.value, "limits-speed");
    displaySelect.props.onChange({ value: "tokens" });
    bar = titlebars[0].show();
    assert.equal(bar.label, "Today 751K tokens");

    displaySelect.props.onChange({ value: "cycle" });
    bar = titlebars[0].show();
    assert.equal(bar.label, "5h 42% · wk 12% · mo 5%");
    runTimer((t) => t.seconds === 5);
    assert.equal(titlebars[0].show().label, "42.3 tok/s");
    runTimer((t) => t.seconds === 5);
    assert.equal(titlebars[0].show().label, "Today 751K tokens");
    runTimer((t) => t.seconds === 5);
    assert.equal(titlebars[0].show().label, "Today $0.25");
    runTimer((t) => t.seconds === 5);
    assert.equal(titlebars[0].show().label, "5h 42% · wk 12% · mo 5%");

    displaySelect.props.onChange({ value: "cost" });
    assert.equal(titlebars[0].show().label, "Today $0.25");

    const refreshSelect = findAll(settingsTree, (n) => n.type === "select" && n.props.key === "refresh-select")[0];
    assert.ok(refreshSelect);
    refreshSelect.props.onChange({ value: "30" });
    assert.ok(pendingTimers((t) => t.seconds === 30).length >= 1, "refresh interval change reschedules polling");

    const clearButton = findAll(settingsTree, (n) => n.props && n.props.key === "clear-history")[0];
    assert.ok(clearButton);
    assert.equal(clearButton.props.disabled, false);
    clearButton.props.onPress({});
    assert.equal(settingsPages[0].render(fakeView, {}).children.length > 0, true);
    const clearedButton = findAll(settingsPages[0].render(fakeView, {}), (n) => n.props && n.props.key === "clear-history")[0];
    assert.equal(clearedButton.props.disabled, true);

    // A server event debounces into a fresh quick poll.
    const before = requests.length;
    eventSignals["session.execution"].Fire();
    runTimer((t) => t.seconds === 0.9);
    await settle();
    assert.ok(requests.length > before);

    // Commands refresh and open usage page.
    const beforeRefresh = requests.length;
    commands.find((c) => c.id === "refresh").run();
    await settle();
    assert.ok(requests.length > beforeRefresh);
    commands.find((c) => c.id === "usage-page").run();
    assert.equal(opened[opened.length - 1], "https://opencode.ai/console/ws_1");

    // Hot reload state round trips.
    const saved = hotSave();
    assert.equal(saved.periodIndex, 1);
    assert.equal(saved.usageCol, "cost");
    assert.equal(typeof saved.expanded, "string");
    hotLoad(saved);

    // Disposing cancels every pending timer.
    disposers.Fire("reload");
    assert.equal(pendingTimers(() => true).length, 0);
});
