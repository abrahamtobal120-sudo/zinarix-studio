// @vitest-environment jsdom
// Redesign F1.4.8: Panel, PanelState, Skeleton and EmptyState.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../src/renderer/i18n';
import { Button, EmptyState, Panel, PanelState, Skeleton } from '../../src/renderer/ui';

const UI_DIR = join(__dirname, '../../src/renderer/ui');
const css = (name: string) => readFileSync(join(UI_DIR, name), 'utf8');

afterEach(cleanup);

describe('Panel', () => {
  it('is a region named by its <h2>, with actions, toolbar and body', () => {
    render(
      <Panel
        title="Problemas"
        actions={<Button>Limpiar</Button>}
        toolbar={<span>Filtro</span>}
        className="extra"
      >
        <p>Contenido</p>
      </Panel>,
    );
    const region = screen.getByRole('region', { name: 'Problemas' });
    expect(region.className).toBe('ui-panel extra');
    expect(screen.getByRole('heading', { level: 2, name: 'Problemas' })).toBeTruthy();
    expect(region.querySelector('.ui-panel-actions button')?.textContent).toBe('Limpiar');
    expect(region.querySelector('.ui-panel-toolbar')?.textContent).toBe('Filtro');
    expect(region.querySelector('.ui-panel-body')?.textContent).toBe('Contenido');
  });

  it('leaves out the toolbar and the actions when they are not given', () => {
    render(<Panel title="Salida" />);
    const region = screen.getByRole('region', { name: 'Salida' });
    expect(region.querySelector('.ui-panel-toolbar')).toBeNull();
    expect(region.querySelector('.ui-panel-actions')).toBeNull();
  });

  it('the body scrolls on its own', () => {
    expect(css('panel.css')).toMatch(/\.ui-panel-body \{[^}]*overflow: auto;/);
  });
});

describe('PanelState', () => {
  it('loading exposes role="status", a text for screen readers and `rows` skeleton rows', () => {
    render(<PanelState kind="loading" rows={5} />);
    const status = screen.getByRole('status');
    expect(status.querySelector('.ui-sr-only')?.textContent).toBe(t('loading'));
    expect(status.querySelectorAll('.ui-skeleton-row')).toHaveLength(5);
    expect(status.querySelector('.ui-skeleton-group')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('loading draws 3 rows by default and takes its own label', () => {
    render(<PanelState kind="loading" label="Buscando…" />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Buscando…');
    expect(status.querySelectorAll('.ui-skeleton')).toHaveLength(3);
  });

  it('empty shows icon, title, hint and action, and is not an alert', () => {
    render(
      <PanelState
        kind="empty"
        icon={<svg data-testid="ico" />}
        title="Sin resultados"
        hint="Prueba con otra búsqueda."
        action={<Button>Borrar filtro</Button>}
      />,
    );
    expect(screen.getByText('Sin resultados').className).toBe('ui-empty-title');
    expect(screen.getByText('Prueba con otra búsqueda.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Borrar filtro' })).toBeTruthy();
    expect(screen.getByTestId('ico').parentElement?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('error is an alert with the message, "Retry" and a folded detail', () => {
    const onRetry = vi.fn();
    render(
      <PanelState
        kind="error"
        message="No se pudo leer la carpeta."
        detail="EACCES: permission denied"
        onRetry={onRetry}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('No se pudo leer la carpeta.');
    const details = alert.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toBe(t('uiPanelDetails'));
    expect(details.querySelector('pre')?.textContent).toBe('EACCES: permission denied');
    const retry = screen.getByRole('button', { name: t('panelRetry') });
    expect(['Reintentar', 'Retry']).toContain(retry.textContent);
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('error without onRetry or detail shows only the message', () => {
    render(<PanelState kind="error" message="Falló" />);
    const alert = screen.getByRole('alert');
    expect(alert.querySelector('button')).toBeNull();
    expect(alert.querySelector('details')).toBeNull();
    // The state never depends on color alone: the icon is there, hidden from screen readers.
    expect(alert.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Skeleton', () => {
  it('has the variants text, row, card and avatar', () => {
    const { container } = render(
      <>
        <Skeleton />
        <Skeleton variant="row" />
        <Skeleton variant="card" />
        <Skeleton variant="avatar" />
      </>,
    );
    expect([...container.querySelectorAll('.ui-skeleton')].map((e) => e.className)).toEqual([
      'ui-skeleton ui-skeleton-text',
      'ui-skeleton ui-skeleton-row',
      'ui-skeleton ui-skeleton-card',
      'ui-skeleton ui-skeleton-avatar',
    ]);
    const sheet = css('panel.css');
    for (const v of ['text', 'row', 'card', 'avatar'])
      expect(sheet).toContain(`.ui-skeleton-${v} {`);
  });

  it('keeps the old props: width, height, radius and a shorter last line', () => {
    const { container } = render(<Skeleton lines={3} width={200} height={8} radius="4px" />);
    const bars = [...container.querySelectorAll<HTMLElement>('.ui-skeleton')];
    expect(bars.map((b) => b.style.width)).toEqual(['200px', '200px', '60%']);
    expect(bars[0]!.style.height).toBe('8px');
    expect(bars[0]!.style.borderRadius).toBe('4px');
  });

  it('the shine moves with transform only, and stops with reduced motion', () => {
    const sheet = css('panel.css');
    const frames = /@keyframes ui-shimmer \{([\s\S]*?\}\s*)\}/.exec(sheet)![1]!;
    const props = [...frames.matchAll(/^\s*([a-z-]+):/gm)].map((m) => m[1]);
    expect(props.length).toBeGreaterThan(0);
    expect(props.every((p) => p === 'transform')).toBe(true);
    // Both ways of asking for less motion: the system setting and the app's own attribute.
    expect(sheet).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion='full'\]\) \.ui-skeleton::after \{\s*animation: none;/,
    );
    expect(sheet).toMatch(
      /:root\[data-motion='reduce'\] \.ui-skeleton::after \{\s*animation: none;/,
    );
    // Only one definition of the keyframes, and none left in ui.css.
    expect(sheet.match(/@keyframes ui-shimmer/g)).toHaveLength(1);
    expect(css('ui.css')).not.toContain('ui-shimmer');
  });
});

describe('EmptyState', () => {
  it('takes the text as `hint` or as children', () => {
    render(
      <>
        <EmptyState title="A" hint="con hint" />
        <EmptyState title="B">con hijos</EmptyState>
      </>,
    );
    expect(screen.getByText('con hint').className).toBe('ui-empty-text');
    expect(screen.getByText('con hijos').className).toBe('ui-empty-text');
  });
});
