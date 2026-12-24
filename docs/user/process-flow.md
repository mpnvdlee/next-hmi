# Process Flow

Draw tanks, pumps and pipes, and let them show live values.

![The drawing editor: parts on the left, the live drawing in the middle, properties on the right.](images/process-flow-editor.png)

1. **Add a Process Flow widget** and click **Edit layout…**.
2. **Drag parts** from the left onto the canvas: tanks, valves, pumps, instruments and P&ID symbols. **Load sample layout** gives you an example.
3. **Draw pipes** by dragging from a port dot to a port on another part. Pipes find their own route.
4. **Select a part and bind its data**, such as a tank's **Level (%)** or a valve's **Open**. It works like any other property.
5. **Click Save.**

The canvas is live: it shows real values, moving flow and running motors while you draw.

| You want to | Do |
|---|---|
| Reroute a pipe | Drag its handles. **Reset to auto** undoes it |
| Move the canvas | Hold **Space** or the middle mouse button; the wheel zooms |
| Align, rotate, lock or copy parts | Use the icon bar above the properties, or right-click |
| Let a click do something | Fill in the part's **On click**. Without it, a click switches the part when its Open or Running field is a writable variable |
| Copy a drawing to another project | **⋯ → Layout JSON…** |
| See all shortcuts | Press **?** |

Parts also have **Color** and **Visible**; pipes have **Color**, **Label**, **Flow** and **Visible**. **Cancel** asks before it drops your edits.
