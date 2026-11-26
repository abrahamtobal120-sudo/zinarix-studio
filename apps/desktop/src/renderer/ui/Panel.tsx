import { useId } from 'react';
import type { ReactNode } from 'react';
import './panel.css';

export type PanelProps = {
  /** Drawn as the <h2> of the header; it also names the region. */
  title: ReactNode;
  /** Buttons at the right of the header. */
  actions?: ReactNode;
  /** Optional second row, under the header (filters, a search box). */
  toolbar?: ReactNode;
  /** The body. It scrolls on its own; the header and the toolbar stay in place. */
  children?: ReactNode;
  className?: string;
};

/** A side or bottom panel: a named region with a header, an optional toolbar and a scrolling body. */
export function Panel({ title, actions, toolbar, children, className }: PanelProps) {
  const titleId = useId();
  return (
    <section
      data-ui="panel"
      className={className ? `ui-panel ${className}` : 'ui-panel'}
      aria-labelledby={titleId}
    >
      <header className="ui-panel-head">
        <h2 id={titleId} className="ui-panel-title">
          {title}
        </h2>
        {actions && <div className="ui-panel-actions">{actions}</div>}
      </header>
      {toolbar && <div className="ui-panel-toolbar">{toolbar}</div>}
      <div className="ui-panel-body">{children}</div>
    </section>
  );
}
