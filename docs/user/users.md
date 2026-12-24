# Users, groups & permissions

Decide who sees what, and who may change what. You put users in **groups** and tick groups on widgets; there is no scripting.

![The same card for a guest and for an administrator.](images/group-gate.png)

| Word | Means |
|---|---|
| **Group** | A role, such as `operator`. A new project has `guest` and `admin`; add your own |
| **User** | A name, a password and at least one group |
| **Guest** | Everyone who has not signed in. It always exists and never has a password |

## Add users and groups

![The Users area: groups and users on the left, one user's settings on the right.](images/users-area.png)

1. **Open the Users area** in the left rail.
2. **Add a group** and give it a **Label**, such as `Operators`. Its id is fixed after that, so keep it short.
3. **Add a user:** a **Username**, a **Password** and one or more **Groups**.
4. **Click Save users** in the header. Users save separately from pages.

Running panels follow at once. A user you removed, or whose password changed, is signed out.

**Good to know**

- Passwords are stored hashed. The field shows *(unchanged)*; type a new one to replace it.
- A user without a password cannot sign in.
- Five wrong passwords lock that username for a minute (`rate_limited`), even for the right one.
- Sixty wrong ones in a minute from one address block that address for 30 seconds. At 300 from all addresses together, all sign-ins wait 30 seconds. Behind a proxy on another machine, set [`NEXTHMI_FORWARDED_ALLOW_IPS`](https.md#behind-a-terminating-proxy), or all browsers count as one address.

## Gate what a group can see and do

![The Visibility section with Interactable limited to administrators.](images/gate-groups.png)

1. **Select the widget** and open **Interactable** in its **Visibility** section.
2. **Tick the groups** that may use it. No ticks means everyone.
3. **Save**, and test it in the live view by signing in.

| You want | Set |
|---|---|
| Hide something | **Visible** → tick who may see it |
| Show it, but lock it | **Interactable** → tick who may use it |
| Show another text per role | **Text** → **If Condition** with **User Groups** |

> [!WARNING]
> This changes the screen, not what the server accepts. See [What the server enforces](#what-the-server-enforces).

### What a locked widget does

It is dimmed, and pressing it or using the keyboard does nothing. What the operator sees when pressing is up to you, at **Settings** → **Locked feedback**:

| Mode | On press |
|---|---|
| **Marker at pointer** (default) | A ⊘ flashes at the finger |
| **Notification** | A message: *Interaction not permitted* |
| **None** | Nothing |

**Open the sign-in dialog instead:** add **Open Dialog** to the [onInteractionDenied event](events.md#global-events), and set the mode to **None**. The event runs for every locked widget, also one locked by a variable.

## Sign in and out on a screen

![The NEXT BREW sign-in dialog.](images/sign-in-dialog.png)

**1. Build the dialog**

1. Add a dialog with a **Dropdown** for the name. Set its **Options** to **User Data** → **All users**.
2. Add a **String Input** for the password, and tick **Password field**.
3. Add a **Button** with the action **Login User**. Bind **Username** and **Password** to the two fields, with the source **Widget Property**.
4. At **On Success** add **Close Dialog/Overlay**; at **On Failed** add **Show Toast**.

**2. Add it to the header**

| Widget | Settings |
|---|---|
| **Label** with the name | **Text** → **User Data** → **Username** |
| **Button** *Sign in* | **On Pressed** → **Open Dialog**. **Visible** → **Comparison**: username equals `guest` |
| **Button** *Sign out* | **On Pressed** → **Logout User**. **Visible** → **Invert** of that comparison |

NEXT BREW has all of this ready to copy.

**With a PIN:** set the String Input's **Keyboard** to **Keypad** and put **Login User** in its **On Submit**. The field becomes a numpad and **Enter** signs in. **Numeric** opens the numpad only when tapped; **Focus when shown** opens it right away. A **Password field** never lets the browser save the password.

Each open screen has its own sign-in; two tabs can have two users. To go to another page after signing in or out, use the [onUserLoggedIn and onUserLoggedOut events](events.md#global-events).

**With a badge reader or MES:** see [Panels: sign users in and out](api.md#panels-sign-users-in-and-out).

## Settings: auto-login and user admins

Select **Settings** in the tree of the Users area.

| Setting | Means |
|---|---|
| **Auto-login user** | Who a screen starts as, and goes back to after signing out. Usually `guest`. Another user gives an unattended panel that user's rights |
| **User admins** | Groups that may manage users on the screens. `Admin` by default; empty means nobody |
| **Require sign-in** | See [What the server enforces](#what-the-server-enforces) |

Each user has a **Runtime** section:

| Setting | Means |
|---|---|
| **Language** | The language that comes on when this user signs in |
| **Prevent delete** · **Lock password** · **Lock groups** | What cannot be changed on the screens. Useful for a shared account. In the editor and the API you still can |

## Manage users from the runtime

Let a shift lead add operators or reset a password at the machine. You build the page yourself:

1. **Show the list.** Add a **Repeater** with **Items** → **User Data** → **Accounts (user admins)**. Read each account with **Repeat Item**: `value` (the username), `groups`, `groupIds`, `language`, `lockedDelete`, `lockedPassword` and `lockedGroups`.
2. **Add or change.** Give a Button the action **Update User** and bind its fields to inputs. For the group, use a Dropdown with **User Data** → **All user groups**. A new username makes a new account; empty fields stay as they are.
3. **Delete.** Use **Delete User** with **Repeat Item** → `value`.
4. **Own password.** Use **Change Own Password**, for everyone who is signed in.
5. **Show refusals.** Add a **Show Toast** with **Action Result** → `reason` at **On Failed**.

The server checks every change: only user admins may do it, and for others the list is empty. Nobody can delete their own account or leave the user-admin group.

**A new version of the project keeps these accounts.** When you [replace a project](projects.md#push--pull-between-devices) on the machine, its accounts, passwords and languages stay, and groups and settings come from you. A group that is still in use is kept. Untick **Keep the users on the destination** to overwrite them.

## What the server enforces

By default the server accepts a write from **anyone who can reach the panel**, signed in or not. It checks only that the variable is enabled and writable. Groups decide what the screen shows.

| To stop | Do |
|---|---|
| An operator changing a value | Lock or hide the button for their group |
| Anyone writing a variable | Make it read-only in its [datasource](datasources.md) |
| Changes when nobody is signed in | Turn on **Require sign-in** in **Users › Settings** |
| Other devices on the network | Put the panel on [its own network](network-access.md#network-advice) |

**Require sign-in** refuses writes, recipe loads and saves, alarm acknowledgements and `POST` requests with `sign_in_required`. The auto-login user does not count as signed in. It does not look at groups: any signed-in user may do any of these.

**What is recorded:** a write, recipe load or acknowledgement gets the name of the signed-in user, `guest` when nobody is, or `engineer` from the editor's Test mode.

## How this relates to the device-admin password

| Password | Opens | Belongs to |
|---|---|---|
| **Device-admin** | The Manager and every editor | The device |
| **A user's** | Signing in on the screens of one project | The project (`users.json`) |

No group gives access to the editor. Whoever has the device-admin password can change everything, including users.

> [!IMPORTANT]
> **The operator screens need no password.** Anyone who can reach the panel can open and operate them, and can see all usernames and group names, but not who is in which group. The full list is in [What is reachable without a password](network-access.md).

## If `users.json` goes bad

A damaged file is kept as `users.json.bak.invalid.<timestamp>` and replaced by the defaults: only `guest`, and the groups Guest, Operator, Engineer and Admin. The rest of the project is untouched. Repair the backup and put it back to get your accounts back.
