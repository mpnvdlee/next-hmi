# The editor workspace

Every area of the editor works the same way: pick something in the tree, see it in the middle, change it on the right.

![The four parts of the editor: the rail (1) switches areas, the tree (2) selects, the canvas (3) shows the live result, the panel (4) holds the properties.](images/editor-config-areas.png)

## The config areas

![The left rail. The numbers match the table below.](images/editor-rail.png)

| No. | Area | You edit | Guide |
|---|---|---|---|
| 1 | **Editor** | Pages, dialogs, header, sidebars and footer | [Pages](pages.md) |
| 2 | **Components** | Reusable blocks you place on many pages | [Components](components.md#passing-values-into-components) |
| 3 | **Datasources** | OPC-UA connections and static data | [Data](datasources.md) |
| 4 | **Translations** | Texts per language | [Translations](translations.md) |
| 5 | **Themes** | Colours, type, spacing | [Theming](theming.md) |
| 6 | **Alarms** | Alarm conditions and texts | [Alarms](alarms-recipes.md) |
| 7 | **Recipes** | Parameter sets | [Recipes](alarms-recipes.md#build-a-recipe) |
| 8 | **Historian** | Which variables are recorded | [Historian](historian.md) |
| 9 | **Users** | Accounts and groups | [Users](users.md) |
| 10 | **Admin** | Live diagnostics for this project | [Diagnostics](diagnostics.md#the-admin-area-per-project) |

HTTPS, the device-admin password and logs belong to the whole device. Find them on the Manager's [Settings page](diagnostics.md#the-managers-settings-page-per-installation).

## Saving your work

![The top bar: project name and warnings pill on the left; Undo, Redo, Save, Live View, Transfer, Help and Sign out on the right.](images/editor-topbar.png)

1. **Change something.** The header shows *● Unsaved changes*. Nothing is on disk yet.
2. **Check the warnings pill.** Click a finding to jump to it. Warnings do not block a save. [More](diagnostics.md#the-warnings-pill)
3. **Save** with the button or `Ctrl/Cmd + S`. This saves every area at once.
4. **Reload the live view** if you have one open.

There is no separate publish step. Closing the tab with unsaved work asks first.

> [!NOTE]
> **Users save separately.** Changes to accounts and groups get their own **Save users** and **Discard users** buttons in the header.

**Someone else changed the project?** That can be a second tab, an [AI agent](mcp.md) or [another system](api.md). With nothing unsaved, the editor shows the change right away. With unsaved work it shows a banner, *"Config was updated by another writer."*:

- **Reload page** drops your changes and shows theirs.
- **Keep unsaved changes** closes the banner and keeps your work.

**Custom widgets** compile when you save their `.tsx` file, not with this button. The editor then reloads, or shows a banner when you have unsaved work. See [Building your own widgets](custom-widgets.md).

Each save also refreshes the project's picture in the Manager. That never runs your project's events, so it never writes to a datasource.

## Keyboard shortcuts

| Keys | Does |
|---|---|
| `Ctrl/Cmd + S` | Save everything |
| `Ctrl/Cmd + Z` | Undo |
| `Ctrl/Cmd + Shift + Z` · `Ctrl/Cmd + Y` | Redo |
| `Ctrl/Cmd + C` · `Ctrl/Cmd + V` | Copy and paste the selected property, or else the selected tree row with everything in it |
| `Ctrl/Cmd + X` | Cut a tree row. Pasting it moves it |
| `Enter` · `Escape` | Confirm or cancel a rename, a table cell or a dialog |

## Working habits worth knowing

![The toolbar above the canvas.](images/editor-viewport-selector.png)

- **Try your screen: Mode.** The pencil is **Config mode**: a click selects a widget. The play button is **Test mode**: a click presses it.
- **Check other screens: Viewport.** Fit to screen, Laptop (1440×900), Tablet (1024×768) or Phone (390×844).
- **Read a dense page: Scaling.** Zooms the canvas without changing the layout.
- **Copy a binding.** Copy a property and paste it on another field: its source and everything nested in it come along.
- **Copy or move.** Copy + Paste makes a new widget with a new id. Cut + Paste, or dragging, keeps the id, so bindings to it still work.
- **Keep a real screen open.** **Live View** opens the operator screen in a new tab.
- **Send it to a panel.** **Transfer** pushes the saved project to another device. The button is off while you have unsaved changes, and it only shows when a Manager serves the editor. [How to](projects.md#push--pull-between-devices)

> [!WARNING]
> Test mode is real. Writes, recipe loads and alarm acknowledgements reach the machine and are recorded as `engineer`.
