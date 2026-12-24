# Adding & arranging widgets

Widgets are the building blocks of a page: a value, a button, a gauge, a drawing. Look up every widget in the [catalog](catalog.md).

## Place a widget

![The widget picker: search (1), then click a card (2).](images/widget-picker.png)

Right-click a page or container in the tree and pick **Add Widget/Component…**. Then:

1. **Search** by name or by what it does.
2. **Click the card.** The widget lands where you clicked and is selected.
3. **Arrange it** by dragging its row, or with **Move up** and **Move down**. Drop it on a container to put it inside.
4. **Fill in its properties** on the right.

To group widgets, use **Add Container** in the same menu. See [Layout](layout.md). A placed Component can also hold widgets, in its [slots](components.md#passing-widgets-into-a-component-slots). Its panel links to its design in the **Components** area.

## Schema-driven properties

![The properties of a Ring Gauge. The square on the left of a row opens the source picker; a purple link means the row follows a variable.](images/editor-property-panel.png)

The panel shows only what this widget can use, with the right editor for each: a colour picker, an icon picker, an image picker, a dropdown.

Click the small square, the **source pill**, to let a field follow a variable or a condition instead of a fixed value. See [Dynamic properties](properties.md).

Every widget also has:

| Property | Use |
|---|---|
| **Visible** | Hide it from some users, or on a condition |
| **Interactable** | Grey it out for some users, or on a condition |
| **Width** and **Height** | See [Layout](layout.md#the-layout-fields) |

Tick groups under Visible or Interactable to limit them to those users: [how to](users.md#gate-what-a-group-can-see-and-do).

## Make controls do something: actions

![Add an action (1), pick the variable (2) and the value (3), and choose what runs after a successful write (4).](images/action-write.png)

1. **Select the widget** and find its event, such as **On Pressed** on a Button or **On Change** on a Dropdown.
2. **Click + Add** and pick an action.
3. **Fill in its fields.** Add more actions if you need them; they run from top to bottom.

| Group | For example |
|---|---|
| **Screens** | Open a dialog, go to a page |
| **Machine** | Write a variable, load a recipe, acknowledge alarms |
| **Session** | Sign in, sign out, manage users |
| **Interface** | Change language or theme, show a message |
| **Logic** | If / Else, Delay |

Step by step, with an example: [Actions & events](actions.md). Every action: [All actions](action-list.md). For a menu, use a [navigation widget](pages.md#give-operators-a-way-around) instead. To show who is signed in, see [Sign in and out on a screen](users.md#sign-in-and-out-on-a-screen).

## Draw a process: the Process Flow widget

Build a diagram from ready-made tanks, valves, pumps and pipes: [Process Flow](process-flow.md).

## Bring your own drawing: the SVG View widget

Make the parts of your own SVG change colour, hide or react to a click: [SVG View](svg-view.md).

## Show another site: the Web Frame

Show a camera, a supplier portal or another web page: [Web Frame](web-frame.md).
