# Global & page events

Run actions without a button: when the screen starts, a page opens, someone signs in or a variable changes.

## Global events

Run actions when something happens in the whole project. Select **Global Events** in the tree and add actions to:

| Event | Runs |
|---|---|
| **onHmiLoaded** | Once, when a screen has started. It waits up to 3 seconds for the first values |
| **onPageLoaded** | On the first page and on every page change |
| **onUserLoggedIn** | When someone signs in here, and again on a reload that keeps the sign-in. Not for the auto-login user, and not when one user replaces another |
| **onUserLoggedOut** | When the sign-in ends |
| **onLocaleChanged** | When the language changes |
| **onInteractionDenied** | When someone presses a locked widget. A good place to open the sign-in dialog |
| **Variable Changed** | When a variable you pick changes, and once at start. Add an **If** to react to one value only, for example to open a popup when a door opens |

Each screen runs its own events. A sign-in on the line panel does nothing in the control room.

> [!WARNING]
> **Variable Changed** runs on *every open screen*. That is right for a popup, but a write is sent once per screen. Leave writes that must happen exactly once to the PLC.

## Page events

Select a page or page group and fill in its **Events** section.

| Event | Runs |
|---|---|
| **Page Open** · **Page Close** | When the operator arrives at the page, or leaves it |
| **Group Open** · **Group Close** | When the operator enters or leaves the group as a whole. Not when moving between its pages |

In the **Dialogs** folder they are called **Dialog Open**, **Dialog Close**, **Dialog Group Open** and **Dialog Group Close**.

- Order: **onPageLoaded** first, then groups from the outside in, then the page. Leaving goes the other way.
- A page opened as a dialog runs its own events, but not those of its group.
- The events can read the page's or dialog's **Inputs**.

> [!IMPORTANT]
> **Close is not a shutdown hook.** It does not run when the browser is closed or refreshed. Anything safety depends on belongs in the PLC.
