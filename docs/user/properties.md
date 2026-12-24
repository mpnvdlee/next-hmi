# Dynamic properties

Any property can follow something else: a variable, a condition, a calculation, the signed-in user. You choose where its value comes from; there is no scripting.

![A property holds a value you type, or a binding that follows a source.](images/diagram-value-or-binding.svg)

## Give a property a source

![The source picker. It lists only sources that fit the field.](images/source-picker.png)

1. **Select the widget.**
2. **Click the small square** left of the field, the *source pill*.
3. **Pick a source.** Type to search.
4. **Fill in the rows that appear.** Each row has its own source pill, so you can put a source inside a source.

**What do you want?**

| You want to | Use |
|---|---|
| Show a live value | [Variable](subscribing.md#bind-a-property-to-a-tag) |
| Choose between two values | [If Condition](conditions-formulas.md#choose-between-values-if-compare-and-switch) |
| Turn a state number into a text or colour | [Switch / Case](conditions-formulas.md#choose-between-values-if-compare-and-switch), or a [Value Map](conditions-formulas.md#reuse-a-lookup-value-maps-map) to reuse it |
| Put a value in a sentence | [String Expression](conditions-formulas.md#build-a-string-from-parts-stringexpr) |
| Calculate | [Formula](conditions-formulas.md#calculate-with-a-formula-formula) |
| Show text in the operator's language | [Localizable Text](translations.md#use-a-translation-on-a-screen) |
| Show something from a web service | [HTTP Request](#reading-a-value-from-an-api-http) |
| Build one block and use it many times | [Components](components.md#passing-values-into-components) |
| Draw one item per element of a list | [Repeater](lists-tables.md#repeating-widgets-over-an-array-repeater) or [Data Grid](lists-tables.md#showing-an-array-as-a-table-data-grid) |

## Type vs. source

The **field** decides the *type*: a Label's **Text** needs a `String`, an Icon's **Size** an `Integer`. **You** decide the *source*. The editor lists only sources that give that type.

## The value types

`String`, `Integer`, `Byte`, `Float`, `Boolean`, `DateTime`, `Date`, `Time`, `Duration`, `color`, `icon`, `image`, `video`

Each can also be a list (an *array*). A `Byte` is a whole number from 0 to 255; only a **Value Display** and a formula take one. **⚡ Live** shows it in hex, such as `16#0C`.

## The sources

| Source | In files | Gives |
|---|---|---|
| **Static Value** | `$static` | What you type or pick |
| **Variable** | `$var` | A live value from a datasource |
| **If Condition** | `$if` | One of two values |
| **Switch / Case** | `$switch` | One of many values |
| **Value Map** | `$map` | A value from a [shared lookup](conditions-formulas.md#reuse-a-lookup-value-maps-map) |
| **Widget Property** | `$widgetProp` | What another widget on the screen offers, such as a Dropdown's selection |
| **Input** | `$componentProp` | What a component, dialog or page [was given](components.md#passing-values-into-components) |
| **Open Dialog Input** | `$overlay` | An input of a dialog while it is open. Lets a symbol light up while its popup shows |
| **Repeat Item** | `$repeatItem` | The current element, in a Repeater or a Data Grid's **On Select** |
| **Action Result** | `$result` | [The outcome of an action](action-results.md#async-actions-and-result), in its handlers |
| **HTTP Request** | `$http` | A value from [a web service](#reading-a-value-from-an-api-http) |

These give one fixed type:

| Source | In files | Type |
|---|---|---|
| **Localizable Text** · **String Expression** | `$loc` · `$stringExpr` | String |
| **Comparison** · **Invert** · **AND** · **OR** | `$compare` · `$not` · `$and` · `$or` | Boolean |
| **Page Active** · **User Groups** | `$pageIsActive` · `$userGroups` | Boolean: this page is open, the user is in one of these groups |
| **Formula** · **Random Value** | `$formula` · `$random` | Float or Integer |
| **Alarm Count** | `$alarmCount` | Integer |
| **User Data** | `$user` | String, or a list: name, groups, all users |
| **Device Info** · **URL Parameter** | `$device` · `$urlParam` | String: hostname, IP or MAC; a parameter of the page address |
| **Current Time** | `$time` | DateTime, Date, Time, or text in your format |
| **Viewport** | `$viewport` | String or Integer: size class, orientation, width, height |
| **Page Metadata** | `$page` | String or Integer |
| **Recipe** · **Recipe List** | `$recipe` · `$recipeList` | [Recipe state](alarms-recipes.md#put-a-recipe-screen-in-front-of-the-operator), all saved recipes |
| **Language List** | `$languages` | List of codes |

Some sources ask for a **Field**, and list only the ones that fit.

## Reading a value from an API (`$http`)

1. **Choose HTTP Request** on the field.
2. **Type the URL.** `https://mes.local/api/orders/{1}` gets a row to bind `{1}`.
3. **Set the Response path** to the value you want, such as `data/0/value`. Empty takes the whole answer.
4. **Set Refresh** in seconds. `0` reads once.

Choose **POST** at **Method** to send a **Body**, with the same `{1}`. The field shows its fallback until the first answer, or if the path finds nothing.

### Which servers a URL can reach

Everyone on the network can open a live view, so the server calls only addresses the project names:

| URL | Allowed |
|---|---|
| Fixed server: `https://mes.local/api/{1}` | Yes |
| Server from a variable: `http://{1}/api` | Only servers you list under **Admin › HTTP sources**, such as `http://10.0.0.5:8080` |
| This machine itself | Only with its address typed in the URL |

## Coercion, in short

- **Types must match exactly.** A `Float` field takes no `Integer` variable, and a `String` field no number. A field that takes more types lists them. One exception: a number *source* also fills a `Duration`.
- **A field that writes takes only a variable**, or a Repeat Item or Input that stands for one.
- **A number field** reads text only if it is a clean number, such as `"42"` or `"-1.5"`. Nothing is rounded.
- **A text field** shows a number from another source with a decimal comma and a Boolean as `true` or `false`.
