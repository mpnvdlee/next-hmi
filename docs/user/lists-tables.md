# Lists & tables

Show a list of any length. A **Repeater** draws your own design once per item; a **Data Grid** makes a table.

## Repeating widgets over an array (Repeater)

![A Repeater draws its Value Display once per element. The first copy is the one you edit.](images/repeater.png)

1. **Add a Repeater** and set **Items**: an array variable, a list you type, an API answer, the saved recipes, or the users.
2. **Put the widgets for one copy** inside it.
3. **Bind them** to the source **Repeat Item** and pick the member, such as `name` or `speed`. **Index** gives the position, from 0.
4. **Set its Layout:** row or column, wrap and gap.

| You want | Do |
|---|---|
| Only some elements | Set **Start at** and **Max items** |
| A text when there is nothing | Fill in **Empty text** |
| Read a second array at the same position | Choose **Variable** and pick the **[#] this copy** row, or type `PLC:Names[#]` |
| Write back from a copy | Items must be a variable. A Switch bound to **Repeat Item** writes its own element; actions can use **Repeat Item** as **Variable** too |
| An icon per copy | Set the Icon's own source to **Repeat Item** and pick the member with its name (`warning`) or path (`icons/door.svg`) |
| Copies on a photo | [Place one design many times](layout.md#place-one-design-many-times-from-a-list) |

- For an API answer or the recipes, type the member's name; the editor cannot know it.
- In a typed list, a column of whole numbers is an `Integer`. It becomes a `Float` once one number has decimals.
- A Repeater in a Repeater reads only its own elements.
- Outside a Repeater, **Repeat Item** is empty.

## Showing an array as a table (Data Grid)

1. **Add a Data Grid** and set **Items**, as for a Repeater. Without columns it shows every member.
2. **Click + Add at Columns** for each column and pick its **member**. Set a title, width, alignment, or a **Value map** to show `8` as `OP`.
3. **Set Sort by** for the first order. Operators click a header to sort.
4. **Set Value member** to what identifies a row, such as the id.

| You want | Do |
|---|---|
| Do something on a click | Fill in **On Select**. **Repeat Item** is the clicked row, so you can write its id to the PLC or pass it to a dialog |
| Let the PLC select a row | Bind **Selected value** to a variable |
| Use the selection in another widget | Read **Selected Item**, **Selected Index** or **Selected Value** with **Widget Property** |
| Hide empty rows | Use **Hide empty** |
| Reorder columns | Drag the **⋮⋮** grip |

**Add a search field:**

1. Add an input to the page, for example `RecipeFilter`.
2. Bind the grid's **Filter value** and a String Input's **Variable** to it. Set **Filter member**.
3. Set the String Input's **Write on** to **Every key**.

Long text is cut off. The grid draws only visible rows, so 500 elements stay fast.
