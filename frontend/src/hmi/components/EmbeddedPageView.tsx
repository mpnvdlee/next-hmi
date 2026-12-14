import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import type { LayoutConfig } from '@shared/types/config';
import type { CSSWithVars } from '@shared/types/style';
import { useConfigStore } from '@shared/store/configStore';
import { usePage } from '@shared/hooks/useConfig';
import { useIsPreview } from '@shared/context/PreviewContext';
import { allPageRootNodes, filterByRole, findPageById } from '@shared/utils/pageTree';
import { useHostPageId } from '../context/HostPageContext';
import { useHmiScope } from '../context/HmiScopeContext';
import { InputScopeContext } from '../context/InputScopeContext';
import { useCurrentUserGroups } from '../hooks/useVisiblePages';
import { useHmiStore } from '../store/hmiStore';
import { executeWidgetActions } from '../utils/widgetActions';
import { withDeclaredDefaults } from '../utils/componentPropResolution';
import { selfLayoutStyle } from './layoutUtils';
import { PageDataSettleGate } from './DataSettleGate';
import { PageGroupStackContext, type PageGroupStackEntry } from './PageGroupStackContext';
import PageGroupPageView from './PageGroupPageView';

/** The pages the embeds around this point sit in, outermost first. A page
 *  already in it would render inside itself, without end. */
const EmbedChainContext = createContext<readonly string[]>([]);

// The view only navigates on behalf of its own page groups, and it is handed
// the page alone: a navigate action inside it moves the whole app instead.
const noNavigate = () => {};

// The host's groups stay outside, as they do for an overlay: inherited, the
// view would draw their header and footer around the page again.
const NO_GROUPS: PageGroupStackEntry[] = [];

interface EmbeddedPageViewProps {
  /** The page shown: a page of either root, never a page group. */
  pageId: string | undefined;
  /** The values the embed passes the page's inputs, as an Open Dialog passes
   *  a dialog's — already resolved in the host's scope by its renderer. */
  inputs?: Record<string, unknown>;
  layout?: LayoutConfig;
}

/**
 * Another page rendered inside the current one, the way a dialog body renders
 * its page: the page's own sections, inputs and events, without the chrome of
 * the groups it sits in. Its page id joins `set_context` while it is mounted,
 * so its bindings receive values like the routed page's.
 *
 * shortcut: widget exports (`$widgetProp`) and `data-widget-id` are keyed by the
 * bare widget id, so the same page on screen twice shares them; scope them per
 * embed if that ever has to work.
 */
export default function EmbeddedPageView({ pageId, inputs, layout }: EmbeddedPageViewProps) {
  const isPreview = useIsPreview();
  const page = useConfigStore((s) =>
    pageId ? findPageById(allPageRootNodes(s), pageId) : undefined,
  );
  const chain = useContext(EmbedChainContext);
  const hostPageId = useHostPageId();
  const userGroups = useCurrentUserGroups();
  const looped = !!pageId && (pageId === hostPageId || chain.includes(pageId));
  // The editor keeps a role-gated embed on its canvas, so it stays selectable.
  const allowed =
    page !== undefined && (isPreview || filterByRole([page], [...userGroups]).length > 0);
  const shown = allowed && !looped ? page : undefined;
  const shownId = shown?.id;

  usePage(shownId);

  useEffect(() => {
    if (!shownId) return;
    const { addEmbeddedPage, removeEmbeddedPage } = useHmiStore.getState();
    addEmbeddedPage(shownId);
    return () => removeEmbeddedPage(shownId);
  }, [shownId]);

  // Read when the page opens, so editing it or its inputs does not count as
  // opening it again — and it closes as it opened, not as whatever replaced it.
  const latest = useRef({ page: shown, inputs });
  latest.current = { page: shown, inputs };
  const scope = useHmiScope();
  useEffect(() => {
    // Like the routed page's and the overlays', page events run only live.
    if (!shownId || isPreview) return;
    const { page: opened, inputs: given } = latest.current;
    const evalCtx = { inputScopeProps: withDeclaredDefaults(given, opened?.componentProperties) };
    executeWidgetActions(opened?.events?.onOpen, { scope, evalCtx });
    return () => executeWidgetActions(opened?.events?.onClose, { scope, evalCtx });
  }, [shownId, isPreview, scope]);

  const nextChain = useMemo(
    () => (hostPageId ? [...chain, hostPageId] : chain),
    [chain, hostPageId],
  );
  const inputScope = useMemo(() => ({ properties: inputs ?? {} }), [inputs]);

  if (looped) return <Placeholder layout={layout} text="This page is already shown here" />;
  if (!shown) {
    if (!isPreview) return null;
    return (
      <Placeholder layout={layout} text={pageId ? `Page not found: ${pageId}` : 'Choose a page'} />
    );
  }

  // Set on every embed, defaults included, so a nested one never inherits its
  // host's padding or background through the custom property.
  const style: CSSWithVars = {
    ...selfLayoutStyle(layout),
    '--hmi-embed-padding': shown.mainPadding || '0',
    '--hmi-embed-bg': shown.mainBackground || 'transparent',
  };
  return (
    <div className="hmi-component hmi-embedded-page" style={style} data-embedded-page={shown.id}>
      <EmbedChainContext.Provider value={nextChain}>
        {/* A fresh scope: the page reads the inputs the embed passes, never the host's. */}
        <InputScopeContext.Provider value={inputScope}>
          <PageDataSettleGate pageId={shown.id}>
            <PageGroupStackContext.Provider value={NO_GROUPS}>
              <PageGroupPageView
                pages={[shown]}
                requestedId={shown.id}
                onNavigate={noNavigate}
                takesInputs
              />
            </PageGroupStackContext.Provider>
          </PageDataSettleGate>
        </InputScopeContext.Provider>
      </EmbedChainContext.Provider>
    </div>
  );
}

function Placeholder({ layout, text }: { layout?: LayoutConfig; text: string }) {
  return (
    <div
      className="hmi-component hmi-embedded-page hmi-embedded-page--placeholder"
      style={selfLayoutStyle(layout)}
    >
      <span className="hmi-embedded-page__placeholder-label">{text}</span>
    </div>
  );
}
