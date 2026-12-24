# Components

A **Component** is a block you design once and place many times, such as one *Motor* for twenty motors.

## Passing values into components

1. **Open the Components area** and add a component.
2. **Add its Inputs**, such as `title` and `speed`. Give each a type, and a default or description if useful.
3. **Build the design.** Bind its widgets to the source **Input**.
4. **Place it on a page** with **Add Widget/Component…**.
5. **Fill in its inputs** on the right, for each instance.

## Value or Binding

Each input of a component or dialog has a **Kind**:

| What | **Value** | **Binding** |
|---|---|---|
| You can pass | Anything: text, a formula, a variable | A variable |
| Changing it inside | Changes only this copy, on this screen | Writes the variable on the controller |
| Reads | A component follows it until something inside changes it. A dialog reads it once, when it opens | Always live |
| Use it for | A search text, a jog speed | A setpoint, a motor's status |

Some rules:

- A **Struct** input is always a Binding. Pass a whole device, and read parts of it inside with a path such as `sensor/fValue`. The variable you pass must have every member the input asks for.
- Only a Value has a **default**. Only a Binding has **Write access**; turn it on if an action inside writes it.
- Pages have only Values. See [Inputs](pages.md#inputs-one-dialog-for-every-motor).
- Need a live calculation in a dialog? Pass the variable as a Binding and calculate inside. A formula passed to a Value is read once.

The warnings pill reports an input that does not fit.

## Write through an input

In the component, set an action's **Variable** to the source **Input**. One row with an **Edit Value** button then edits a different setpoint per instance:

```json
{ "type": "editValue", "target": { "$componentProp": "value" } }
```

## Special input types

| Type | Gives whoever places it |
|---|---|
| **Page** | A page picker. A **Navigate To Page** inside goes there |
| **Select (enum)** | A list of choices. **Option values** sets whether a choice is text, a number, a Boolean or a translation |
| **Options** | A whole list for a Dropdown or Button Row, with a label and value per line |
| **Actions** | Its own action list. Run it inside with [Run Component Actions](action-list.md#logic) |
| **Widget slot** | A place for widgets, see below |

## Passing widgets into a component (slots)

A slot is an open place in a component that the page fills with widgets, like the body of a card.

1. **Add an input** of type **Widget slot**, for example `body`.
2. **Place a Component Slot widget** in the design and pick `body` as its **Slot name**.
3. **Place the component on a page.** In the tree it now has a **Body** row.
4. **Drop widgets on that row.**

Widgets in a slot belong to the page and are edited there. The rest is edited in the **Components** area. An empty slot shows an outline in the editor and nothing at runtime. If you remove a slot, its widgets move to the first slot that is left, and the warnings pill tells you.

> [!TIP]
> Set **Width** and **Height** on the placed component to size it as a whole.
