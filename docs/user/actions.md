# Actions & events

An action is what happens when someone presses a button: write a variable, open a dialog, load a recipe. You pick actions from a list; there is no scripting.

## Where actions live

![Add an action (1), pick the variable (2) and the value (3), and choose what runs after a successful write (4).](images/action-write.png)

1. **Select the widget** and find its event, such as **On Pressed**.
2. **Click + Add** and pick an action. Type to search.
3. **Fill in its fields.** Most can follow a variable, like any property.
4. **Add more actions** if you need them. They run from top to bottom. Drag the **⋮⋮** grip to reorder, or focus it and use **Space** and the arrow keys.
5. **Try it** in **Test mode**.

![The action picker.](images/action-picker.png)

| Actions on | Events |
|---|---|
| **Button** · **Button Container** | **On Pressed**, **On Released** (also when a touch is cancelled) |
| **Menu Toggle**, action items in a **Navigation Menu** | The press |
| **Dropdown** · **Button Row** · **Number Input** | **On Change** |
| **String Input** | **On Submit** (Enter) |
| **Video** | **On Play**, **On Pause**, **On Ended**, **On Error** |
| **Web Frame** | **On Load**, **On Error**, **On Message** |
| The whole project | [Global events](events.md#global-events) |
| A page or page group | [Page events](events.md#page-events) |

A **Button Container** is a container that works as one big button. It also responds to **Enter** and **Space**. A Button or input inside it keeps its own press.

### Example: confirm before writing

![Ask first, then write, then tell the operator.](images/diagram-action-chain.svg)

1. On the Button's **On Pressed**, add **Show Alert** with the title `Start line 3?`.
2. In its **OK** list, add **Write Data Variable** and set `LinePLC:Line3/Start` to **True**.
3. In that action's **On Success**, add **Show Toast**: `Line started`.
4. In **On Failed**, add **Show Toast** and bind its message to the source **Action Result** → `reason`. See [When an action fails](action-results.md).

## The action catalog

| Group | For example |
|---|---|
| [Screens](action-list.md#screens) | Open a dialog, go to a page |
| [Machine](action-list.md#machine) | Write a variable, load a recipe, acknowledge alarms |
| [Session](action-list.md#session) | Sign in, sign out, manage users |
| [Interface](action-list.md#interface) | Change language or theme, show a message |
| [Logic](action-list.md#logic) | If / Else, Delay |
