# Building your own widgets

Is a widget missing from the [catalog](catalog.md)? Write it in TypeScript. NEXT HMI compiles it when you save the file; you need no Node and no build.

![A custom SpeedTile in the editor. Its fields come from the schema in its code.](images/custom-widget.png)

## Write one

1. **Create the file** `custom-widgets/SpeedTile/index.tsx` in your project folder.
2. **Paste this:**

```
// no imports — SDK names come from window.__nextHMI__
export default function SpeedTile({ properties, layout }: HmiWidgetProps) {
  const label = usePropString(properties, 'label', 'Speed')
  const speed = usePropNumber(properties, 'speed', null)

  return (
    <div className="speed-tile" style={selfLayoutStyle(layout)}>
      <span className="speed-tile__label">{label}</span>
      <strong className="speed-tile__value">{speed ?? '—'}</strong>
    </div>
  )
}

// the fields shown in the editor's properties panel
export const schema = {
  speed: { type: 'float', label: 'Speed' },
  label: { type: 'string', label: 'Label' },
}
```

3. **Add a stylesheet** if you like, as `style.css` in the same folder. Use theme tokens, so it follows the theme:

```
.speed-tile {
  display: grid;
  gap: var(--hmi-space-sm);
  padding: var(--hmi-space-lg);
  border: 1px solid var(--hmi-border);
  border-radius: var(--hmi-radius);
  background: var(--hmi-surface);
}
.speed-tile__label { color: var(--hmi-text-muted); }
.speed-tile__value { font-size: var(--hmi-type-value-size); }
```

4. **Save.** The editor picks it up, or shows a banner first if you have unsaved work.
5. **Add it to a page** with **Add Widget/Component…**; it has the badge **Custom**.
6. **Bind Speed** to a variable, as for any widget.

**It does not show up?** Open the **Admin** area: **Custom Widgets** shows the status and any error.

> [!IMPORTANT]
> **Let the page bind the variable; do not write its name in your code.** The server sends a screen only the variables bound on it. A name that exists only in your code may never get a value.

**Four rules**

- **No imports.** React and all helpers are already there.
- **Spread `selfLayoutStyle(layout)`** on the outer element, so Width and Height work.
- **Write the `schema` as plain values.** It is read from your source. If that fails, Admin shows **No schema** and the editor has no fields.
- **Prefix your CSS classes** with the widget's name. They are global.

### Write a value

```
const write = useWriteVariable(properties, 'speed')
// …
<button disabled={!write.canWrite} onClick={() => write(12.5)}>Set</button>
```

`write.canWrite` is false when the field is not bound to a variable. If a write is refused, the operator sees a message.

## The folder contract

| File | Role |
|---|---|
| `<Name>/index.tsx` | The widget, its `schema` and, if you like, `exportedProperties` |
| `<Name>/style.css` | Optional styles |
| `<Group>/<Name>/…` | A folder around it makes a group in the picker |

Folders that start with `.` or `_` are ignored. The compiled files are in the runtime home; don't edit them.

## Start from a built-in widget

The built-in widgets use the same SDK, so you can copy one.

1. **Find it** on GitHub in [`frontend/widgets`](https://github.com/mpnvdlee/next-hmi/tree/main/frontend/widgets).
2. **Copy its folder** to `custom-widgets/<NewName>/`.
3. **Rename the CSS class** in both files, such as `hmi-progress-bar` to `hmi-speed-tile`. Keep `.hmi-component.hmi-<your-name>` on the outer element.
4. **Remove schema fields** you don't need, rename the function and save.

| Copy | For |
|---|---|
| `Indicators/ValueDisplay` | A value |
| `Inputs/Switch` | A control that writes |
| `Indicators/RingGauge` | Drawing with SVG |
| `Content/TrendChart` | A chart |

## What the SDK gives you

| For | Names |
|---|---|
| React | `React`, `useState`, `useEffect`, `useMemo`, `useCallback`, `useRef`, `createPortal` |
| Reading properties | `usePropString`, `usePropNumber`, `usePropBoolean`, `usePropVar`, `usePropStruct`, `useRecordListProp`, `useOptionListProp`; `getProp*` in event handlers |
| Variables | `useWriteVariable`, `useVariable`, `useStructVariable`, `useVariableMeta`, `useBindingValue`, `useEvalContext`, `sendWsMessage` |
| Style | `selfLayoutStyle`, `widgetColorStyle`, `useCssVar`, `useHmiScope` |
| Sharing a value with other widgets | `usePublishWidgetProp`, with an `exportedProperties` export |
| Actions | `executeWidgetActions` |
| Navigation | `useNavigateToPage`, `usePageGroup`, `usePageTitle`, `useVisiblePages` |
| Users and languages | `useUsersData`, `useUserGroupsData`, `useLanguagesData` |
| Lists | `useItemListProp`, `RepeatScope`, `useRepeatScope`, with a `repeatsChildren` export |
| Recipes | `useRecipeConfig`, `useRecipeState`, `recipeDownload`, `recipeUpload` |
| Icons, charts, input | `getBuiltinIconComponent`, `isBuiltinIconId`, `Recharts`, `VirtualKeyboard`, `VirtualNumpad`, `CloseButton` |

> [!TIP]
> For completion in your code editor, point your project's `tsconfig` to `frontend/custom-widgets-sdk.d.ts` from the source tree.

## Reach for a third-party library

Put it in `external-libraries/` and import it by name: [how to](files.md#add-a-third-party-library).

The full contract, with every schema field, struct and array bindings, actions and tests, is in the [custom-widget reference](../dev/reference/custom-widgets.md).
