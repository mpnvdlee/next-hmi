# Installing and running NEXT HMI

Pick the portable zip for a panel PC or laptop, or Docker for a server. Both run the same projects.

| You have | Go to |
|---|---|
| A panel PC or laptop (macOS, Windows, Linux) | [Portable binaries](#portable-binaries) |
| A server with Docker | [Docker](docker.md) |
| A source checkout, to develop NEXT HMI itself | [The developer guide](../dev/INDEX.md) |

> [!IMPORTANT]
> A project writes to PLCs, and anyone who can edit it can run code on the device. Read [Network advice](network-access.md#network-advice) before you connect it to a network.

## Portable binaries

You need no installer, no admin rights and no extra software.

### Installing

1. **Download** `nexthmi-community-<os>-<arch>-<version>.zip` from the [release page](https://github.com/mpnvdlee/next-hmi/releases).
2. **Unzip it** in a folder you can write to.
3. **Start it:** double-click `nexthmi.command` (macOS) or `nexthmi.exe` (Windows), or run `./nexthmi` in a terminal (Linux).
4. **Allow it once** if your system [asks](#first-run-gatekeeper-prompts).
5. **Open** `http://localhost:8000` in a browser.
6. **Type the setup code** from the terminal window and choose a password.

![The setup screen: the code from the terminal, then a new password twice.](images/first-run-setup.png)

Keep the terminal window open; the program runs in it. Press `Ctrl-C` there to stop.

**From another device:** use an address under **On the network** in the terminal window.

**Another port or folder?** Set an [environment variable](docker.md#environment-variables) before you start it.

> [!IMPORTANT]
> Set the password right after the first start. Until then, anyone who can read the terminal or the log can claim the device. The code works once, a restart prints a new one, and five wrong tries lock that address out for a minute.

**Requirements:** macOS on Apple silicon, Windows x64, or Linux x64 with glibc 2.38 or later (Ubuntu 24.04, Debian 13, Fedora 39).

### First-run gatekeeper prompts

The builds are not signed, so the system asks once.

**macOS**, *"developer cannot be verified"*: run this once, then start again.

```bash
xattr -dr com.apple.quarantine /path/to/nexthmi-macos-arm64/
```

Or right-click → *Open*, for both `nexthmi.command` and the `nexthmi` file next to it.

**Windows**, *"Windows protected your PC"*: click *More info* → *Run anyway*.

A signed build is part of a [commercial licence](../../COMMERCIAL.md#signing).

### Upgrading a binary install

1. **Stop it** and download the new zip.
2. **Unzip it to a new folder**, or replace the files in the old one: `nexthmi`, `nexthmi.command`, `_internal/` and `version.txt`.
3. **Start it.** Your projects and passwords are stored elsewhere and stay.

### Start it with the computer

The program does not install a service. To start it by itself, use `launchd` (macOS), *Task Scheduler* (Windows) or a systemd unit (Linux).

### Documentation

This guide is in the zip: open `docs/index.html`, or click **Help** in the editor. With Docker or from source, **Help** opens the website.

### Limitations

- No macOS build for Intel.
- No automatic updates. Check the release page.
- It does not run as a service by itself.

## Docker

Running it on a server? Follow the steps on the [Docker](docker.md) page.

## HTTPS

Without HTTPS, passwords cross the network readable. [Turn it on](https.md) on every network you do not control.

## Managing projects

The Manager is where you create, start and move projects: see [Managing projects](projects.md). About its password:

- It protects the **Manager and every editor**. A sign-in lasts one day.
- It does **not** protect the operator screens. Anyone who can reach the device can open and operate them. See [Network access](network-access.md).
- **Settings › Security › Sign out everywhere** ends all sign-ins. Changing the password ends all but yours, and all device pairings.

## On-disk model

| Folder | Holds | How many |
|---|---|---|
| **Runtime home** | The project list, passwords, logs, certificates | One per installation |
| **Project folder** | Everything of one project | As many as you like, anywhere |

An upgrade never changes your files. A project from an older version is converted when you ask for it, after a backup.

### Runtime home

By default `Documents/NextHMI` in your user folder, or `/data` in Docker. The terminal window shows it at `Runtime home`.

```
<runtime_home>/
  projects.json           the project list
  .manager-auth.json      device-admin password (hashed) and sign-ins
  .logs/                  logs
  tls/                    HTTPS setting and certificates
  .widget-build/          compiled custom widgets (made again when needed)
  .mcp-tokens.json        MCP and API tokens (hashed)
  .peer-*.json            paired devices, their certificates and transfers
  .embedding.json         sites that may show NEXT HMI in a frame
  .install-id.json        random id for usage reporting
  .telemetry*             usage-reporting settings
```

It uses the first of these that exists:

1. `NEXTHMI_DATA_DIR`
2. The path in the bootstrap file: `~/.config/nexthmi/runtime.json`, or `%APPDATA%\NextHMI\runtime.json` on Windows
3. `.dev-runtime-home/` in a source checkout
4. The default folder

### Changing the runtime home

1. **Stop** NEXT HMI.
2. **Move** the folder.
3. **Set `dataDir`** in the bootstrap file to the new path, or set `NEXTHMI_DATA_DIR`.
4. **Start** it again.

### Changing the default projects root

New projects go to your **Documents** folder; each dialog lets you pick another. To change the default, stop NEXT HMI, set `defaultProjectsRoot` in `projects.json` and start it again.

### Project folder

All files and folders are listed in [What's in a project folder](projects.md#whats-in-a-project-folder).

## Usage reporting

NEXT HMI reports that it is running, at start and once an hour, to `https://next-hmi.com/ping`. It is the only connection it makes on its own. It tells us how many installations are active and whether people get as far as connecting a PLC.

**Turn it off** in **Settings → Usage reporting**, or with `NEXTHMI_TELEMETRY=off`. The variable wins over the setting.

It never sends names of projects, pages or variables, values, addresses, users or licence data, and we store no IP address. Without internet it simply does nothing. This is everything it sends:

| Field | Example | Meaning |
| --- | --- | --- |
| `installId` | `f1c74a5c…` | Random id of this installation. Delete `.install-id.json` for a new one |
| `sessionId` | `9a07e2c1…` | Random id of this run |
| `event` | `start` / `heartbeat` | At start, or hourly |
| `version` · `edition` | `1.4.0` · `oss` / `ee` | The build |
| `os` · `osRelease` · `python` | `Darwin` · `25.6.0` · `3.14.6` | The platform |
| `installMethod` | `bundle` / `docker` / `source` / `other` | How it was installed |
| `uptimeS` | `86400` | Seconds since the start |
| `connected` · `pageSaved` · `mcpUsed` | `true` | Whether this ever happened here |
| `pages` · `tags` · `opcuaConns` | `11-100` | Size class: `0`, `1-10`, `11-100` or `100+` |
| `mcpEnabled` | `false` | Whether a project allows MCP |
| `prevExit` · `prevVersion` | `clean` / `unclean` / `none` · `1.0.0` | How the previous run ended, and its version if different. Only at start |

After you connect a PLC and save a page, the Projects page asks once whether you use NEXT HMI in a machine or product. **Tell us about it** opens a contact form on next-hmi.com, with your installation id filled in while usage reporting is on. Nothing is sent until you submit it. **Not now** closes the question for good.
