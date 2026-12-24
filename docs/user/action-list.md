# All actions

Every action you can pick, by group, and what it does.

## Screens

| Action | Does |
|---|---|
| **Open Dialog** | Opens a page or group from the **Dialogs** folder and fills in its [inputs](pages.md#inputs-one-dialog-for-every-motor). A *Value* input is read once, when it opens. A *Binding* input stays live and writes to the controller |
| **Open Page As Overlay** | Opens a page or group from **Pages** on top of the screen, without inputs |
| **Close Dialog/Overlay** | Closes the one you name, or the current one if empty |
| **Navigate To Page** | Goes to a page and closes open dialogs, except those with **Background usable**. Fills in the page's inputs, if it has any. In a dialog, **Page** can also be an input of type **Page** |
| **Page Group: Next** · **Previous** | Shows the next or previous page of the nearest group, or of its parent (**Target group**). Stops at the ends |
| **Page Group: Go To** | Shows the page at **Index**, counted from 0. If you reorder the pages, the same index shows another page |

Both open actions have these fields:

| Field | Options |
|---|---|
| **Size** | `auto`, `small`, `medium`, `fullscreen` or `fixed` with a width and height |
| **Placement** | `center`, an edge, or next to the button that opened it: `trigger-above`, `-below`, `-left`, `-right`. It moves to the other side if there is no room. Not with `fullscreen` |
| **Backdrop** | `dim` darkens the screen behind, `none` does not |

For normal menus use a [navigation widget](pages.md#give-operators-a-way-around). If you move a page between **Pages** and **Dialogs**, the action that opens it must change too; the warnings pill tells you.

## Machine

| Action | Does |
|---|---|
| **Write Data Variable** | Writes a value to a writable variable |
| **Toggle Boolean Variable** | Flips true and false. The server reads the current value first, so an old screen cannot write the wrong one |
| **Edit Value** | Opens a numpad on a number. **Apply** writes, **Cancel** writes nothing. Set **Title**, **Unit**, **Min**, **Max**, **Decimals**, **Allow negative** and **Position** if you like |
| **Recipe: Load** | Writes a saved dataset to its variables. **Verify** reads them back and fails if one did not take. Skipped variables are listed in `failures` as `read_only` or `disabled` |
| **Recipe: Save** | Saves the live values into a dataset. Empty means the loaded one |
| **Acknowledge All Alarms** | Acknowledges all open alarms in the name of the signed-in user |

Details for the first three:

- **Arrays:** pick one element (`Steps[2]`), or pick the array and fill in the index box below it. Write Data Variable without an index writes the whole array, as JSON.
- **In a dialog, component or Repeater:** use the source pill on **Variable** to write to an **Input** or a **Repeat Item**.
- **Edit Value limits:** without a **Min** or **Max** it uses the range set on the variable. Empty **Decimals** means none for an Integer. The minus key is off when the lower limit is 0 or more.
- **They can fail** with `read_only` when the variable is not writable, and Toggle with `value_unavailable` when there is no value yet.

## Session

| Action | Does |
|---|---|
| **Login User** | Signs in with a **Username** and **Password** |
| **Logout User** | Goes back to the auto-login user |
| **Update User** | Adds or changes an account: **Groups** (ids, separated by commas), **Password**, **Language**. Empty fields stay as they are. User admins only |
| **Delete User** | Removes an account. User admins only; not your own or a locked one |
| **Change Own Password** | Needs the current password |

Build the screens for these with [Sign in and out](users.md#sign-in-and-out-on-a-screen) and [Manage users from the runtime](users.md#manage-users-from-the-runtime).

## Interface

| Action | Does |
|---|---|
| **Set Language** | Switches language by code, such as `nl-NL`. See [Translations](translations.md) |
| **Set Theme** | Switches theme by id, for example day and night. See [Theming](theming.md) |
| **Show Alert** | Asks a question. **OK** and **Cancel** each run their own actions. **Dismissible** decides whether clicking away counts as cancel |
| **Show Toast** | Shows a short message: `info`, `success`, `warning` or `error`. It disappears after **duration** (4 seconds), or stays with **discard** `manual` |
| **Reload HMI** | Reloads this screen only. Actions after it do not run |

## Logic

| Action | Does |
|---|---|
| **If / Else** | Runs **Then** or **Else**, depending on a condition |
| **Delay** | Waits a number of milliseconds. Useful before a toast that shows a value the PLC has to confirm |
| **Run Component Actions** | In a [component](components.md#passing-values-into-components): runs the actions each instance set on one of the component's **Actions** properties |
