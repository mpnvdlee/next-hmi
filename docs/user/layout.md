# Layout & responsive design

You don't place widgets pixel by pixel. You put them in containers and say how they share the space, so one screen fits a phone, a tablet and a panel.

## Build layout with containers

![The three directions of a container.](images/diagram-directions.svg)

1. **Add a Container** (right-click → **Add Container**).
2. **Choose its Direction:** row, column or stack.
3. **Drag widgets into it** in the tree. They follow the order of the tree.
4. **Set the Gap** between them.
5. **Set each child's Width and Height** to **Hug**, **Fill** or **Fixed**.

![The three size modes.](images/diagram-size-modes.svg)

> [!TIP]
> Push widgets apart with a **Stretch Spacer**. Use a **Fixed Spacer** for an exact gap.

## The layout fields

![The Layout section of a Container.](images/layout-panel.png)

| Fields | On |
|---|---|
| Direction · Gap · Wrap · Align · Distribute · Padding · Radius | Containers and Repeaters: how they arrange their children |
| Width · Height, each with a minimum and a maximum | Every widget: its own size |

An **Image Container** pins its children to points on a picture, so it has none of the first group.

Lengths take any CSS length: `200px`, `50%`, `12rem`. Every layout field can also follow a variable or a condition.

### Width and Height

| Mode | The widget is |
|---|---|
| **Hug** | As big as its content |
| **Fill** | As big as the space left over. Two Fill widgets share it equally |
| **Fixed** | The length you type |

**Make something fill the screen:** set **Height** to **Fill** on the widget *and on every container around it*. One container on Hug breaks the chain.

**Divide space unequally:** set **Fill weight**. A widget with `2` gets twice the space of one with `1` (or empty). The weight counts only in the container's own direction, and it is kept when you change that direction.

**Too little room?** Fill widgets shrink; Hug and Fixed keep their size, and the content overflows. The container's **Overflow** decides what you see:

| Overflow | Result |
|---|---|
| **Visible** (default) | Children stick out |
| **Clip** | They are cut off |
| **Scroll** | You can scroll to them |

Clip and Scroll need a container on Fixed or Fill.

### Align and Distribute

- **Align** places children *across* the direction: in a row, up or down. **Stretch** is the default.
- **Distribute** places them *along* the direction: at the start, in the middle, at the end, or spread out with **Space between** and **Space around**.

The icons follow the direction. Hover one to see its name, such as Top or Left.

### Stack

Children lie on top of each other, the last one in the tree on top. Use it for a badge over a picture.

- The container is as big as its largest child. A child on **Fill** covers all of it.
- **Align** moves children up and down, **Distribute** left and right.
- Hide a child with **Visible** and the one below shows.
- A Repeater has no Stack.

### Padding

Padding is the space inside a container, one field per side. An empty side uses the theme's default. There is no Margin: use the parent's **Gap** and **Padding** instead. An empty **Radius** follows the theme too.

## Persistent chrome: shell regions

![Shell regions stay on screen; the page changes.](images/diagram-shell-regions.svg)

Fill the header, sidebars and footer once and they show on every page. Good candidates are the menu, an alarm summary, the clock and the connection state.

1. **Select the region** in the tree, above Pages.
2. **Turn on Enabled** and set its **Expanded size**.
3. **Add widgets** to it with its `+`.

| Setting | What it does |
|---|---|
| **Enabled** | Shows the region |
| **Expanded size** · **Collapsed size** | Width of a sidebar, height of a header or footer |
| **Expanded** | Whether it is open now. Bind it to a **Menu Toggle** or a variable |
| **Default state** | `expanded`, `collapsed` or `hidden` at start |
| **Overlay** | Opens over the page instead of pushing it aside. Handy on a phone |
| **Full height** | A sidebar runs along the header and footer |
| **Floating** | Lies transparent over the page. Clicks beside its widgets reach the page. Keep page content clear of it with padding |
| **Background** | Its colour |

These settings are the same for all pages, but you can bind all of them except **Default state**. For a login page without a menu, bind **Enabled** to the source **Page Active**, inverted.

The project's shell settings also hold the browser **tab title**, the **favicon**, the **HMI scale** (zooms everything) and **Locked feedback**: what happens when someone presses a [locked widget](users.md#what-a-locked-widget-does). The boot screen's branding is fixed in the open-source build ([why](licence.md#the-attribution-notice)).

## Place freely over an image

Use this for a floor plan or a machine photo.

1. **Add an Image Container** and pick the picture.
2. **Add widgets to it** and place them with **Place children…**.
3. **Set Fit** to choose how the picture scales.
4. **Set Collapse below** to a width in pixels. On smaller screens the widgets stack in a normal list.

For a process drawing, see [Process Flow](process-flow.md) and [SVG View](svg-view.md).

### Place one design many times from a list

Twenty-seven door switches on one photo? Draw one and place it from a list.

1. **Put a Repeater in the Image Container** and set **Place copies** to **At item x / y**.
2. **Click Edit as JSON** at **Items** and list the positions:

```json
[
  { "x": 0.104, "y": 0.278, "side": "top",   "label": "6.1", "device": 0 },
  { "x": 0.906, "y": 0.352, "side": "right", "label": "6.7", "device": 6 }
]
```

3. **Design one copy** inside the Repeater. Read the rest of the list, such as `label`, with the source **Repeat Item**.

| Field | Meaning |
|---|---|
| `x`, `y` | The point on the picture, from 0 to 1. Without them the copy sits in the middle |
| `side` | Optional: `top`, `bottom`, `left` or `right` of the point. The copy's *last* widget touches the point, so design it from the outside in: tag, button, line, edge mark. Without `side` the copy is centred |
| anything else | Yours, such as `label` and `device` above |

Use a field of your own as the index of an array variable, so every copy shows its own element:

```json
{ "$var": {
    "path": "CF:Safety/Open",
    "index": { "$repeatItem": { "member": "device" } }
} }
```

Items can also be an array variable with `x` and `y` in each element. Move a copy by changing its numbers, not by dragging. The warnings pill reports positions that cannot work.

## One project, every screen size

![Use Viewport in the preview toolbar to test each size.](images/editor-viewport-selector.png)

Let a property depend on the screen size:

1. **Click the source pill** of the property, for example a container's **Direction**.
2. **Choose Switch / Case** and set its value to **Viewport** → *size*.
3. **Add a case** for `phone` and `tablet` with **column**, and set the default to **row**.
4. **Check it** with the **Phone**, **Tablet** and **Laptop** buttons above the canvas.

The same in the page file:

```
"direction": {
  "$switch": {
    "value": { "$viewport": { "field": "size" } },
    "cases": [
      { "when": "phone",  "then": "column" },
      { "when": "tablet", "then": "column" }
    ],
    "default": "row"
  }
}
```

Viewport also gives you `orientation`, `width` and `height`.

| Problem | Try |
|---|---|
| The sidebar takes too much room on a phone | Bind its **Overlay** to Viewport and put a **Menu Toggle** in the header |
| Too much detail on a small screen | Hide it: bind **Visible** to a comparison on the viewport's width |
| Everything is too small on a 7" panel or a 4K wall | Change the **HMI scale** |
