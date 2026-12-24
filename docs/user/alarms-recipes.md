# Alarms & recipes

An **alarm** tells the operator that something needs attention. A **recipe** is a saved set of settings you load into the machine.

## Define an alarm

![The Alarms area: alarms on the left, a preview of the popup and the detail dialog in the middle, properties on the right.](images/alarms-editor.png)

1. **Open the Alarms area** and add an alarm.
2. **Bind Source** to the variable to watch.
3. **Choose when it fires:**
   - **Boolean**: on `true` or on `false`.
   - **Value Range**: *inside* **Min** and **Max**. Fill in only **Min** `80` for "80 and above", or only **Max** `10` for "10 and below".
4. **Set the severity:** **Error**, **Warning** or **Info**.
5. **Write a Code, Title and Description.** The preview shows what the operator sees.
6. **Save.**

![A red alarm pops up in NEXT BREW when the boiler gets too hot.](images/alarm-popup.png)

| Option | Use it to |
|---|---|
| **Auto popup** | Show a popup on every screen when it fires |
| **Resolutions** | List what the operator should check, in order |
| **Image** | Show a picture from `assets/images/` |
| **Values** | Put live values in the text |
| **Needs acknowledgement** | Turn off for messages nobody has to confirm, such as *Zeroing required* |

**Live values in the text:** add a row at **Values** and use `{1}` for the first one: `Tank temperature {Round1(1)} °C`. The [same functions](conditions-formulas.md#build-a-string-from-parts-stringexpr) work as in other texts. The history keeps the value from the moment the alarm fired. A value can also be one element of an array.

### Show alarms on a screen

1. **Add an Alarm List** for active alarms, and an **Alarm History** for older ones.
2. **Add a count to the header:** bind a text to the source **Alarm Count**, for all, unacknowledged, errors, warnings or info.

![An active alarm list and a history next to a trend.](images/alarm-and-history.png)

**On a touch panel**, set these on the Alarm List:

| Option | Does |
|---|---|
| **Row size: Touch** | Large cards with value, time and state |
| **Severity mark** | Shows the level as a stripe, a coloured row or only an icon |
| **Show** | Active alarms, history, or both |
| **Filter chips** | Lets the operator switch between All, Active and History |
| **Acknowledge: Off** | Removes the ACK buttons. Use one large Button with **Acknowledge All Alarms** instead |
| **Second line** | Adds the description |

Clear **Title** to remove the header. The Alarm History has an **Own frame** switch.

**Good to know**

- Alarms always work, also when no page shows the variable.
- Anyone at the screen can acknowledge, signed in or not. The name is recorded: the user, `guest`, or `engineer` from the editor's Test mode.

## Build a recipe

![The Recipes area: one type, Drink, with three saved recipes and their settings.](images/recipes-area.png)

1. **Open the Recipes area** and click **+ Add Type**, for example `Drink`.
2. **Add a parameter** for each setting with **+ Add**: a label and the variable it belongs to.
3. **Click + Add Dataset** for each product and fill in its values.
4. **Save.**

**Load** (download) writes a dataset to the machine. **Save** (upload) puts the live values into a dataset.

## Put a recipe screen in front of the operator

**One button per recipe:**

1. **Add a Button** with the action **Recipe: Load** and pick the **Dataset**.
2. **Turn on Verify** to read the values back and fail if one did not take.
3. **Add a Show Toast** at **On Success** and **On Failed**.

**A list of all recipes:**

1. **Add a [Repeater](lists-tables.md#repeating-widgets-over-an-array-repeater)** and set **Items** to the source **Recipe List**.
2. **Put a Label in it** and bind it to **Repeat Item** → `name`. You can also use `id`, `description`, `lastLoaded` and `values/<parameter>`.
3. **Add a Button** with **Recipe: Load** and bind **Dataset** to **Repeat Item** → `id`.

**Show what changed**, with the source **Recipe** (`$recipe`):

| Field | Gives you |
|---|---|
| *Loaded recipe name* (`activeName`) · *Is loaded* (`loaded`) | Which recipe is active |
| *Parameters changed* (`parametersChanged`) | True when a live value differs from the recipe |
| *Number of changed parameters* (`changedCount`) | For "3 unsaved changes" |
| *Parameter changed* (`parameterChanged`) | The same for one setting. Use it to colour that field |
| *Saved value of a parameter* (`parameterValue`) | For "saved → live" |
| *Saved at* (`savedAt`) | When the recipe was last saved, in a format such as `HH:mm` |

**In a custom widget:** use a `record-list` field with `$recipeList`, and the functions `recipeDownload(datasetId)`, `recipeUpload(datasetId)`, `useRecipeConfig` and `useRecipeState`. See [custom widgets](custom-widgets.md).

**From another system:** `POST /api/recipes/datasets/{id}/download` or `/upload`.

A load skips variables it cannot write and reports them as `read_only` or `disabled`.
