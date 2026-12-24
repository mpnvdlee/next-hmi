# Translations & languages

Show the same pages in more than one language. The operator picks a language and every translated text changes.

![The Translations area: dictionaries on the left, one column per language in the table.](images/translations-area.png)

## Set the languages up

1. **Open the Translations area** in the left rail.
2. **Add a language** by its code, such as `nl-NL` or `de-DE`.
3. **Add a phrase** in the first column, for example `Motor speed`.
4. **Type the translation** in the other columns.
5. **Save.**

## Use a translation on a screen

1. **Select the widget** and click the source pill of a text field.
2. **Choose Localizable Text.**
3. **Pick the phrase.**

This works for every text: labels, buttons, page titles, alarms and messages.

**With live values in the text:** write the phrase as `Tank {1} of {2}` and the Dutch one as `Tank {1} van {2}`. When you pick it, the field shows a row for **{1}** and **{2}** to fill or bind. In alarm texts the numbers come from the [alarm's own values](alarms-recipes.md#define-an-alarm).

## Let operators switch language

| Way | How |
|---|---|
| **Language Switcher** | Add the [widget](catalog.md#language-switcher) to the header |
| **Your own buttons** | Give each Button the action [Set Language](action-list.md#interface) |
| **A custom widget** | Read the list from the source **Language List** (`$languages`) |

The change is instant, and the browser remembers it. To do something when the language changes, use the [onLocaleChanged event](events.md#global-events).

## How it works

- The **first column is the key**. A page stores the text `Motor speed` and looks up its translation.
- **A missing translation shows the first language**, so a text is never empty.
- **You cannot change a key.** To reword it: add a new phrase, pick it on your screens, and delete the old row. The first column cannot be renamed, moved or removed.

## Split the catalog into dictionaries

In a large project, add dictionaries such as `Motor` or `Alarms` on the left. Each has its own languages. **Default** always exists.

## Working with translators

1. **Send** `translations/Default.csv` from the project folder.
2. **Ask them to fill in their column only.** The header row and the first column must stay as they are.
3. **Put the file back.**

If two people save the same dictionary at once, the second save is refused. Reload and do your change again.
