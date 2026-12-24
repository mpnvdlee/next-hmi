# Conditions & formulas

Let a property choose, look up, join text or calculate. You pick each of these in the [source picker](properties.md#give-a-property-a-source).

## Choose between values: `$if`, `$compare` and `$switch`

![A text that is Running or Stopped, depending on a variable.](images/if-condition.png)

**Two outcomes: If Condition**

1. Set **Condition** to a Boolean variable, or to **Comparison** to compare two values.
2. Fill in **When True** and **When False**.

**Three or more: Switch / Case**

1. Set the **value** to look at, for example a machine state.
2. Add a case for each number, with what to show.
3. Set a **default** for everything else. The first matching case wins.

**Comparison** knows `>`, `<`, `>=`, `<=`, equal (`===`), not equal (`!==`) and *contains*. *Contains* ignores capitals and is true for an empty search text, so you can filter a list with it. `5` and `"5"` count as equal.

## They nest — a worked example

A Label that shows a speed and turns red above 120 °C. In the editor: **Color** → **If Condition** → **Condition** → **Comparison**. In the file:

```
"text": {
  "$stringExpr": {
    "template": "{Round(1)} rpm",
    "wildcards": { "1": { "$var": { "path": "LinePLC:Motor1/Speed" } } }
  }
},
"color": {
  "$if": {
    "condition": { "$compare": {
      "left":  { "$var": { "path": "LinePLC:Motor1/Temp" } },
      "operator": ">", "right": 120
    } },
    "true":  "#e5484d",
    "false": "#2563eb"
  }
}
```

A machine state as text:

```
"label": {
  "$switch": {
    "value": { "$var": { "path": "LinePLC:Line3/State" } },
    "cases": [
      { "when": 0, "then": { "$loc": "Stopped" } },
      { "when": 1, "then": { "$loc": "Running" } }
    ],
    "default": { "$loc": "Unknown" }
  }
}
```

## Reuse a lookup: value maps (`$map`)

The same Switch on many screens? Define it once.

1. **Click `+` on Value Maps** in the editor tree.
2. **Set its Id and Type**: Color, String, Boolean, Integer or Float.
3. **Fill in the cases** and a **Default**.
4. **On a property**, choose the source **Value Map**, pick the map and set the **Value** to look up.

```
"color": { "$map": { "id": "alarm-severity", "value": { "$var": { "path": "LinePLC:Alarms/Severity" } } } }
```

You can only pick maps of the field's type. Renaming a map updates every place that uses it. Without a match and without a default, the widget shows its own default.

## Build a string from parts: `$stringExpr`

1. **Choose String Expression** on a text field.
2. **Type a template** such as `Tank {1}: {Round1(2)} °C`.
3. **Bind each number** in the rows below it.

| Function | Does |
|---|---|
| `Round`, `Round1` to `Round4` | Rounds to a whole number, or to 1 to 4 decimals |
| `Thousands` | `41280` → `41.280` |
| `Signed` | `6` → `+6`. Put it outside: `{Signed(Round1(1))}` |
| `ToLower` · `ToUpper` · `Capitalize` · `Trim` | Changes the text |

Numbers show with a decimal comma. Text for machines, such as an API request, a written value or a web address, keeps the point. A number you forgot to bind stays visible as `{2}`.

The template is not translated. For more languages use [Localizable Text](translations.md#use-a-translation-on-a-screen), which has the same `{1}`.

## Calculate with a formula: `$formula`

![A formula that converts m/min to ft/min.](images/formula.png)

1. **Choose Formula** on a number field.
2. **Type the formula** with `{1}`, `{2}` for the values.
3. **Bind each value** in the rows below it: a number, a `Byte`, or a Boolean (1 or 0).
4. **Turn on Round to a whole number** if you need an Integer. It is already on for a field that takes whole numbers.

| What | Written as | Example |
|---|---|---|
| Arithmetic | `+ - * /`, parentheses | `({1} - 32) / 1.8` |
| One bit, bit 0 the lowest | `.3` right after the value | `{1}.3` |
| Bit mask | `AND OR XOR NOT` | `({1} AND 16#0C) / 4` |
| Shift | `SHL(x, n)`, `SHR(x, n)` | `SHR({1}, 4) AND 16#0F` |
| Hex and binary | `16#`, `2#` | `16#0F`, `2#1100_0000` |

- **Order**, as in Structured Text: parentheses, `NOT` and minus, `* /`, `+ -`, `AND`, `XOR`, `OR`.
- **Empty result:** a missing value, a division by zero, or a bit operation on a fraction.
- **`NOT` flips every bit** of a signed number, so `NOT 0` is `-1`. Mask it: `NOT {1} AND 16#FF`.
- **Writing a formula** to an Integer variable works only when the result is whole; otherwise it fails with `invalid_value`.

To show or switch one bit as a Boolean, use [Bits in the variable picker](subscribing.md#one-bit-of-a-status-word) instead.
