# Historian & trends

Record variables so operators can look back, and plot them in a Trend Chart.

![The Historian area: storage at the top, the recorded variables below.](images/historian-area.png)

## Choose what to log

1. **Open the Historian area** in the left rail.
2. **Click + at Tracked variables** and pick a variable.
3. **Open its row** and set how often and how long.
4. **Save.**

| Field | Means |
|---|---|
| **Logging** | **Off** pauses it and keeps the settings |
| **Minimum interval** | Seconds between samples. `0` records every change |
| **Retention** | Days to keep. Default 30; older samples are deleted every hour |

> [!TIP]
> Start with 1 to 5 seconds. Use `0` only for values that rarely change. One noisy variable at `0` can take more space than fifty at `5`.

## Put a trend on a page

![A Trend Chart on a page.](images/alarm-and-history.png)

1. **Add a Trend Chart** to a page ([catalog](catalog.md#trend-chart)).
2. **Click + Add at Variables** for each line. The list shows the variables you record.
3. **Choose the Default time range**, from 1 minute to 30 days.
4. **Turn on Show zoom buttons** to let the operator change it.

| Field | Means |
|---|---|
| **Refresh interval (s)** | How often it updates. Default 10; `0` loads once |
| **Line colors** | Colours in the order of the lines, such as `#2563eb, #dc2626`. Empty uses the theme |

**Want only the last few minutes?** Set the chart to **Live buffer**. It plots any variable straight from the connection, without the historian, for the last **Live window (s)** seconds. A Boolean shows as 0 and 1.

A chart shows at most 32 variables. Long ranges are thinned out, so they stay fast.

## What it records, and where

- **Numbers and Booleans only.** `Integer`, `Float` and `Boolean`; a Boolean becomes 0 or 1. For an array, pick one element.
- **Always, also off screen.** A recorded variable is read even when no page shows it.
- **On this device.** Samples are in `<project>/historian/history.db`. An export or transfer takes the settings, not the samples. See [Managing projects](projects.md#download--upload-a-project).

## Watch the storage

The **Storage** card shows the database size, the number of samples and the oldest and newest one.

A row in red points to a variable that no longer exists. It records nothing until you pick another one or remove it.

## Read the history from outside

For a report or a MES:

```
GET /api/historian/query?variables=LinePLC:Motor1/Speed&start=-8h&end=now&maxPoints=500
```

- `start` and `end` take a date and time (ISO 8601), an offset such as `-30m`, `-2h` or `-7d`, or `now`.
- The answer is one series per variable, with points `{ t, v }`. With more samples than `maxPoints`, you get the first one of each equal slice of time.
- One request takes at most **32 variables**, and variables × `maxPoints` at most **100 000**. More gives HTTP `422` with the reason.
- Two queries run at a time; the rest wait.

Everyone who can reach the panel can use this address. For raw samples with a token, use the [API](api.md).
