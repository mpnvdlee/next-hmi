# Diagnostics & troubleshooting

Something does not work? Find the symptom here; the rest of the page explains the tools.

## Common symptoms

| You see | Do |
|---|---|
| **A field is blank or dimmed**, or a widget has a coloured mark | Red: fix the binding. Amber: [check the datasource](datasources.md#connect-disconnect-and-see-why-it-failed). Dashed: check the connection. [All marks](subscribing.md#the-marks-on-a-widget) |
| **A value never changes** | [Check Fast Subscriptions](#fast-subscriptions). Not listed? Enable the variable in its datasource, or check whether it was renamed on the PLC |
| **A write is refused** | [Look up the reason](#a-write-is-refused) |
| **"The project is unavailable"** | The page says why: not running, crashed, folder missing or unknown id. Go to the Manager to start it or **Locate…** it |
| **Copy and paste need HTTPS** | Open the editor over [HTTPS](https.md) or at `localhost`. [Why](https.md#what-plain-http-costs-the-browser) |
| **A custom widget is missing or old** | Open **Admin** → **Custom Widgets**, read the error and click **Recompile**. Remove `import` lines |
| **A file you edited on disk has no effect** | Restart the project |
| **You cannot open the editor** | You need the device-admin password; [a user account does not help](users.md#how-this-relates-to-the-device-admin-password) |
| **A save fails** | The message names the area. For translations, someone else saved first: reload and do it again |

### A write is refused

| Reason | Fix |
|---|---|
| `read_only` | Make the variable **RW** in its datasource |
| `disabled` | Enable it in its datasource |
| `sign_in_required` | Sign in, or turn off [Require sign-in](users.md#what-the-server-enforces) |
| `invalid_value` | Check the type and the limits |
| `bad_path` | Check the binding |
| `opcua_unreachable` · `write_failed` | Check the PLC and the connection |

Show the reason to the operator with a **Show Toast** in the action's **On Failed**: [how to](action-results.md#async-actions-and-result).

## The warnings pill

![Click the pill (1), then a finding (2) to jump to it.](images/warnings.png)

1. **Click the pill** in the editor's header.
2. **Click a finding** to go to its widget, page, alarm or translation.
3. **Fix it and save.** With unsaved changes only the open page is checked.

It finds things such as unknown variables, wrong types, writes to read-only variables, alarms without a source, and widgets that do not compile. It never blocks a save.

| Finding | Do |
|---|---|
| **"alarms.json does not load"**, or `recipes.json` | Someone edited the file by hand and made a mistake. The project runs *without any alarms or recipes*. Fix the field it names and restart the project |
| **"component has no slot 'x'"** | The slot was removed. Drag the widget to another slot, or put the slot back. If the component has no slots at all, the widget is not shown |

## The Admin area (per project)

Click **Admin** at the bottom of the editor's left rail.

### Fast Subscriptions

![Every variable the server reads first. A bell means an alarm, a chart means the historian.](images/admin-subscriptions.png)

For each OPC-UA datasource: its state and the variables that are refreshed first. A variable without an icon is on an open screen. A variable that is not listed is not read by a screen, an alarm or the historian.

### Custom Widgets

The build status of each widget, with the compiler's error. **Recompile** builds one again. **No schema** means that the widget works, but its fields could not be read, so the editor shows none; the message says why.

### Connected Runtimes

Every open screen, with the user signed in there. Use it to check whether the panel at the line is signed in as you expect.

### HTTP sources

The servers an [HTTP Request](properties.md#which-servers-a-url-can-reach) may reach when its address comes from a variable. Changes save at once.

## The manager's Settings page (per installation)

Open **Settings** in the Manager.

| Section | Use it to |
|---|---|
| **System Information** | See the uptime, for example to check a restart |
| **Runtime home** | See [where the device keeps its files](install.md#runtime-home) |
| **Logs** | Read the last 500 lines or download the full log |
| **Security** | Change the device-admin password, or sign out everywhere |
| **Tokens** | Create and revoke [MCP](mcp.md) and [API](api.md) tokens, and revoke [paired devices](projects.md#push--pull-between-devices) |
| **HTTPS** | [Turn on HTTPS](https.md) and manage the certificate |

## Log files

1. **Open Settings → Logs** in the Manager.
2. **Click Download full log.**
3. **Send it** with your question, plus the version and uptime from **System Information**.

The files are in `.logs/` in the runtime home.
