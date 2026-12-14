import { useLocation, useNavigate } from 'react-router-dom';
import { useConfigStore } from '@shared/store/configStore';
import { editorPath } from '@shared/utils/runtimeBase';
import { useEditorDomainStore } from '@config/store/domains/editorDomainStore';
import { isRecord } from '@shared/types/propertyValueGuards';
import { allPageRootNodes, findPageById } from '@shared/utils/pageTree';
import Button from '../../ui/Button';
import { getStaticString } from '../propertyValueUtils';
import { ActionComponentProperties } from './actionEditors';

/**
 * A `page-inputs` field: a way to the page its widget's `page` property names,
 * and one row per input that page declares, filled the way an Open Dialog
 * action fills a dialog's.
 */
export default function PageInputsField({
  page,
  value,
  onChange,
}: {
  /** The widget's `page` property. */
  page: unknown;
  value: unknown;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pageId = getStaticString(page);
  const target = useConfigStore((s) =>
    pageId ? findPageById(allPageRootNodes(s), pageId) : undefined,
  );
  if (!target) return null;
  return (
    <>
      <div className="cfg-section cfg-section--flush">
        <Button
          type="button"
          variant="neutral"
          size="sm"
          onClick={() => {
            useEditorDomainStore.getState().openTab(target.id);
            // From the components editor, the page editor has to come on screen too.
            if (pathname !== editorPath('/editor')) navigate(editorPath('/editor'));
          }}
        >
          Edit page
        </Button>
      </div>
      <ActionComponentProperties
        declared={target.componentProperties}
        values={isRecord(value) ? value : {}}
        onChange={onChange}
        emptyHint="Empty: the page's default."
      />
    </>
  );
}
