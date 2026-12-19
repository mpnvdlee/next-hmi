import { create } from 'zustand';
import type {
  AnchorRect,
  ButtonAction,
  NumpadPosition,
  OverlayBackdrop,
  OverlaySize,
  OverlayPlacement,
} from '@shared/types/config';

/**
 * hmiStore — runtime state for the live HMI operator view.
 *
 * openPageOverlays: page overlays currently shown, in the order they opened,
 *   each with size/placement metadata and the input-parameter values supplied
 *   at openPageOverlay time, which descendants resolve through `$componentProp`
 *   lookups (pass-by-reference). Those belong to the overlay instance, so they
 *   survive navigating to a sibling page inside it (`updatePageOverlay` moves
 *   `activePageId`, never `pageId`).
 * currentUsersByScope: per-scope authenticated user identity (from user_identity WS messages).
 * loginErrorsByScope: per-scope last login error (from auth_error WS messages).
 */

export interface PageOverlayEntry {
  /** The node the action targeted — a page or a page group. This is the
   *  overlay's identity: it never moves, so `closePageOverlay` can still name
   *  the group an overlay was opened with after the operator changed tabs. */
  pageId: string;
  /** The page currently shown inside the overlay, once navigation moved off
   *  `pageId` (or resolved a targeted group to one of its children). */
  activePageId?: string;
  /** Pass-by-reference values for the overlay target's declared input parameters. */
  componentProperties: Record<string, unknown>;
  size: OverlaySize;
  placement: OverlayPlacement;
  width?: number;
  height?: number;
  /** Trigger bounds when placement is anchored (`trigger-*`). */
  anchorRect?: AnchorRect;
  backdrop?: OverlayBackdrop;
}

/**
 * Does this overlay answer to `id` — either as the node the action named
 * (`pageId`, its immutable identity) or as the page it currently shows
 * (`activePageId`, after in-overlay navigation)?
 *
 * Every id comparison against an open overlay goes through here. Testing a
 * different subset of the two fields per operation lets a second card stack on
 * a page another overlay navigated to, and one `closePageOverlay` remove two.
 */
function overlayMatches(entry: PageOverlayEntry, id: string): boolean {
  return entry.pageId === id || entry.activePageId === id;
}

/** One account as a user admin's `user_identity` carries it. */
export interface UserAccount {
  username: string;
  groups: string[];
  language: string;
  locked: { delete: boolean; password: boolean; groups: boolean };
}

interface UserIdentity {
  username: string;
  groups: string[];
  groupLabels: Record<string, string>;
  /** A real sign-in (the identity carried a sessionToken), not the auto-login user. */
  signedIn?: boolean;
  /** Every account — only while this user is a user admin. */
  accounts?: UserAccount[];
}

/** The members a Repeater copy over `$user` → Accounts reads. `groupIds` has
 *  the shape the User update action's `groups` field takes. */
export const ACCOUNT_MEMBER_TYPES = {
  label: 'String',
  value: 'String',
  groups: 'String',
  groupIds: 'String',
  language: 'String',
  lockedDelete: 'Boolean',
  lockedPassword: 'Boolean',
  lockedGroups: 'Boolean',
} as const;

/** `accounts` as Repeater items; `groupLabels` names every group by id. */
export function accountRows(
  accounts: UserAccount[],
  groupLabels: Record<string, string>,
): Record<keyof typeof ACCOUNT_MEMBER_TYPES, string | boolean>[] {
  return accounts.map((a) => ({
    label: a.username,
    value: a.username,
    groups: a.groups.map((id) => groupLabels[id] ?? id).join(', '),
    groupIds: a.groups.join(','),
    language: a.language,
    lockedDelete: a.locked.delete,
    lockedPassword: a.locked.password,
    lockedGroups: a.locked.groups,
  }));
}

/** What `$user` reads for a scope's signed-in user. */
export function resolveUserField(
  user: UserIdentity | undefined,
  field: 'username' | 'groups',
): string | null {
  if (!user) return null;
  if (field === 'username') return user.username;
  return user.groups.map((id) => user.groupLabels[id] ?? id).join(', ');
}

export interface AlertEntry {
  id: string;
  title: string;
  description: string;
  cancelText: string;
  okText: string;
  dismissible: boolean;
  onCancel: ButtonAction[];
  onOk: ButtonAction[];
  /** Firing site's input scope, captured at showAlert time so onOk/onCancel
   *  can replay against the originating widget/overlay rather than the
   *  scope-less top of HmiView where AlertModal lives. */
  inputScopeProps?: Record<string, unknown>;
}

export interface ToastEntry {
  id: string;
  message: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  discard: 'auto' | 'manual';
  /** Auto-dismiss timeout in milliseconds (default 4000). */
  duration: number;
}

/** A numpad opened by an `editValue` action, rendered at the top of HmiView. */
export interface NumpadRequest {
  id: string;
  title?: string;
  unit?: string;
  min?: number;
  max?: number;
  decimals?: number;
  allowNegative?: boolean;
  position: NumpadPosition;
  /** Where the widget that fired the action sat, for `anchored`. */
  anchorRect?: AnchorRect;
  currentValue?: string;
  apply: (value: number) => void;
}

/** The inputs a `navigateToPage` action passed, already read in the opener's
 *  context. Never in the URL: a refresh or a browser back starts at defaults. */
export interface PageArrival {
  /** Counts every navigation, so the same values passed again are read again. */
  seq: number;
  /** The page or page group the action named. */
  pageId: string;
  values: Record<string, unknown>;
}

let arrivalSeq = 0;

interface HmiStore {
  openPageOverlays: PageOverlayEntry[];
  pendingAlerts: AlertEntry[];
  /** Opening another replaces it: one numpad is on screen at a time. */
  numpadRequest: NumpadRequest | null;
  /** A page a `navigateToPage` action routes to; `ActionNavigation` takes it. */
  pendingNavigation: string | null;
  /** What that action passed the page, until the page view has read it. */
  pageArrival: PageArrival | null;
  /** The routed trail's inputs per page or group id, as its widgets read them,
   *  for its events (published by the main page view). A node that just left
   *  holds the values it had, its local copies being gone. */
  routedInputScopes: Record<string, Record<string, unknown>>;
  /** The page of every mounted Embedded Page, once per embed, so `set_context`
   *  subscribes its variables alongside the routed page's and the overlays'. */
  embeddedPageIds: string[];
  addEmbeddedPage: (pageId: string) => void;
  /** Drops one entry: another embed of the same page keeps it subscribed. */
  removeEmbeddedPage: (pageId: string) => void;
  pendingToasts: ToastEntry[];
  currentUsersByScope: Record<string, UserIdentity>;
  loginErrorsByScope: Record<string, string | null>;
  openPageOverlay: (entry: PageOverlayEntry) => void;
  /** Closes by the overlay's target id or by the page it currently shows. */
  closePageOverlay: (id?: string) => void;
  /** Moves the overlay identified by `overlayId` onto `nextPageId`. */
  updatePageOverlay: (overlayId: string, nextPageId: string) => void;
  showAlert: (entry: AlertEntry) => void;
  openNumpad: (request: NumpadRequest | null) => void;
  /** Closes every open overlay but those `keepOpen` picks, then queues the
   *  route change and the inputs the page reads on arrival. */
  navigateToPage: (
    pageId: string,
    keepOpen?: (entry: PageOverlayEntry) => boolean,
    values?: Record<string, unknown>,
  ) => void;
  dismissAlert: (id: string) => void;
  showToast: (entry: ToastEntry) => void;
  dismissToast: (id: string) => void;
  setCurrentUser: (scope: string, user: UserIdentity | null) => void;
  setLoginError: (scope: string, error: string | null) => void;
}

export const useHmiStore = create<HmiStore>((set) => ({
  openPageOverlays: [],
  pendingAlerts: [],
  numpadRequest: null,
  pendingNavigation: null,
  pageArrival: null,
  routedInputScopes: {},
  embeddedPageIds: [],
  addEmbeddedPage: (pageId) =>
    set((state) => ({ embeddedPageIds: [...state.embeddedPageIds, pageId] })),
  removeEmbeddedPage: (pageId) =>
    set((state) => {
      const index = state.embeddedPageIds.indexOf(pageId);
      if (index === -1) return state;
      return { embeddedPageIds: state.embeddedPageIds.filter((_, i) => i !== index) };
    }),
  pendingToasts: [],
  currentUsersByScope: {},
  loginErrorsByScope: {},
  openPageOverlay: (entry) =>
    set((state) => {
      if (!entry.pageId) return state;
      const overlays = state.openPageOverlays;
      // Opening the dialog on top again swaps its inputs and anchor — a popover
      // moving on to the next hotspot — instead of being refused.
      if (overlays[overlays.length - 1]?.pageId === entry.pageId) {
        return { openPageOverlays: [...overlays.slice(0, -1), entry] };
      }
      if (overlays.some((e) => overlayMatches(e, entry.pageId))) return state;
      return { openPageOverlays: [...overlays, entry] };
    }),
  closePageOverlay: (id) =>
    set((state) => {
      if (!id) {
        return state.openPageOverlays.length > 0
          ? { openPageOverlays: state.openPageOverlays.slice(0, -1) }
          : state;
      }
      // Topmost match only. `openPageOverlay` refuses a duplicate, so at most
      // one entry should ever match — but matching on two fields means a filter
      // would close both if that invariant ever slipped, and closing an overlay
      // the operator did not name is worse than leaving one open.
      let index = -1;
      for (let i = state.openPageOverlays.length - 1; i >= 0; i--) {
        if (overlayMatches(state.openPageOverlays[i], id)) {
          index = i;
          break;
        }
      }
      if (index === -1) return state;
      return {
        openPageOverlays: state.openPageOverlays.filter((_, i) => i !== index),
      };
    }),
  updatePageOverlay: (overlayId, nextPageId) =>
    set((state) => {
      if (!overlayId || !nextPageId) return state;
      const current = state.openPageOverlays.find((e) => e.pageId === overlayId);
      if (!current) return state;
      if (current.activePageId === nextPageId) return state;
      // Navigating onto a page some *other* overlay already shows collapses the
      // two rather than stacking the same page twice. The entry being moved is
      // excluded: its own target id is not a collision with itself, which is
      // what navigating back to the page an overlay was opened with looks like.
      if (state.openPageOverlays.some((e) => e !== current && overlayMatches(e, nextPageId))) {
        return {
          openPageOverlays: state.openPageOverlays.filter((e) => e !== current),
        };
      }
      return {
        openPageOverlays: state.openPageOverlays.map((e) =>
          e === current ? { ...e, activePageId: nextPageId } : e,
        ),
      };
    }),
  showAlert: (entry) => set((state) => ({ pendingAlerts: [...state.pendingAlerts, entry] })),
  openNumpad: (request) => set({ numpadRequest: request }),
  navigateToPage: (pageId, keepOpen = () => false, values = {}) =>
    set((state) => ({
      openPageOverlays: state.openPageOverlays.filter(keepOpen),
      pendingNavigation: pageId,
      pageArrival: { seq: ++arrivalSeq, pageId, values },
    })),
  dismissAlert: (id) =>
    set((state) => ({
      pendingAlerts: state.pendingAlerts.filter((a) => a.id !== id),
    })),
  showToast: (entry) => set((state) => ({ pendingToasts: [...state.pendingToasts, entry] })),
  dismissToast: (id) =>
    set((state) => ({
      pendingToasts: state.pendingToasts.filter((t) => t.id !== id),
    })),
  setCurrentUser: (scope, user) =>
    set((state) => {
      if (user === null) {
        const next = { ...state.currentUsersByScope };
        delete next[scope];
        return { currentUsersByScope: next };
      }
      return { currentUsersByScope: { ...state.currentUsersByScope, [scope]: user } };
    }),
  setLoginError: (scope, error) =>
    set((state) => ({
      loginErrorsByScope: { ...state.loginErrorsByScope, [scope]: error },
    })),
}));
