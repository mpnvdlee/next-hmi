# Getting started

Go from nothing to a working screen in about 15 minutes. You need no PLC.

| Step | You get |
|---|---|
| [1. Choose how to run it](#choose-how-to-run-it) | A running server |
| [2. First run](#first-run-step-by-step) | A password and your first project |
| [3. Build your first screen](#build-your-first-screen) | A live value, two buttons and a status |

## Choose how to run it

Pick one. All three run the same server and open the same project folders, so you can switch later.

| You want to | Use | Start it with |
|---|---|---|
| Run it on a **panel PC** or laptop | Portable zip | macOS `./nexthmi.command`, Windows `nexthmi.exe`, Linux `./nexthmi` |
| Run it on a **server** | Docker | the command below, or `./install.sh` from the offline installer zip |
| **Develop** with hot reload | From source | `python start-dev.py` |

```
$ docker run -d -p 8000:8000 -p 8443:8443 -v nexthmi-data:/data ghcr.io/mpnvdlee/next-hmi:latest
```

Downloads and details per platform: [Installing and running](install.md).

## First run, step by step

1. **Start the server** with one of the commands above.
2. **Open the Manager** at `http://localhost:8000`.
3. **Type the setup code.** The server printed it in the terminal window. With Docker, run `docker logs nexthmi`.
4. **Choose a password** of at least 8 characters and click **Set password & continue**. This is the *device-admin* password: it protects the Manager and the editor.
5. **Click + New project** and pick **Empty project**.
6. **Click Open editor** on the project's row.

![The setup screen on a new installation: the setup code, then the new password twice.](images/first-run-setup.png)

> [!TIP]
> Want something finished to look at first? Pick the **NEXT BREW example** template in step 5 and [take the tour](#take-the-tour-next-brew).

**Addresses to remember**

| Address | Opens |
|---|---|
| `localhost:8000` | The Manager: all projects on this device |
| `/runtime/<project>/` | The operator screens |
| `/editor/<project>/` | The editor |

The server keeps its own files in the *runtime home*, by default `~/Documents/NextHMI/`. See [Runtime home](install.md#runtime-home).

## Build your first screen

You build a line overview with a speed, a **Start** and a **Stop** button and a status. A **Static Variables** datasource plays the PLC: its variables hold whatever the screen writes. A real PLC works the same way later.

### 1 · Create the stand-in data

![The Datasources area with both variables in place.](images/datasource-variables.png)

1. In the left rail click **Datasources**. Click `+` on the **Datasources** row, choose **Static Variables** and name it `Demo`.
2. Right-click in the empty table and pick **Variable**. Double-click its name and type `Speed`. Its type is already `Float`.
3. Add a second variable, name it `Running` and set its **Data Type** to `Boolean`.
4. Check that both show **RW** under Access. RW means the screen may write them; click the badge to change it.
5. Click **Save**.
6. Click **⚡ Live**. The **Value** column shows `0` and `false`. A dash means you have not saved yet.

### 2 · Make a page

![The menu on the Pages row.](images/page-menu.png)

1. In the left rail click **Editor**. Right-click the **Pages** row.
2. Pick **Add Page**.
3. Open **Pages** with its ▶ and click **New Page**.
4. In the panel on the right, set **Title** to `Line overview`.

### 3 · Show a live value

![The widget picker. Type to search, then click a card.](images/widget-picker.png)

1. Right-click your page and pick **Add Widget/Component…**. Search for `display`.
2. Click **Value Display**.

Now connect it to the variable:

![A Value Display bound to Demo:Speed.](images/bind-a-value.png)

1. Click the new **Value Display** in the tree.
2. Click the small square left of **Value** (the *source pill*) and choose **Variable**.
3. Click the pencil. In the picker, click `Speed` under `Demo` and then **Confirm**.
4. Set **Label** to `Line speed` and **Unit** to `m/min`.

The canvas shows `0,0`: the live value.

![The variable picker: click the variable (1), then Confirm (2).](images/variable-picker.png)

> [!NOTE]
> The picker only lets you confirm a variable of the right type. A Value Display takes a number; a Label's **Text** takes a `String`.

### 4 · Write back with a button

![The Start button's action.](images/action-write.png)

Add a **Button** to the page and set its **Label** to `Start`. Then:

1. Next to **On Pressed** click **+ Add** and choose **Write Data Variable**.
2. Set **Variable** to `Demo` → `Running`.
3. Set **Value** to **True**.
4. Leave **On Success** empty. Actions you add there run after a successful write.

Add a second Button named `Stop` that writes **False** to the same variable.

### 5 · React to the value

![Text that depends on a condition.](images/if-condition.png)

1. Add a **Status Pill** to the page.
2. Click the source pill of **Text** and choose **If Condition**.
3. Set **Condition** to the variable `Demo` → `Running`.
4. Type `Running` under **When True** and `Stopped` under **When False**.
5. Do the same for **Tone**: `ok` when true, `neutral` when false.

### 6 · Try it, then save

![Test mode: your own buttons work inside the editor.](images/test-mode.png)

1. Click the play button (**Test mode**) in the toolbar above the canvas.
2. Click **Start**.
3. The pill turns to *Running*. **Stop** turns it back.
4. Click **Save**, or press `Ctrl/Cmd + S`.

Click **Live View** to open the operator screen in a new tab. After a later save, reload that tab to see the change.

**Next:** [connect a real PLC](datasources.md), [add more widgets](widgets.md) or [arrange them](layout.md).

## Take the tour: NEXT BREW

NEXT BREW is a finished demo brewery with alarms, recipes, two themes and two languages. Create it with **+ New project** → **NEXT BREW example** and click **Open**.

1. **Look at the Machine page as a guest.** The setpoints are greyed out.
2. **Click Sign in** and use `brewer` / `espresso`.
3. **Look again.** The setpoints work and a **Service** card appears.
4. **Raise the boiler temperature above 96 °C.** An alarm pops up.
5. **Sign out.** The setpoints lock again.

![The same card for a guest and for an administrator.](images/group-gate.png)

Sign in as `barista` / `latte` to see an operator, who may not change the setpoints. Then open the editor to see how it is built: the locks are two properties, **Visible** and **Interactable**. More in [Users, groups & permissions](users.md).

> [!NOTE]
> These locks shape the screen. They do not stop a script on the network: see [What the server enforces](users.md#what-the-server-enforces).
>
> The example writes starting values when it loads, through its `onHmiLoaded` event. Check that event before you point the project at a real PLC. See [Global events](events.md#global-events).
