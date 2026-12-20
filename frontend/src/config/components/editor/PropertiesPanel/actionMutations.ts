import type { ButtonAction } from '@shared/types/config';
import { isPageGroup } from '@shared/utils/pageTree';
import type { OverlayTargets } from './actionEditors';
import type { getWriteCoercionKind } from '@config/utils/variableType';

export function getDefaultValueForKind(
  kind: ReturnType<typeof getWriteCoercionKind>,
): string | number | boolean {
  if (kind === 'boolean') return false;
  if (kind === 'number') return 0;
  return '';
}

/** Build a fresh default ButtonAction for the given type. */
export function makeDefaultAction(
  type: string,
  context: { overlayTargets: OverlayTargets },
): ButtonAction | null {
  switch (type) {
    case 'openDialog':
      return {
        type: 'openDialog',
        pageId: context.overlayTargets.dialogs[0]?.id ?? '',
        componentProperties: {},
        size: 'medium',
        placement: 'center',
      };
    case 'openPageOverlay':
      return {
        type: 'openPageOverlay',
        pageId: context.overlayTargets.pages[0]?.id ?? '',
        size: 'medium',
        placement: 'center',
      };
    case 'closePageOverlay':
      return { type: 'closePageOverlay' };
    case 'navigateToPage':
      return {
        type: 'navigateToPage',
        pageId: context.overlayTargets.pages.find((node) => !isPageGroup(node))?.id ?? '',
      };
    case 'pageGroupNext':
      return { type: 'pageGroupNext' };
    case 'pageGroupPrevious':
      return { type: 'pageGroupPrevious' };
    case 'pageGroupGoTo':
      return { type: 'pageGroupGoTo', index: 0 };
    case 'writeDataVariable':
      return { type: 'writeDataVariable', value: '' };
    case 'if':
      return { type: 'if', condition: { $var: { path: '' } }, then: [], else: [] };
    case 'toggleDataVariable':
      return { type: 'toggleDataVariable' };
    case 'editValue':
      return { type: 'editValue', position: 'center' };
    case 'recipeLoad':
      return { type: 'recipeLoad', datasetId: { $static: '' }, verify: false };
    case 'sequenceStart':
    case 'sequenceHold':
    case 'sequenceResume':
    case 'sequenceAbort':
    case 'sequenceConfirm':
      return {
        type: type as
          | 'sequenceStart'
          | 'sequenceHold'
          | 'sequenceResume'
          | 'sequenceAbort'
          | 'sequenceConfirm',
        sequenceId: { $static: '' },
      };
    case 'recipeSave':
      return { type: 'recipeSave', datasetId: { $static: '' } };
    case 'loginUser':
      return {
        type: 'loginUser',
        username: { $static: '' },
        password: { $static: '' },
      };
    case 'logoutUser':
      return { type: 'logoutUser' };
    case 'userUpdate':
      return {
        type: 'userUpdate',
        username: { $static: '' },
        groups: { $static: '' },
        password: { $static: '' },
        language: { $static: '' },
      };
    case 'userDelete':
      return { type: 'userDelete', username: { $static: '' } };
    case 'userChangePassword':
      return {
        type: 'userChangePassword',
        currentPassword: { $static: '' },
        newPassword: { $static: '' },
      };
    case 'acknowledgeAllAlarms':
      return { type: 'acknowledgeAllAlarms' };
    case 'reloadHmi':
      return { type: 'reloadHmi' };
    case 'runComponentActions':
      return { type: 'runComponentActions', property: '' };
    case 'delay':
      return { type: 'delay', duration: 500 };
    case 'setLanguage':
      return { type: 'setLanguage', language: { $static: '' } };
    case 'setActiveTheme':
      return { type: 'setActiveTheme', theme: { $static: '' } };
    case 'showAlert':
      return {
        type: 'showAlert',
        title: { $static: '' },
        description: { $static: '' },
        cancelText: { $static: 'Cancel' },
        okText: { $static: 'OK' },
        dismissible: false,
        onCancel: [],
        onOk: [],
      };
    case 'showToast':
      return {
        type: 'showToast',
        message: { $static: '' },
        severity: 'info',
        discard: 'auto',
        duration: 4000,
      };
    default:
      return null;
  }
}
