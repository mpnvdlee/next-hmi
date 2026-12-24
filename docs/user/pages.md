# Pages & navigation

Pages are the screens operators move between. Dialogs are pages that open on top of a screen.

## How the tree is organised

![The page tree.](images/editor-page-tree.png)

Open the **Editor** area. Each section has a `+` that appears on its row:

| Section | Holds |
|---|---|
| **Header** · **Left sidebar** · **Right sidebar** · **Footer** | What stays on screen on every page. See [Layout](layout.md#persistent-chrome-shell-regions) |
| **Pages** | The screens operators navigate |
| **Dialogs** | Pages that open over a screen. They never show in a menu or in the URL |

## Add your first page

![Right-click Pages (1) and pick Add Page (2).](images/page-menu.png)

1. **Right-click the Pages row**, or use its `+`.
2. **Pick Add Page.**
3. **Open Pages** with its ▶ and click the new page.
4. **Type a Title** on the right. Menus, breadcrumbs and the browser tab use it.
5. **Add an icon, a breadcrumb label and a description** if you want them in menus.

A new project already has a **Home** page.

## Group, nest, and reorganise

Right-click a row to change the structure:

| Menu item | Makes |
|---|---|
| **Add Page** | A page, in Pages or in a page group |
| **Add Page Group** | A set of pages with its own header, footer and navigation, for tabs. Groups can nest |
| **Add Dialog** · **Add Dialog Group** | The same, in the Dialogs folder |
| **Rename** · **Cut** · **Copy** · **Paste** · **Delete** | The usual edits |

**Move a row by dragging it.** Drop on the top or bottom edge to place it beside a row, or on the middle to put it inside. Hold it over a closed row to open that row.

Dragging and Cut + Paste keep the row's id, so bindings keep working. Copy + Paste gives new ids. You can also move a page between **Pages** and **Dialogs** this way.

**Do something on arrival.** Pages and groups have an **Events** section with actions for opening and closing. Moving between pages inside a group does not run the group's own events. See [Page events](events.md#page-events).

## Overlays: a page shown on top of the current screen

Use an overlay for a confirmation, a detail panel, a keypad or a wizard.

1. **Right-click Dialogs** and pick **Add Dialog**.
2. **Build it** like any other page.
3. **On the button that opens it**, add the action **Open Dialog** and pick your dialog.
4. **In the action, choose size, placement and dimming.** Placement can be centred, against an edge, or next to the button, like a popover.
5. **Add a Close Dialog/Overlay button** in the dialog if you hide its ×.

A page from **Pages** can open the same way with **Open Page As Overlay**.

### The dialog's own settings

![The Overlay section of a dialog.](images/dialog-overlay.png)

| Setting | Default | What it does |
|---|---|---|
| **Show header bar** | on | The title strip with the ×. Hide it for a keypad; the dialog then needs its own close button, or a backdrop click |
| **Show close button** | on | The × |
| **Draggable** | off | The operator can drag it by its header bar |
| **Background usable** | off | The screen beside the dialog keeps working, and nothing dims |
| **Close on backdrop** | on | A click beside it closes it |
| **Tap through** | on | With the backdrop set to *none*, that click also reaches what lies under it |

A few things to know:

- **Background usable** suits a jog box or an alarm panel. The dialog stays open, also when the operator goes to another page, until its × or a **Close Dialog/Overlay**. Every open dialog must have it on; one normal dialog blocks the screen.
- Opening a dialog that is already on top does not stack a second one. It takes the new inputs and position.
- On a dialog group, the group's settings count.
- A page opened with **Open Page As Overlay** has only **Show header bar**.

### Inputs: one dialog for every motor

![Inputs make one dialog serve many machines.](images/diagram-inputs.svg)

1. **Select the dialog.** At the bottom of its **Dialog** section, click **+ Add** at **Inputs** and name one, for example `motorId`.
2. **Choose its type** and its kind: **Value** or **Binding**.
3. **In the dialog**, bind widgets to the input with the source **Input**.
4. **In the Open Dialog action**, fill the input in.

| Kind | Behaves like |
|---|---|
| **Value** | A copy, read when the dialog opens. Changes stay in the dialog and disappear when it closes. It can have a default |
| **Binding** | The variable itself, live. Writing it writes to the controller |

An input of type **Page** lets the caller pick a page; a **Navigate To Page** in the dialog can then go there.

**Pages have inputs too**, at the bottom of their **Page** section. They are always Values. **Navigate To Page** shows a field for each one; empty means the default.

| The operator arrives… | The page's inputs |
|---|---|
| with **Navigate To Page**, also to the page already showing | take the values the action passes, and defaults for the rest |
| any other way: a menu, tabs, **Page Group** actions, browser back or forward | start at their defaults |
| by refreshing the browser | start at their defaults. Inputs are never in the URL |

**Groups have inputs as well.** All pages in the group, and its header and footer, can read them, and they keep their values until the operator leaves the group. You can open a whole group as a dialog: a tabbed dialog with one set of inputs.

If the same input name exists twice, the innermost one wins: page before group, inner group before outer. What the action passes beats every default. For a value the whole machine shares, use a static datasource.

## Show one page inside another

Build a status strip or a motor panel once and show it in many places.

1. **Build it as a page.** Put it in Dialogs, or turn on **Hidden in menu**, to keep it out of the menus.
2. **Add an Embedded Page widget** where you want it. Find it under **Layout & structure**.
3. **Pick the Page.**
4. **Fill in the Inputs** the page declares, for example motor 1 here and motor 2 beside it.
5. **Set Width and Height** as for a Container. Content that does not fit scrolls; nothing is scaled.

To edit the embedded page, double-click it or press **Edit page**.

- Its **Page Open** and **Page Close** events run when the embed appears and disappears.
- A **Navigate To Page** inside it moves the whole screen.
- It does not bring the header and footer of its group.
- A page the operator may not see (**Visible to**) shows nothing.
- A page cannot contain itself; the save is refused. The same page twice on one screen works, but a **Widget Property** read from it may come from either copy.

## Give operators a way around

Navigation widgets read the page tree, so they are always up to date. Put them in the header or a sidebar.

| Widget | Use it for |
|---|---|
| **Navigation Menu** | The main menu: sidebar or top bar, flat or as a tree |
| **Tab Bar** | The pages of one group as tabs |
| **Breadcrumb** | Where am I, with an optional home icon |
| **Page Navigator** | Previous and next in a page group, for example a wizard. **Previous enabled** and **Next enabled** can block a step until something is filled in; **Show previous** and **Show next** remove a button |

A Navigation Menu is as wide as its labels. Set its **Width** to **Fill** to use the whole sidebar.

**Build your own tabs** with Buttons and the actions **Page Group: Next**, **Previous** and **Go To** ([actions](action-list.md#screens)). The source **Page Metadata** tells you where you are; counting starts at 0:

| You want | Bind | To |
|---|---|---|
| Light up tab 2 | the tab's active colour | Comparison: *Page group index* = 1 |
| Grey out Next on the last page | **Interactable** | Comparison: *Page group index* < *Page group last index* |
| "Tab 2 / 4" | a Label | Formula: index + 1 and last index + 1 |
