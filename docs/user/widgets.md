# Adding & arranging widgets

Widgets are the pieces you drop on a page. This chapter covers placing them, moving and nesting them in the tree, and configuring them through the schema-driven properties panel.

## Place a widget

1. **Open the picker** — Right-click a page or a container in the widget tree (or click the `+` on the row) and choose **Add Widget/Component…**. A searchable drawer opens with one card per type — icon, name and description — grouped by category, each badged **Built-in**, **Custom** or **Component**.
2. **Pick a type** — Search by name or scan the categories, then click the card — say **Button** or **Icon**. It's inserted into the tree at the point you clicked and selected for you.
3. **Position it in the tree** — Use **Move up** / **Move down** or drag the row to set stacking order, and drop it inside a **Container** to nest it. A placed **Component** that declares slots hosts widgets the same way — one group per slot in the tree ([slots →](properties.md#passing-widgets-into-a-component-slots)).
4. **Configure it on the right** — The properties panel lists exactly the fields this widget declares. Fill them in — many can be bound to live data instead of typed literally. The panel header says what you selected — *Widget · Button*, or *Component · Motor* for a placed component, which links straight to that component in the **Components** area, where its own design is edited.

> [!TIP]
> **Don't know the name?** The picker searches names, types and descriptions, so typing part of what you're after is enough — the drawer is the only way to pick a type, so there are no sub-menus to scan.

> [!TIP]
> **Containers are added their own way.** A `Container` has its own **Add Container** menu item rather than living in the widget list, because it's the thing that *hosts* other widgets. Drop widgets into it to build layout — see [Layout](layout.md).

![The properties panel for a selected Ring Gauge. Each row is one schema field — the small square on the left opens the source picker, and the purple link icon marks a row already bound to a variable.](images/editor-property-panel.png)

## Schema-driven properties

Every widget declares a **schema** — the list of fields it exposes and the type of each. The panel renders the correct editor per field, so you never type a color into a text box:

- a `color` field opens a color picker (with theme-token support),
- an `icon` field opens the icon picker, an `image` field the asset picker,
- a `select` shows a dropdown of allowed values,
- a `struct` field (custom widgets can declare one) binds a struct variable that carries every member the field asks for.

Most fields also carry a small **source pill** — that's where a static value becomes a live binding. Full detail in [Dynamic properties](properties.md).

## Make controls do something: actions

Interactive widgets (**Button**, **Menu Toggle**, and a **Button Container** — a Container you press as a whole) have an **Actions** field holding a list that runs, top to bottom, when the control is pressed; others, such as a Dropdown's **On Change**, run one on their own event. The fourteen action types cover five jobs:

- **Screens** — open or close a **dialog**, or open an ordinary page as a **page overlay**.
- **Machine** — **write a variable** (set a coil, a mode, a setpoint), **toggle a Boolean**, or **load / save a recipe**.
- **Session** — **log a user in or out**.
- **Interface** — switch **language** or **theme**, raise a **toast**, or put a confirm **alert** in front of a dangerous write.
- **Logic** — run one list or another on a condition with **If / Else**.

The six that cross the wire carry `onSuccess` / `onFailed` / `onSettled` handler lists, whose actions can read the outcome with `$result`. Full catalog, fields and worked examples: [Actions & events](actions.md).

> [!NOTE]
> **Moving between pages is not an action.** Navigation widgets read the page tree instead — see [Pages & navigation](pages.md#give-operators-a-way-around).

> [!NOTE]
> **Visibility & permissions.** Every widget exposes **Visible** and **Interactable** booleans, and both arrive already wired to the `$userGroups` source with no groups ticked. Tick the groups and it becomes a group test — a Start button restricted to *operator* renders read-only for everyone else, with no scripting and no source to switch first. See [Users, groups & permissions](users.md#gate-what-a-group-can-see-and-do).

> [!TIP]
> **Showing who is signed in.** A Label bound to `$user` names the current user, and two Buttons gated on the guest sign in and out — see [Sign in and out on a screen](users.md#sign-in-and-out-on-a-screen).

## Show another site: the Web Frame

A **Web Frame** shows a web page inside the panel — a supplier portal, a camera's own page, a device's diagnostics. Its **sandbox** is on unless you turn it off; allow only what the page needs.

The frame and the page it shows can exchange messages:

- **Outbound variable** — each new value is posted to the page, and only to the **Outbound target origin**. Left empty (**Same as the URL**, the default) that is the origin of the URL: `https://portal.example.com` for `https://portal.example.com/orders`. The panel shows it under the field. A URL with no origin of its own — empty, a relative path, `about:blank`, a `data:` URL — gets nothing.
- **Allowed inbound origins** — the sites whose messages the frame accepts, comma-separated. Each accepted message runs **On Message** and is written to the **Inbound variable**, so list only sites you trust to write that variable. `*` is not allowed: the frame ignores it, so with no site listed it ignores every message. Neither is `null`, the origin a sandboxed page sends from unless **Allow same-origin** is on, since every site the frame could show shares it. To take messages from a page in the sandbox, turn on **Allow scripts** and **Allow same-origin** and list its site.

When the URL comes from a variable, a URL parameter or any other source and the sandbox is off, the properties panel warns: whoever can change that source decides which site the panel shows, with full access to its messages. **Turn on sandbox** in the warning switches it back on.

> [!IMPORTANT]
> **What changed for existing Web Frames.** A fixed URL with its site listed keeps working as before. The rest now behaves like this, and the [warnings pill](diagnostics.md#the-warnings-pill) reports each case:
>
> | Setting | Before | Now |
> |---|---|---|
> | Outbound target origin, empty | `*` | The origin of the URL |
> | Outbound target origin, `*` | Sent to any site | Treated as the origin of the URL; a warning |
> | Allowed inbound origins, `*` or `null` | Every message accepted | Every message ignored until sites are listed; an error |
> | URL from a variable, sandbox off | No notice | A warning in the panel |

## Draw a process: the Process Flow widget

A **Process Flow** widget holds a whole process drawing — tanks, valves, pumps, P&ID symbols and the pipes between them — in one widget. Its **Layout** row shows how many parts and pipes it holds; **Edit layout…** opens the drawing editor:

- **Add parts** — drag one from the palette on the left onto the canvas, or click it to drop it in the middle. The palette has basic parts (tank, mixer, source / sink, process unit, text label) and P&ID symbols by category — vessels, heat transfer, movers, valves, in-line parts, instruments, and flow arrows, junction dots and areas — with a search box.
- **Draw pipes** — drag from a port dot on one part to a port on another, or pick the pipe tool (**P**) and drag from part to part. Pipes route at right angles on their own; select one and drag its handles to move a segment, and **Reset to auto** to undo that.
- **Arrange** — move, resize, rotate and flip, align and distribute a multi-selection, lock a part in place, copy, paste and duplicate — from the icon bar above the selection's properties or by right-clicking it. **Ctrl Z** / **Ctrl Y** undo and redo; the canvas pans with **Space** or the middle button and zooms with the wheel. **?** lists every shortcut.
- **Make it live** — select a part or pipe; its **Data** rows are the same rows as the properties panel, each with a source pill. Bind a field to a variable through the picker, or give it any other source — **If**, **Formula**, **Switch**, a translation — exactly as for a widget property. Parts offer the fields they draw (a tank's **Name** and **Level (%)**, a valve's **Open**, a pump's **Running / on**, an instrument's **Value** and **Unit**, a label's **Text**, an area's **Title**, tags) plus **Color**, **Visible** and **On click**; pipes offer **Color**, **Label**, **Flow** and **Visible**. The canvas is always live: it shows every bound field with the current PLC values, animates flowing pipes and running motors, and falls back to the fixed value while a source has none yet. A part with **On click** actions runs them when clicked; without, clicking switches a part whose Open or Running field is a writable variable.

**Save** stores the drawing on the widget; **Cancel** asks before throwing edits away. **⋯ → Layout JSON…** shows the layout as text to copy elsewhere or paste in.

## Bring your own drawing: the SVG View widget

An **SVG View** shows an SVG you made yourself — a machine, a line, a plant overview, flat or drawn in 3D — and makes parts of it live: colour them, hide them, grey them out, make them clickable, and bring one forward while the rest fades. Put the file in `assets/images/` and pick it as the widget's **SVG file** ([Files](files.md)). The drawing keeps its own colours, gradients and soft shadows, and scales to the widget's box with its proportions kept.

![An isometric PCB assembly line in an SVG View: Pick & Place 2 is the highlighted part and stays bright, while the loader, paste printer, the red-coloured Pick & Place 1, the orange-coloured reflow oven and the AOI fade into the background.](images/svg-view-highlight.png)

### Prepare the drawing

A *part* is any element or group of the drawing that has an **id**. Give the shapes you want to control a name in your drawing program — in Inkscape **Object Properties → ID**, in Illustrator the layer or group name (export with **Object IDs: Layer Names**) — such as `pump1`, `valve_in` or `btn_start`. Ids a program generates on its own (`path123`, `g45`) are not offered.

- **Group what belongs together** and name the group: a whole machine as `pnp1`, so colouring or hiding it takes every shape it is made of. A part may sit inside another — a lamp `pnp1_lamp` inside the machine — and keeps its own settings.
- **Draw parts in light colours.** A part's colour is laid over it like a tinted glass, so a light grey machine turns clearly green while a dark one barely changes.
- **Embed bitmaps.** A photo or texture inside the drawing works when it is embedded in the file (Inkscape asks on import). The file is cleaned when it loads: scripts, links, animation, HTML islands and anything that loads another file — a linked image, a web font, a stylesheet with an outside `url()` — are dropped. Shapes, text, gradients, patterns, masks and filters such as blur and drop shadow stay.
- **Turn text into paths** (Inkscape **Path → Object to Path**) when its exact font matters: text is drawn with the fonts of the screen that shows it.

Two views of the same file, on one page or in a component used twice, do not affect each other.

### Set up the parts

![The SVG parts dialog for pcb-line.svg: the drawing on the left with Pick & Place 1 selected and bright, the parts list top right with a colour dot and Select, Inactive or Hidden tags per row, and below it the selected part's Color, Visible, Active and On click settings.](images/svg-view-parts-editor.png)

**Parts → Edit parts…** opens the drawing beside the part list. **+ Add** adds the next named id of the drawing; type another in the row or pick it from the row's dropdown. Click a part in the drawing to select it in the list, or click its row; the selected part's settings show below the list, and the drawing dims everything else so you can see which shape it is.

Each row shows the part's colour as a dot — a dashed ring when the colour comes from a variable or another source — and tags for what is set: **Hidden**, **Inactive**, **Select** or **Action**. An id the file no longer has is kept with a warning, so re-exporting a drawing never silently loses its settings. **Save** stores the list (rows without an id are left out); **Cancel** drops your changes.

Each part has:

- **Color** — tints the part while its shading stays visible, so a grey pump turns into a green pump rather than a green silhouette. A part inside another keeps its own colour: a green lamp stays green on a red machine. Empty shows the drawing's own colours.
- **Visible** — off hides the part, for options a machine may not have or things that only exist in one state (an open hatch, a flame).
- **Active** — off greys the part out and ignores clicks on it, for a button that may not be pressed right now.
- **On click** — **Nothing**, **Select** (makes it the highlighted part) or **Action**, which runs the actions you give it, as on a Button — open a dialog, go to a page, toggle a variable. A click on a part set to Nothing goes to the part it sits in, so a lamp passes its click on to its machine.

Color, Visible and Active take any source — bind them to a variable, or use **If**, **Switch** or **Formula**. A **Switch** on a machine's state variable colours it per state: Running green, Waiting yellow, Fault red. The dialog's drawing shows a bound part in the drawing's own colours, visible and active; the live value shows at runtime.

### Highlight a part

**Highlighted part** brings one part forward: everything else fades by **Dim others (%)**. A click on a Select part sets it, a click on the background clears it. Bind it to a writable String variable and the click is written there, so a list or a button elsewhere can highlight a part too, and an alarm can, through an **If**; other widgets can read it as this widget's **Highlighted part** (Widget Property source). Colour and highlight are independent: colour parts to show their state, highlight one to point at it.

### Limits

- One part is highlighted at a time.
- Parts answer a mouse click or a touch, not the keyboard. Where an operator works without either, place buttons beside the drawing.
- Text in the drawing is not bound to variables and nothing is animated; show live values with a Label or Value Display beside the drawing.
- An id the drawing does not have is flagged in the parts dialog only, not in the editor's diagnostics.
