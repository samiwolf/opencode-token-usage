# OpenCode Token Usage

An OpenCode Desktop GUI plugin that shows your token data the way the
`oc-usage-tray` taskbar widget does: OpenCode Go limits, Console budgets, latest
token/s, today's tokens and cost, period totals, tool reliability, per-model
speed and usage, and local history charts.

It lives inside OpenCode Desktop, works on Windows, macOS, and Linux, and needs
**no privileged plugin capabilities**.

| Project | Version | Total Downloads | Monthly Downloads |
|--|--|--|--|
| [opencode-token-usage](https://github.com/samiwolf/opencode-token-usage) | [![npm version](https://img.shields.io/npm/v/@msis/opencode-token-usage.svg?style=flat)](https://www.npmjs.com/package/@msis/opencode-token-usage) | ![Total Downloads](https://img.shields.io/npm/dt/@msis/opencode-token-usage.svg) | ![Monthly Downloads](https://img.shields.io/npm/dm/@msis/opencode-token-usage.svg) |

## Install

**Requires OpenCode Desktop 2.6.0 or newer and OpenCode CLI 2.6.0 or newer**
(tested on 2.6.1). The `opencode plugin add` command in older CLI versions
(such as 2.5.1) cannot recognise Psychoscript GUI plugins yet.

1. Check your CLI version (and update it if needed):

   ```sh
   opencode --version
   npm install -g @opencode/cli@latest
   ```

   Skip the install line if `opencode --version` already reports `2.6.0` or newer.

2. Install the plugin:

   ```sh
   opencode plugin add @msis/opencode-token-usage
   ```

3. Fully quit and reopen OpenCode Desktop.

4. When OpenCode asks **Enable plugin "Token Usage"?**, approve it. The plugin
   declares zero capabilities, so it is shown as read-only access.

5. Find the **round icon** and hover it. Its position follows the tab layout:
   - **Side tabs** (the default): at the **bottom of the left sidebar**, in its
     footer.
   - **Top tabs**: at the **far right of the title bar** (switch with
     **Settings › Navigation › Tab position: Top**).

   Hovering (or focusing) it expands your live summary, for example:

   ```text
   5h 23% · wk 11% · mo 14% · 103 tok/s
   ```

6. **Click the pill** to open the **Token usage** side panel in the current
   session.

If `opencode` is not recognized in your terminal, open a new terminal so the
updated PATH is picked up, or use the `opencode` CLI installed with OpenCode
2.6+.

If `opencode plugin add` says **Plugin package has no server, GUI, or TUI
entrypoint**, your global CLI is usually still on an older version. Run:

```sh
npm install -g @opencode/cli@latest
opencode --version
opencode plugin add @msis/opencode-token-usage
```

## Usage

- **Usage pill**
  - Sits at the end of the title bar with top tabs, or in the left sidebar
    footer with side tabs (the default layout).
  - Rests as a round icon and expands on hover or keyboard focus to show the
    selected summary.
  - Click it to open or close the Token usage panel.
  - The name/tooltip lists 5-hour, weekly, and monthly meters with reset
    countdowns, renewal date, budget total, today's usage, speed, and active
    state.
  - Summary modes: *Limits + token/s* (default), *Limits only*, *Token/s only*,
    *Today's tokens*, *Today's cost*, and *Cycle all* (rotates every 5 seconds).
- **Open the panel** with any of:
  - click the title bar pill
  - `/tokens` in the composer
  - `Ctrl+Shift+U` (`Cmd+Shift+U` on macOS)
  - Command palette: **Token usage: Toggle panel**
- **Panel contents**
  - KPI cards: token speed, today's tokens (input/output/reasoning/cache
    breakdown), today's cost, sessions/steps/prompts
  - Subscription limits: 5-hour rolling, weekly, monthly, with progress bars,
    reset countdowns, and reset timestamps
  - Console budgets with spend/limit bars and active badge
  - Usage by period: Day, Week (Monday start), Month, Year — tokens, cost,
    sessions, steps
  - Tool reliability: calls, succeeded, failed, unfinished, success rate
  - Token speed by model: weighted average from completed assistant steps, sortable
  - Usage by model: Day/Week/Month/Year tabs, sortable headers, expandable rows
    showing all-period tokens/cost/steps and model speed
  - Local history charts: last 30 days of tokens and recent token/s samples
  - **Refresh**, **Usage page**, **Copy TSV**, and **Copy CSV**
- **Settings › Token Usage**: choose the title bar summary, refresh interval
  (5 sec – 30 min, default 60 sec), and clear local history.
- **Live updates**: while a session is active, usage refreshes at least every
  5 seconds; normal polling and server events keep the panel current.

### Status colors and token speed

- Status follows the taskbar widget:
  - green under 70% (highest meter), amber 70–89%, red at 90% or when limited
  - indigo/info when no limits are reported, gray when offline
  - the title bar icon changes shape for normal, warning, danger, no-limits,
    and offline
- **Token/s** is the latest completed assistant step: generated tokens
  (output + reasoning) divided by streaming time (first token to the final
  stream chunk, falling back to completion time).

### No limits reported?

Limits and budgets come from the workspace's OpenCode Console/Go sign-in. If the
panel says **No usage limits reported**, sign in to OpenCode Console or OpenCode
Go for that workspace. Stats, token speed, and local history still work.

## Update or uninstall

```sh
opencode plugin update @msis/opencode-token-usage
opencode plugin remove @msis/opencode-token-usage
```

Restart OpenCode Desktop after removing if the pill is still visible.

## Data sources

Everything is read from the active local OpenCode server with
`Server.RequestAsync` (no `network`, `process`, or `server-write` capability):

| Data | Endpoint |
| --- | --- |
| Go limits, budgets, usage URL | `GET /api/experimental/usage/limits?location[directory]=…` |
| Today / period totals, tools, models | `GET /api/experimental/session/stats?from=…` |
| Active sessions (fast polling) | `GET /api/session/active` |
| Latest speed | newest 5 sessions → `GET /api/session/:id/message?type=assistant&order=desc&limit=10` |
| Speed by model | newest 200 sessions → assistant messages (up to 100 each, newest first), weighted per provider/model/variant |

Period starts are local midnight for day, Monday for week, the 1st for month, and
January 1 for year, using `System.UtcOffset` so DST is respected.

The direct console status API used as the taskbar's primary meter source is not
called here, which keeps the plugin free of `network` and credential-file access.
The local service endpoint exposes the same Go meters and budgets in current
OpenCode servers.

## Settings and local history

Stored through the host `Store` service (declared in `plugin.toml`):

- `display` — title bar summary mode (`limits-speed`, `limits`, `speed`, `tokens`,
  `cost`, `cycle`), default `limits-speed`
- `refresh-seconds` — idle poll interval, default `60`
- `history` — `{ days: { "YYYY-MM-DD": { tokens, cost, sessions, steps } }, speed: [{ at, tokPerS }] }`

History overwrites today's cumulative total on each poll, keeps one token/s sample
per minute, prunes daily entries after 366 days, and keeps speed samples to the
last 24 hours / 1440 points.

## Layout

```text
open-token/
├── plugin.toml        # GUI plugin manifest (id open-token, contract 1.15)
├── init.js            # window half: polling, commands, title bar, panel, settings
├── view.js            # @opencode/ui panel and settings page
├── data.js            # server response parsing, speed math, history, exports
├── format.js          # taskbar-identical formatting
├── icons/usage.svg    # own title bar / panel icon
├── test/              # node:test unit + mocked-host tests
├── package.json       # npm package: @msis/opencode-token-usage
├── tsconfig.json      # editor types via @opencode/plugin/gui-experimental
└── LICENSE
```

The plugin uses CommonJS (`require` / `module.exports`) and plain JavaScript, as
required by the GUI plugin runtime. The package's `./gui-experimental` export
resolves to `plugin.toml`; `opencode plugin add` installs the package and adds it
to the global OpenCode config.

## Development

```sh
npm install
npm test          # formatting, parsing, speed math, history, exports, mocked host
npm run typecheck # tsc --noEmit --checkJs against @opencode/plugin/gui-experimental
```

Load a working tree directly without publishing, with hot reload:

```sh
opencode-desktop --plugin-dir /path/to/open-token --plugin-hot
```

On Windows, if `opencode-desktop` is not on PATH:

```powershell
& "$env:LOCALAPPDATA\Programs\ai.opencode.desktop\opencode-desktop.exe" --plugin-dir D:\Projects\open-token --plugin-hot
```

`--plugin-dir` runs the folder for that launch without a trust prompt. The
manifest requests zero capabilities. Fixture scenes used by headless `--snap`
runs do not load folder plugins; use `--live --plugin-dir …` when checking with
Rune tooling.

Tests do not need the desktop app or network. The mocked-host test in
`test/plugin.test.js` drives setup, polling, title bar labels/cycling, panel
rendering and interactions, settings, exports, hot state, and disposal.

## Publishing (maintainers)

The package name is `@msis/opencode-token-usage` and `publishConfig.access` is
`public`.

```sh
npm login
npm test
npm run typecheck
npm pack --dry-run
npm publish
```

After publishing, verify the public install flow on a clean profile:

```sh
opencode plugin add @msis/opencode-token-usage
```

Then restart OpenCode Desktop, approve the plugin prompt, and confirm the title
bar pill and panel work.
