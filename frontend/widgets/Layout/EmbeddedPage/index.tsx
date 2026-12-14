/* @jsxRuntime classic */
export const schema = {
  page: {
    type: 'string' as const,
    format: 'page' as const,
    include: 'all' as const,
    label: 'Page',
    placeholder: '— select page —',
    description:
      'The page shown here, from Pages or the Dialogs folder. It keeps its own inputs and events, and a navigate action inside it moves the whole app.',
  },
  inputs: {
    type: 'page-inputs' as const,
    label: 'Inputs',
    description: 'What this embed passes the inputs the page declares.',
  },
};

export const displayName = 'Embedded Page';
export const category = 'Layout & structure';
export const description =
  'Shows another page of the project here, live and working: reuse one layout bound to its variables on several pages and dialogs. The page renders without the chrome of its page groups.';
export const icon = { type: 'builtin', name: 'file-text' } as const;

/**
 * Another page, rendered in this widget's box by the runtime's own page view
 * (`EmbeddedPageView`), which also guards a page against showing inside itself.
 */
export default function EmbeddedPage({ properties, layout }: HmiWidgetProps) {
  const pageId = usePropString(properties, 'page');
  const inputs = properties?.inputs;
  return (
    <EmbeddedPageView
      pageId={pageId || undefined}
      inputs={
        typeof inputs === 'object' && inputs !== null
          ? (inputs as Record<string, unknown>)
          : undefined
      }
      layout={layout}
    />
  );
}
