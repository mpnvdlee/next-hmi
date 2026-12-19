# Historian & trends

The historian records tag values to disk so operators can look *back*, not just at now. Pick the variables worth keeping, set how often each is sampled and how long it is kept, then put a **Trend Chart** on a page to plot them.

![The Historian area: a Storage card with database size, sample count and the oldest / newest timestamps, above the list of tracked variables with their interval and retention.](images/historian-area.png)

## What it records, and where

Every enabled variable is sampled as a number and appended to a local SQLite database at `<project>/historian/history.db`, with the picking rules in `<project>/historian/config.json`.

- **Only numeric scalars can be logged.** `Integer`, `Float` and `Boolean` variables qualify (a Boolean is stored as `0` / `1`). Strings, structs and arrays-as-a-whole do not — the variable picker only offers what it can store. One element of an array is fine: pick the index and the row is logged as `datasource:path[0]`.
- **A logged variable is subscribed whether or not it is on screen.** Enabling it here puts it on the fast OPC-UA subscription, so a tag that no page binds and no alarm watches is still recorded.
- **The database is local to this installation.** It is deliberately left out of exports, zips and peer transfers — the *configuration* travels so the other machine knows what to log, the samples stay behind. See [Managing projects](projects.md#download--upload-a-project).

## Choose what to log

1. **Open the Historian area** — Pick **Historian** in the editor's left rail.
2. **Add a variable** — Click **+** on **Tracked variables** and choose the tag from the variable picker. It is added enabled, expanded and ready to configure.
3. **Set the sampling** — Open the row and fill in the two fields that matter:

| Field | Means |
|---|---|
| **Logging** | **On** / **Off** without losing the row's settings. Off also drops it from the fast subscription. |
| **Minimum interval** | Seconds between samples for this tag. `0` logs every change the PLC reports — right for a step-change flag, wrong for a noisy analogue. |
| **Retention** | Days of history kept. Older samples are deleted by a cleanup pass that runs hourly. Default 30 days. |

Each collapsed row shows its own summary — `interval: 5s, retention: 30d` — so the whole logging plan is readable at a glance.

> [!TIP]
> **Interval is the storage dial.** One tag at `0` on a chatty analogue can outweigh fifty tags at `5`. Start at 1–5 seconds for process values and only go lower where you genuinely need the resolution.

## Watch the storage

The **Storage** panel at the top of the area refreshes every few seconds and answers "is this sustainable?" directly: **Database size**, **Total samples**, **Variables tracked**, and the **Oldest** / **Newest** sample timestamps. If the oldest sample is much younger than your retention setting, the cleanup pass is doing its job — or the project has not been running that long.

A row whose variable no longer exists on any datasource is flagged red and stops being logged. Re-point or remove it.

## Put a trend on a page

Add a **Trend Chart** widget ([catalog](catalog.md#trend-chart)) and set:

- **Variables** — one row per line on the chart, added with **+ Add** and set from the row's own dropdown, which lists exactly the variables you added in the Historian area — a tag that is not logged has nothing to draw. The `⌃` / `⌄` buttons move a line up or down, and **Line colors** follows that order. (A **Live buffer** chart picks from the whole variable tree instead, through the usual `✎` binding picker — it reads values off the connection and needs no history at all. Its time axis is fixed: the last **Live window (s)** seconds up to now, and a line whose value holds still runs on flat to now. A change draws as a step, since the value held until it changed. A Boolean draws as 0 and 1.)
- **Default time range** — the window the chart opens on, from **1 min** to **30 days**.
- **Refresh interval (s)** — how often it re-queries. `10` by default; `0` freezes it on the first query, which suits a report screen.
- **Show zoom buttons** — adds the range controls so the operator can widen or narrow the window themselves. **Zoom button size** makes them Compact (32 px), Medium (40 px) or Touch (48 px) high.
- **Series** — a name and a colour per line, as a list of `{ "variable", "name", "color" }` entries matched to the variables by their path: `[{ "variable": "LinePLC:Tank/Level", "name": { "$loc": "Level" }, "color": "#2563eb" }]`. The name shows in the legend and the tooltip and may be any source, a translation included. A line without an entry is named after the last part of its path (`Level` for `LinePLC:Tank/Level`). Type the entries with **Edit as JSON** above the list: its **+ Add** rows are label/value pairs, which carry none of these fields.
- **Line colors** — comma-separated colours matched to the variable list in order (`#2563eb, #dc2626`), for the lines **Series** gives no colour. Leave it empty to use the theme's series colours.
- **Statistics** — **Table** adds a table under the chart with each line's **Now** (its latest value), **Min**, **Max** and **Avg** over the window the chart shows. They are worked out from the points the chart draws, so over a long, downsampled window they are close but not exact: a short peak between two points is missed.
- **Cursor readout** — a row above the chart with the time under the cursor and every line's value at that moment (the last value it took, as the line draws it). Off the chart it shows the latest values. It takes the place of the hover tooltip.

The chart's own captions (the range buttons, *No data available for the selected time range*) translate through the project's dictionaries, and its time axis and tooltip follow the active language — see [Translations](translations.md#translate-the-products-own-captions).

Long windows are **downsampled** before they reach the browser — a 30-day query returns a few hundred points, not a million — so the widget stays responsive at any range. A chart reads at most 32 variables; with more it shows the warning *This chart asks for too much data. It shows at most 32 variables.* instead of drawing, and stops asking the historian until its variables or range change.

## Read the history from outside

The same store is queryable over REST, which is the route for a report generator or an MES:

```
GET /api/historian/query?variables=LinePLC:Motor1/Speed&start=-8h&end=now&maxPoints=500
```

`start` and `end` take an ISO-8601 timestamp, a relative offset (`-30m`, `-2h`, `-7d`), or `now`. The response is one series per variable, each a list of `{ t, v }` points. A range holding more than `maxPoints` samples is cut into `maxPoints` equal slices of time, each giving its first sample.

Anyone who reaches the panel can ask, so one request is bounded: at most **32 variables**, and variables × `maxPoints` at most **100 000** points. A bigger request is refused with HTTP `422` and a `detail` saying which limit it passed; split it into several. The panel answers two queries at a time and the rest wait their turn, so a burst of them slows trends down but not the rest of the panel. The [API](api.md) `history` endpoint pages through raw samples instead.
