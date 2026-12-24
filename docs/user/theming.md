# Theming

Change colours, fonts and spacing in one place, and every page follows.

![The theme editor's colours. The badges check whether text is readable.](images/themes-tokens.png)

## Set up a theme

1. **Open the Themes area** in the left rail.
2. **Set the main colours:** **bg**, **surface**, **text** and **accent**. Watch the contrast badges.
3. **Choose the fonts:** a UI font and a mono font. Inter, Manrope, Lexend, Exo 2, Roboto Mono and JetBrains Mono are included.
4. **Set radius and spacing** for cards, buttons and inputs.
5. **Save.**

| Section | You can set |
|---|---|
| **Numpad & keyboard** | 3 or 4 columns, key size, gap, font and the colour of Enter. With 3 columns, Back, Clear and Enter are below the digits; with 4, to the right |
| **Toasts** | Position (top center by default), shape (**Rounded** or **Pill**) and colours per severity. Alarm popups are not affected |

An empty field follows the rest of the theme.

## How theming works

Widgets don't store colours; they read them from the theme, as `--hmi-*` tokens. A colour you set on a widget itself overrides the theme for that widget only. Clear it and the widget follows the theme again.

**Day and night:** make two themes and give two Buttons the action [Set Theme](action-list.md#interface).

**One theme per customer:** a theme is a file in the project, so you can keep several and switch per machine.
