import type { CSSProperties } from 'react';
import type { ButtonAction } from '@shared/types/config';
import { optionColorStyle } from '@config/components/editor/PropertySourceSelector/propertySourceStyle';

/** `category` groups the browse drawer, matching the catalog sections in
 *  `docs/user/actions.md`. */
export const ACTION_TYPES = [
  {
    type: 'openDialog' as const,
    label: 'Open Dialog',
    category: 'Screens',
    description:
      'Opens a page or page group from the Dialogs folder as a modal on top of the current screen, passing it inputs.',
  },
  {
    type: 'openPageOverlay' as const,
    label: 'Open Page As Overlay',
    category: 'Screens',
    description: 'Opens a navigable page or page group as a modal on top of the current screen.',
  },
  {
    type: 'closePageOverlay' as const,
    label: 'Close Dialog/Overlay',
    category: 'Screens',
    description: 'Closes a named dialog or page overlay, or the top-most one when left empty.',
  },
  {
    type: 'navigateToPage' as const,
    label: 'Navigate To Page',
    category: 'Screens',
    description:
      'Closes every open dialog and overlay but those with Background usable, then goes to a page — a fixed one, or the one a dialog input names — passing it inputs.',
  },
  {
    type: 'pageGroupNext' as const,
    label: 'Page Group: Next',
    category: 'Screens',
    description:
      'Shows the next page of the page group the widget sits in, or of a chosen group. Does nothing on the last page.',
  },
  {
    type: 'pageGroupPrevious' as const,
    label: 'Page Group: Previous',
    category: 'Screens',
    description:
      'Shows the previous page of the page group the widget sits in, or of a chosen group. Does nothing on the first page.',
  },
  {
    type: 'pageGroupGoTo' as const,
    label: 'Page Group: Go To',
    category: 'Screens',
    description:
      'Shows the page at an index in the page group, counted from 0 — a number, a variable or an input.',
  },
  {
    type: 'writeDataVariable' as const,
    label: 'Write Data Variable',
    category: 'Machine',
    description: 'Pushes a value to a writable variable — a coil, a mode, a setpoint.',
  },
  {
    type: 'toggleDataVariable' as const,
    label: 'Toggle Boolean Variable',
    category: 'Machine',
    description:
      'Flips a writable Boolean variable — true becomes false, false becomes true — from its current value on the server.',
  },
  {
    type: 'editValue' as const,
    label: 'Edit Value',
    category: 'Machine',
    description:
      'Opens the numpad on a numeric variable; Apply writes the entered value, Cancel writes nothing.',
  },
  {
    type: 'recipeLoad' as const,
    label: 'Recipe: Load',
    category: 'Machine',
    description: 'Downloads a saved recipe dataset into its variables.',
  },
  {
    type: 'recipeSave' as const,
    label: 'Recipe: Save',
    category: 'Machine',
    description: 'Captures the current live values into a recipe dataset.',
  },
  {
    type: 'sequenceStart' as const,
    label: 'Sequence: Start',
    category: 'Machine',
    description: 'Starts a named sequence. A second start is refused while it is already running.',
  },
  {
    type: 'sequenceHold' as const,
    label: 'Sequence: Hold',
    category: 'Machine',
    description: 'Pauses a running sequence before its next step.',
  },
  {
    type: 'sequenceResume' as const,
    label: 'Sequence: Resume',
    category: 'Machine',
    description: 'Continues a held sequence.',
  },
  {
    type: 'sequenceAbort' as const,
    label: 'Sequence: Abort',
    category: 'Machine',
    description: 'Stops a running sequence and runs its abort steps.',
  },
  {
    type: 'sequenceConfirm' as const,
    label: 'Sequence: Confirm',
    category: 'Machine',
    description: 'Continues a sequence that is waiting for the operator.',
  },
  {
    type: 'loginUser' as const,
    label: 'Login User',
    category: 'Session',
    description: 'Signs this runtime in with a username and password.',
  },
  {
    type: 'logoutUser' as const,
    label: 'Logout User',
    category: 'Session',
    description: 'Drops back to the auto-login user.',
  },
  {
    type: 'userUpdate' as const,
    label: 'Update User',
    category: 'Session',
    description:
      'Creates or changes an account: groups, a new password, language. An empty field stays as it is. User admins only.',
  },
  {
    type: 'userDelete' as const,
    label: 'Delete User',
    category: 'Session',
    description: 'Removes an account. User admins only; a locked account or your own is refused.',
  },
  {
    type: 'userChangePassword' as const,
    label: 'Change Own Password',
    category: 'Session',
    description: "Sets the signed-in user's password after checking the current one.",
  },
  {
    type: 'acknowledgeAllAlarms' as const,
    label: 'Acknowledge All Alarms',
    category: 'Machine',
    description: 'Acknowledges every unacknowledged alarm as the signed-in user.',
  },
  {
    type: 'setLanguage' as const,
    label: 'Set Language',
    category: 'Interface',
    description: 'Switches the interface language by code.',
  },
  {
    type: 'setActiveTheme' as const,
    label: 'Set Theme',
    category: 'Interface',
    description: 'Switches the active theme by id.',
  },
  {
    type: 'showAlert' as const,
    label: 'Show Alert',
    category: 'Interface',
    description: 'Shows a modal whose OK and Cancel buttons each run their own action list.',
  },
  {
    type: 'showToast' as const,
    label: 'Show Toast',
    category: 'Interface',
    description: 'Shows a transient message with an info, success, warning or error severity.',
  },
  {
    type: 'reloadHmi' as const,
    label: 'Reload HMI',
    category: 'Interface',
    description: 'Reloads the HMI in this browser, as a page refresh does.',
  },
  {
    type: 'delay' as const,
    label: 'Delay',
    category: 'Logic',
    description:
      'Waits before the actions after it, so they read a value the PLC has confirmed in the meantime.',
  },
  {
    type: 'if' as const,
    label: 'If / Else',
    category: 'Logic',
    description:
      'Runs one list of actions when a condition holds — a variable, a comparison — and another when it does not.',
  },
  {
    type: 'runComponentActions' as const,
    label: 'Run Component Actions',
    category: 'Logic',
    description:
      'Inside a component: runs the actions each instance sets on one of the component’s Actions properties.',
  },
] as const;

/** Tint token per action type, mirrored onto both the badge and the
 *  collapsed-summary keyword so the row reads with one consistent tint (same
 *  rule the property-panel sandbox uses: keyword color == badge color). */
export const ACTION_TYPE_TINT: Record<ButtonAction['type'], string> = {
  openDialog: 'componentProp',
  openPageOverlay: 'page',
  closePageOverlay: 'static',
  navigateToPage: 'pageIsActive',
  pageGroupNext: 'page',
  pageGroupPrevious: 'page',
  pageGroupGoTo: 'page',
  writeDataVariable: 'var',
  toggleDataVariable: 'not',
  editValue: 'formula',
  if: 'if',
  recipeLoad: 'recipe',
  sequenceStart: 'recipe',
  sequenceHold: 'recipe',
  sequenceResume: 'recipe',
  sequenceAbort: 'recipe',
  sequenceConfirm: 'recipe',
  recipeSave: 'recipeList',
  loginUser: 'user',
  logoutUser: 'userGroups',
  userUpdate: 'user',
  userDelete: 'userGroups',
  userChangePassword: 'user',
  acknowledgeAllAlarms: 'alarmCount',
  delay: 'time',
  setLanguage: 'languages',
  setActiveTheme: 'viewport',
  showAlert: 'alarmCount',
  showToast: 'result',
  reloadHmi: 'device',
  runComponentActions: 'componentProp',
};

/** Sets `--option-color` to the action's tint, the hook badges and popup rows
 *  read their color from. */
export function actionTypeColorStyle(type: ButtonAction['type']): CSSProperties {
  return optionColorStyle(ACTION_TYPE_TINT[type]);
}

/** Human label for an action type, falling back to the raw type. */
export function actionTypeLabel(type: ButtonAction['type']): string {
  return ACTION_TYPES.find((t) => t.type === type)?.label ?? type;
}
