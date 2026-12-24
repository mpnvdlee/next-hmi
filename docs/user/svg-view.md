# SVG View

Show your own SVG, such as a machine, a line or a plant, and make its parts live.

![An assembly line in an SVG View. Pick & Place 2 is highlighted; the coloured machines show their state.](images/svg-view-highlight.png)

## Prepare the drawing

A *part* is a shape or group with an **id** you gave it.

1. **Group what belongs together**, for example a whole machine.
2. **Name the group**, such as `pump1` or `valve_in`. In Inkscape: **Object Properties → ID**. In Illustrator: the layer or group name, exported with **Object IDs: Layer Names**.
3. **Use light colours** for parts you want to tint. Colour works like tinted glass, so dark shapes barely change.
4. **Embed pictures** in the file, and turn text into paths if the exact font matters.
5. **Put the file in `assets/images/`** ([Files](files.md)).

Automatic ids such as `path123` are not offered. A part can sit inside another, like a lamp in a machine, and keeps its own settings. For safety the file is cleaned when it loads: scripts, links, animation, embedded HTML and anything loaded from another file are removed.

## Set up the parts

![The parts dialog: click a shape on the left, then set its colour, visibility and click on the right.](images/svg-view-parts-editor.png)

1. **Add an SVG View** and pick the **SVG file**.
2. **Click Parts → Edit parts…**, then **+ Add** for each part you want to control. You can also click a part in the drawing.
3. **Set the part's options** below the list.
4. **Click Save.**

| Option | What it does |
|---|---|
| **Color** | Tints the part and keeps its shading. Empty keeps the drawing's colours. A part inside another keeps its own colour |
| **Visible** | Hides the part, for example an option this machine does not have |
| **Active** | Off greys it out and ignores clicks |
| **On click** | **Nothing**, **Select** (highlight it) or **Action**. With Nothing, the click goes to the part around it |

Color, Visible and Active can follow a variable. Bind Color to a **Switch** on the machine state for *Running* green, *Waiting* yellow, *Fault* red. The dialog shows bound parts in the drawing's own colours; you see live values at runtime.

If you export the drawing again and an id is gone, its settings stay, with a warning.

## Highlight a part

**Highlighted part** keeps one part bright and fades the rest by **Dim others (%)**. Clicking a **Select** part highlights it; clicking the background clears it.

Bind **Highlighted part** to a writable String variable to let a list, a button or an alarm highlight a part too. Other widgets can read it with the **Widget Property** source.

## Limits

- One part is highlighted at a time.
- Parts react to mouse and touch, not to the keyboard. Add buttons beside the drawing if needed.
- Text in the drawing is not live. Place a Label or Value Display next to it.
- A missing id is only reported in the parts dialog, not in the warnings pill.
