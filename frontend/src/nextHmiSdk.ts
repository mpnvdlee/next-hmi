/**
 * The runtime SDK exposed on `window.__nextHMI__`.
 *
 * Pre-compiled widget modules — a project's custom widgets and the product's
 * built-in widgets alike — read their React instance and every app helper off
 * this object rather than bundling their own copies.
 *
 * Split out of main.tsx so the built-in-widgets test harness can install the
 * same SDK the app installs (widgets/testSdk.ts — deliberately not src/test-setup.ts;
 * see the comment there). Building a second copy for tests would add a fourth
 * place for the contract to drift, on top of nextHmiSdkNames.ts, this file and
 * custom-widgets-sdk.d.ts.
 *
 * Adding a name here is not enough: it also needs an entry in SDK_NAMES and a
 * declaration in custom-widgets-sdk.d.ts. `_assertSdkContract` below covers the
 * first at compile time, `nextHmiSdkNames.test.ts` the second.
 */
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ensureRecharts } from '@shared/utils/rechartsLoader';

import { useStructVariable } from '@hmi/hooks/useStructVariable';
import { useEvalContext } from '@hmi/hooks/useEvalContext';
import { sendWsMessage } from '@hmi/hooks/useWebSocket';
import { useHmiScope } from '@hmi/context/HmiScopeContext';
import {
  selfLayoutStyle,
  containerLayoutProps,
  widgetColorStyle,
  getPropString,
  getPropNumber,
  getPropBoolean,
  getPropBinding,
  getPropBindingOrStatic,
  readNumberValue,
  usePropVar,
  usePropString,
  usePropNumber,
  usePropBoolean,
  usePropStruct,
  useRecordListProp,
  useItemListProp,
  useOptionListProp,
  useCssVar,
} from '@hmi/components/layoutUtils';
import { useVariable, useBindingValue, useVariableMeta } from '@hmi/hooks/useVariable';
import { useWriteVariable } from '@hmi/hooks/useWriteVariable';
import { usePublishWidgetProp } from '@hmi/hooks/usePublishWidgetProp';
import { useUsersData } from '@hmi/hooks/useUsersData';
import { useUserGroupsData } from '@hmi/hooks/useUserGroupsData';
import { useLanguagesData } from '@hmi/hooks/useLanguagesData';
import {
  useRecipeConfig,
  useRecipeState,
  recipeDownload,
  recipeUpload,
} from '@hmi/hooks/useRecipeSdk';
import { useNavigateToPage } from '@hmi/hooks/useNavigateToPage';
import { useCurrentUserGroups, useVisiblePages } from '@hmi/hooks/useVisiblePages';
import { useActiveAlarms } from '@hmi/hooks/useActiveAlarms';
import {
  getBuiltinIconComponent,
  isBuiltinIconId,
  isCustomIconAssetPath,
} from '@shared/utils/phosphorIcons';
import { useInlineSvg } from '@hmi/utils/useInlineSvg';
import { withBase } from '@shared/utils/runtimeBase';
import { assetSrc } from '@shared/utils/imageAsset';
import { apiJson, isApiError } from '@shared/utils/api';
import { useLanguageSelection } from '@hmi/hooks/useLanguageSelection';
import { useAlarmSummary } from '@hmi/hooks/useAlarmSummary';
import {
  useAlarmText,
  useAlarmUsername,
  alarmLevelClass,
  levelDotClass,
  formatAlarmTimeShort,
  formatAlarmDateTime,
  ackAlarm,
  ackAllAlarms,
} from '@hmi/components/alarmUtils';
import { sortAlarms } from '@shared/types/alarm';
import AlarmDetailDialog from '@hmi/components/AlarmDetailDialog';
import { usePageGroup } from '@hmi/components/PageGroupStackContext';
import { usePageTitle, resolvePageTitle } from '@shared/utils/pageTree';
import { actionList, executeWidgetActions } from '@hmi/utils/widgetActions';
import { bindingKey } from '@shared/types/config';
import { parseVarKey } from '@shared/types/datasource';
import { VirtualKeyboard } from '@shared/components/VirtualKeyboard';
import { VirtualNumpad } from '@shared/components/VirtualNumpad';
import { formatNumber } from '@shared/utils/formatNumber';
import { formatDate } from '@shared/utils/formatDate';
import { useUiText, useUiLocale } from '@shared/hooks/useUiText';
import CloseButton from '@shared/components/CloseButton';
import { renderWidget, renderSlotWidgets } from '@hmi/components/renderRegion';
import EmbeddedPageView from '@hmi/components/EmbeddedPageView';
import { useComponentSlot, useIsComponentInstance } from '@hmi/context/ComponentSlotContext';
import { useRepeatScope } from '@hmi/context/RepeatScopeContext';
import { RepeatScope } from '@hmi/components/RepeatScope';
import { useIsPreview } from '@shared/context/PreviewContext';
import { useActivePage } from '@hmi/hooks/useActivePage';
import { useAnchoredStyle } from '@shared/hooks/useAnchoredStyle';
import { SDK_NAMES } from '@shared/utils/nextHmiSdkNames';

export const nextHmiSdk = {
  React,
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef: React.useRef,
  createPortal,
  useStructVariable,
  useEvalContext,
  sendWsMessage,
  useHmiScope,
  selfLayoutStyle,
  containerLayoutProps,
  widgetColorStyle,
  bindingKey,
  parseVarKey,
  getPropString,
  getPropNumber,
  getPropBoolean,
  getPropBinding,
  getPropBindingOrStatic,
  readNumberValue,
  usePropVar,
  usePropString,
  usePropNumber,
  usePropBoolean,
  usePropStruct,
  useRecordListProp,
  useItemListProp,
  useOptionListProp,
  useCssVar,
  useVariable,
  useBindingValue,
  useVariableMeta,
  usePublishWidgetProp,
  useUsersData,
  useUserGroupsData,
  useLanguagesData,
  useLanguageSelection,
  usePageGroup,
  usePageTitle,
  resolvePageTitle,
  useNavigateToPage,
  useVisiblePages,
  useCurrentUserGroups,
  useActiveAlarms,
  useAlarmSummary,
  useAlarmText,
  useAlarmUsername,
  alarmLevelClass,
  sortAlarms,
  levelDotClass,
  formatAlarmTimeShort,
  formatAlarmDateTime,
  formatNumber,
  formatDate,
  useUiText,
  useUiLocale,
  ackAlarm,
  ackAllAlarms,
  AlarmDetailDialog,
  getBuiltinIconComponent,
  isBuiltinIconId,
  isCustomIconAssetPath,
  useInlineSvg,
  withBase,
  assetSrc,
  apiJson,
  isApiError,
  executeWidgetActions,
  actionList,
  useRecipeConfig,
  useRecipeState,
  recipeDownload,
  recipeUpload,
  // Populated asynchronously by rechartsLoader's `ensureRecharts()` (empty in
  // manager mode, which never reads it) — see that file for why this isn't a
  // static import.
  Recharts: {} as typeof import('recharts'),
  VirtualKeyboard,
  VirtualNumpad,
  CloseButton,
  useWriteVariable,
  renderWidget,
  renderSlotWidgets,
  EmbeddedPageView,
  useComponentSlot,
  useIsComponentInstance,
  useRepeatScope,
  RepeatScope,
  useIsPreview,
  useActivePage,
  useAnchoredStyle,
  useVirtualizer,
};

declare global {
  interface Window {
    __nextHMI__: typeof nextHmiSdk;
  }
}

// Compile-time guard: nextHmiSdk and SDK_NAMES must agree on the same set of keys.
// If `tsc` complains about either of these failing the `extends never` constraint,
// the SDK contract has drifted — fix by adding the missing entry on the offending side.
type _SdkContract_MissingFromAssignment = Exclude<
  (typeof SDK_NAMES)[number],
  keyof typeof nextHmiSdk
>;
type _SdkContract_ExtraInAssignment = Exclude<keyof typeof nextHmiSdk, (typeof SDK_NAMES)[number]>;
function _assertSdkContract<_T extends never>(): void {}
_assertSdkContract<_SdkContract_MissingFromAssignment>();
_assertSdkContract<_SdkContract_ExtraInAssignment>();

/**
 * Publish the SDK on `window`.
 *
 * Called once at boot from App.tsx, as AppInner loads, and again from the test harness so a
 * built-in widget source — which references these names as free identifiers,
 * exactly as its compiled form does — can be imported directly by a unit test.
 */
export function installNextHmiSdk(): void {
  window.__nextHMI__ = nextHmiSdk;

  // Runtime guard for cases where TS can't see the truth (e.g. `as` casts erasing
  // a missing field). Logs once at boot instead of waiting for a component to crash.
  for (const name of SDK_NAMES) {
    if (!(name in window.__nextHMI__)) {
      console.error(
        `[NEXTHMI] SDK contract drift: "${name}" is listed in nextHmiSdkNames but missing from window.__nextHMI__. Add the assignment in nextHmiSdk.ts.`,
      );
    }
  }
}

/**
 * Warm the SDK's `Recharts` slot. Separate from `installNextHmiSdk` and called
 * only from App.tsx: the loader fills the slot itself, and widgetRegistry
 * awaits it before importing a module that needs it, so this is a head start,
 * not a dependency — and keeping it off the install path spares every jsdom
 * test that installs the SDK from importing recharts + d3.
 */
export function warmRecharts(): void {
  void ensureRecharts();
}
