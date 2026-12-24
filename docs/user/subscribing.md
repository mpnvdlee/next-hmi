# Binding & subscribing

Bind a property to a variable and it stays live. There is nothing else to set up.

## Bind a property to a tag

![Select the widget (1), click the source pill (2), then the pencil (3).](images/bind-a-value.png)

1. **Select the widget.**
2. **Click the source pill** left of the field and choose **Variable**.
3. **Click the pencil** to open the picker.
4. **Click a variable, then Confirm.** Use the search box if the list is long.

![The variable picker.](images/variable-picker.png)

The canvas shows the live value at once.

**The variable is not in the list?** It lists only what fits. Tick **Show all** to see the rest. A variable marked ✗ has the wrong type, or is [disabled in its datasource](datasources.md#browse-the-address-space-into-a-tree).

**Which widget for which type?**

| Variable | Use |
|---|---|
| Number | **Value Display**, a gauge, a Trend Chart |
| Text | **Label** → **Text** |
| Boolean | **LED Indicator**, **Switch**, or a Status Pill with an **If Condition** |

### One element of an array

- **Always the same one:** pick it in the tree, such as `Temps[2]`.
- **One that can change:** pick the array itself and fill in the **Index** row that appears. Give it a number, or bind it, for example to a dialog's input. One popup can then serve every device.

An empty index, or one past the end, reads nothing, and a write fails with `array_index_out_of_bounds`.

### One bit of a status word

1. **On a Boolean field**, open the picker and tick **Bits**.
2. **Open the variable** and pick a bit. Bit 0 is the lowest.

The field shows `Plant:Battery/Status.5` and reads and writes as a Boolean. It works on whole numbers of 8, 16 or 32 bits, but not on array elements, and not in alarms, recipes, the historian or trends.

> [!WARNING]
> A write reads the word, changes one bit and writes the word back. If the PLC changes another bit at that same moment, its change is lost. Only write words the PLC does not write itself.

### In the page file

```
// one value
"value": { "$var": { "path": "LinePLC:Motor1/Speed" } }

// one element of an array
"value": { "$var": { "path": "LinePLC:Readings", "index": 0 } }

// bit 5 of a status word
"value": { "$var": { "path": "Plant:Battery/Status", "bit": 5 } }
```

A path is always `datasource:location`, with slashes inside the location.

## Write back to the machine

1. **Check that the variable is writable** (**RW**) in the Datasources area.
2. **Use a widget that writes**, such as a Switch or Number Input, and bind its value to the variable. Or give a Button the action [Write Data Variable](action-list.md#machine).
3. **Try it in Test mode.** Writes are real.

Writing a read-only variable does nothing on the machine. The operator sees *Variable is read-only*.

A 32-bit `Float` (`REAL`) cannot hold every decimal, so 48.2 is stored as 48.20000076, as in the PLC itself. Limits are checked on the number the operator typed.

## How the live pipeline works

![Values flow from the PLC to every screen; writes go back the same way.](images/diagram-data-flow.svg)

The server connects to the PLC over OPC-UA. It sends each browser only the variables on its screen, and refreshes those first. [Alarm](alarms-recipes.md) and [historian](historian.md) variables are always read, also when no screen shows them. See the full list under [Fast subscriptions](diagnostics.md#fast-subscriptions).

## The marks on a widget

A widget without good data gets a mark. The mark tells you where to look:

| Mark | Means | Do |
|---|---|---|
| **Red** | The binding is wrong: the variable or member does not exist, the index is too high, or the type does not fit | Fix the binding |
| **Amber** | The binding is fine, but no value arrived | [Check the datasource](datasources.md#connect-disconnect-and-see-why-it-failed) |
| **Dashed** | The connection is down | Check the network, the server and the PLC |

A slow variable never holds up the page; only its own widget shows amber. In an **If** or **Switch**, only the branch on screen is checked.

## What happens when data goes bad

An old value is never shown as if it were live.

| Situation | The widget shows |
|---|---|
| **No value yet** | Its fallback or placeholder |
| **Bad quality** reported by the PLC | A blank or dimmed state |
| **Datasource disconnected** | The same, for all its variables |

On/off widgets never show *no value* as *off*:

| Widget | Without a value |
|---|---|
| **LED Indicator** | An empty ring |
| **Switch** | A hollow track with the thumb in the middle. It cannot be pressed |
| **Menu Toggle** | A dimmed icon in a dashed outline. Pressing it runs its actions, but writes nothing |
