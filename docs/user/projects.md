# Managing projects

A project is a folder with everything your HMI needs. You create, start and move projects in the **Manager**.

## The Manager dashboard

![The Manager: create a project (1), edit it (2), send it to another device (3), stop it (4).](images/manager-dashboard.png)

Open `http://localhost:8000` and sign in with the **device-admin password**. Each project has a row:

| Button | Does |
|---|---|
| **Start** · **Stop** | Runs the project, or takes it and its connections down |
| **Open** · **Open editor** | Opens the operator screens or the editor in a new tab |
| **Set as default** | This project opens at the main address, and keeps running. Handy on a panel |
| **MCP write disabled / enabled** | Whether an [AI agent](mcp.md) may change it. Off by default |
| **Rename** | Changes the name or the id. Stop it first |
| **Export** | Downloads it as a zip |
| **Transfer** | Sends it to another device |
| **Locate…** | Shows only when the folder is missing. Pick its new place |
| **Remove** | Takes it off the list. Stop it first |

Several projects can run at once, and running projects start again after a restart. The picture on a row is the main page at the last save; it stays on this device.

A new project needs no password of its own. If a row shows **Credentials unavailable**, its `users.json` is missing or damaged; repair the file.

## How to create a project

![Pick a template.](images/new-project-template.png)

1. **Click + New project.**
2. **Pick a template:** **Empty project**, or **NEXT BREW example** for a [finished demo](getting-started.md#take-the-tour-next-brew).
3. **Type a name and pick a folder.** The dialog shows where the project will be.
4. **Confirm**, then click **Open editor**.

**Already have one?**

| You have | Use |
|---|---|
| A folder on this device, for example from Git | **⊕ Add existing**, and give its path. It needs a `config.json` |
| A zip | **↑ Import zip**, see below |
| A project on another device | **⇩ Pull from peer**, see [below](#push--pull-between-devices) |

## Download & upload a project

**Download**

1. Click **Export** on the row. You get `<name>.nexthmi.zip`.

**Upload**

1. **Click ↑ Import zip** and choose the file and a folder name.
2. **Does it contain code?** The dialog lists it. Tick **I trust the source of this project and want to run its code** only if you do.
3. **Click Import.**

> [!WARNING]
> **A project can contain code**: custom widgets and external libraries. That code runs in the browser of everyone who opens the project, with the same rights as the Manager. Only import projects from people you trust. The same goes for projects from another device.

**What stays behind:** recorded history, certificates and their keys, backups and compiled widgets. The new device makes its own certificate and [asks you to trust the PLC](datasources.md#trust-the-server-certificate) again. See [What travels](files.md#what-travels-and-what-doesnt).

**Import refused?**

| Reason | Do |
|---|---|
| The project is already here | Remove the old one first, or use another device |
| The id differs only in capitals | Click **Use … instead** for a free id |
| There is no `users.json` in it | Repair the project where it came from |
| It is over 500 MB or 50 000 files | Raise the size with `NEXTHMI_MAX_PROJECT_ZIP_MB` |
| It has links or unsafe file names | Pack it again with **Export** |

## Push & pull between devices

![Build on a laptop, transfer, run on the panel.](images/diagram-transfer.svg)

Use **Transfer** on a row to send a project, or **⇩ Pull from peer** to fetch one. In the editor, save first and use **Transfer** in the top bar.

![Step 1 of the transfer: verify the other device before you type its password.](images/transfer-verify.png)

1. **Choose the device.** Pick one from the list or type its address. It needs [HTTPS](https.md).
2. **Click Verify device** and compare the fingerprint with **Settings › HTTPS** on that device.
3. **Click It matches, continue.** If it does not match, stop: nothing was sent.
4. **Type that device's device-admin password.** Tick **Remember this device** to skip this next time.
5. **Click Send**, or **Fetch** when you pull.

**The project already exists there?** Choose:

| Choice | Result |
|---|---|
| **Don't overwrite anything** (default) | The transfer stops |
| **Install as a separate copy** | A second project with a new id |
| **Replace the existing project** | Overwrites a stopped project, and puts it back if something fails |

**Keep the users on the destination** is on when you replace, so passwords operators set there stay. Groups and settings come from your project.

If it fails, the dialog says why and what to do. For pairing and certificate messages, see [Peer transfer over HTTPS](https.md#peer-transfer-over-https).

> [!WARNING]
> **Pairing gives control.** A paired device can, without the password again, download every project of the other one, including password hashes and PLC passwords, and can replace stopped projects, start what it sent, and send code. It cannot change settings, passwords or tokens. Pair only devices you trust. Lost one? Click **Revoke** under **Settings › Tokens › Paired devices** on every device it was paired with, or change their passwords. A pairing ends after 90 days without use.

## Opening a project from another version

**Older project:** **Start** asks to upgrade it first. A backup goes to its `.backups/` folder, and a notice tells you what changed.

**Newer project:** it shows **Requires update** with the version you need.

| Release | Project format | Opens in |
|---|---|---|
| 1.0.0, 1.0.1 | 9 | 1.0.0 or later |
| 1.1.0 | 11 | 1.1.0 or later |
| 1.2.0, 1.3.0, 1.3.1, 1.3.2 | 12 | 1.2.0 or later |

A patch release (1.0.1 → 1.0.2) never changes the format. Find it in `config.json` as `project.formatVersion` and `project.minAppVersion`.

## Move, repair, and remove

**You moved the folder:** click **Locate…** and pick the new place. It must be the same project.

**Rename:** stop the project first. The *name* is only a label. The *id* is in every address (`/runtime/<id>/`), so old bookmarks stop working when you change it. The folder keeps its name. An id starts with a letter or digit and has only letters, digits, `.`, `_` and `-`. Capitals make no difference: `line3` and `LINE3` are the same id.

**Remove:** your files stay on disk, unless you tick **Also delete the folder on disk**.

## What's in a project folder

Everything is a readable file, so you can keep a project in Git. An upgrade never overwrites it.

| Path | Holds |
|---|---|
| `config.json` | Page list, shell, global events, id and settings |
| `pages/` · `dialogs/` | One file per page or [dialog](pages.md) |
| `components/` | Reusable components |
| `datasources/` | Connections and their variables |
| `alarms.json` · `alarm_state.json` | Alarms, and which are active or acknowledged |
| `recipes.json` · `recipe_state.json` | Recipes, and which is loaded |
| `themes/` · `translations/` · `users.json` | Themes, [texts](translations.md), and [accounts](users.md) |
| `assets/` | [Icons, images and videos](files.md) |
| `custom-widgets/` · `external-libraries/` | [Your own widgets](custom-widgets.md) and libraries |
| `certs/` | OPC-UA certificates |
| `historian/` | [What is recorded](historian.md), and the samples of this device |
| `.backups/` | Backups made before an upgrade. You can delete them |

## Licensing, in one line

The open-source build is complete and has no licence key; what you make with it is yours. See [Licence](licence.md).
