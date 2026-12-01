import { DropdownMenu as R } from 'radix-ui';
import type { ReactElement, ReactNode } from 'react';
import { Kbd } from './Kbd';
import { portalContainer } from './portal';
import './menu.css';

type MenuItemBase = {
  label: ReactNode;
  icon?: ReactNode;
  /** Shown on the right, drawn with Kbd ("Ctrl+S"). */
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  /** Secondary text after the label, dimmed and cut with an ellipsis ("3 activas", a path). */
  hint?: ReactNode;
  /** Native tooltip of the row, for a longer explanation. */
  title?: string;
};

/**
 * One row of a `Menu` or a `ContextMenu`. `type` picks the kind; without it the kind is read from
 * the fields (`items` is a submenu, `separator` a line, `heading` a label, anything else an item).
 */
export type MenuItem =
  | (MenuItemBase & { type?: 'item'; onSelect: () => void })
  | (MenuItemBase & {
      type: 'checkbox';
      checked: boolean;
      onCheckedChange?: (checked: boolean) => void;
      /** Keep the menu open after toggling, to change several options in a row. */
      keepOpen?: boolean;
    })
  /** Radio rows that follow one another form one group. */
  | (MenuItemBase & { type: 'radio'; checked: boolean; onSelect?: () => void })
  | (MenuItemBase & { type?: 'submenu'; items: MenuItem[] })
  | { type: 'separator' }
  | { type: 'label'; label: ReactNode }
  | { type?: undefined; separator: true }
  | { type?: undefined; heading: ReactNode };

type RadioMenuItem = Extract<MenuItem, { type: 'radio' }>;

/** The Radix parts both menus share: DropdownMenu and ContextMenu export the same set. */
export type MenuParts = Pick<
  typeof R,
  | 'Item'
  | 'CheckboxItem'
  | 'RadioGroup'
  | 'RadioItem'
  | 'ItemIndicator'
  | 'Separator'
  | 'Label'
  | 'Sub'
  | 'SubTrigger'
  | 'SubContent'
  | 'Portal'
>;

/** Radix' type-ahead reads the text of the row; give it the label alone when it is plain text. */
const textOf = (label: ReactNode) => (typeof label === 'string' ? label : undefined);

const itemClass = (danger?: boolean) => (danger ? 'ui-menu-item is-danger' : 'ui-menu-item');

function Body({ it }: { it: MenuItemBase }) {
  return (
    <>
      {it.icon != null && <span className="ui-menu-icon">{it.icon}</span>}
      <span className="ui-menu-label">{it.label}</span>
      {it.hint != null && it.hint !== false && <span className="ui-menu-hint">{it.hint}</span>}
      {it.shortcut && <Kbd keys={it.shortcut} className="ui-menu-kbd" />}
    </>
  );
}

/**
 * A checkbox or radio row. Without an icon the mark sits in the icon column, so labels stay
 * aligned; with one, the icon keeps its column and the mark goes to the right end.
 */
function Marked({ it, mark }: { it: MenuItemBase; mark: ReactNode }) {
  if (it.icon == null) {
    return (
      <>
        <span className="ui-menu-icon">{mark}</span>
        <Body it={it} />
      </>
    );
  }
  return (
    <>
      <Body it={it} />
      <span className="ui-menu-mark">{mark}</span>
    </>
  );
}

/** The rows of a menu, for any Radix menu family. Shared by `Menu` and `ContextMenu`. */
export function MenuItems({ items, parts: P }: { items: MenuItem[]; parts: MenuParts }) {
  const out: ReactNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    if (it.type === 'separator' || 'separator' in it) {
      out.push(<P.Separator key={i} className="ui-menu-sep" />);
    } else if (it.type === 'label' || 'heading' in it) {
      out.push(
        <P.Label key={i} className="ui-menu-heading">
          {'heading' in it ? it.heading : it.label}
        </P.Label>,
      );
    } else if (it.type === 'checkbox') {
      out.push(
        <P.CheckboxItem
          key={i}
          className={itemClass(it.danger)}
          disabled={it.disabled}
          checked={it.checked}
          onCheckedChange={it.onCheckedChange}
          onSelect={it.keepOpen ? (e) => e.preventDefault() : undefined}
          textValue={textOf(it.label)}
          title={it.title}
        >
          <Marked it={it} mark={<P.ItemIndicator className="ui-menu-check" />} />
        </P.CheckboxItem>,
      );
    } else if (it.type === 'radio') {
      // Consecutive radio rows become one group, so screen readers announce "1 of 3".
      const first = i;
      const group: RadioMenuItem[] = [];
      for (let next = items[i]; next?.type === 'radio'; next = items[++i]) group.push(next);
      i--;
      const checked = group.findIndex((r) => r.checked);
      out.push(
        <P.RadioGroup
          key={first}
          value={checked < 0 ? '' : String(checked)}
          onValueChange={(v) => group[Number(v)]?.onSelect?.()}
        >
          {group.map((r, n) => (
            <P.RadioItem
              key={n}
              value={String(n)}
              className={itemClass(r.danger)}
              disabled={r.disabled}
              textValue={textOf(r.label)}
              title={r.title}
            >
              <Marked it={r} mark={<P.ItemIndicator className="ui-menu-dot" />} />
            </P.RadioItem>
          ))}
        </P.RadioGroup>,
      );
    } else if ('items' in it) {
      out.push(
        <P.Sub key={i}>
          <P.SubTrigger
            className={itemClass(it.danger)}
            disabled={it.disabled}
            textValue={textOf(it.label)}
            title={it.title}
          >
            <span className="ui-menu-icon">{it.icon}</span>
            <span className="ui-menu-label">{it.label}</span>
            {it.hint != null && it.hint !== false && (
              <span className="ui-menu-hint">{it.hint}</span>
            )}
            <span className="ui-menu-chevron" aria-hidden="true">
              ›
            </span>
          </P.SubTrigger>
          <P.Portal container={portalContainer()}>
            <P.SubContent className="ui-menu" sideOffset={2} collisionPadding={8}>
              <MenuItems items={it.items} parts={P} />
            </P.SubContent>
          </P.Portal>
        </P.Sub>,
      );
    } else {
      out.push(
        <P.Item
          key={i}
          className={itemClass(it.danger)}
          disabled={it.disabled}
          onSelect={it.onSelect}
          textValue={textOf(it.label)}
          title={it.title}
        >
          <Body it={it} />
        </P.Item>,
      );
    }
  }
  return <>{out}</>;
}

/**
 * Drop-down menu on Radix: arrow keys, Enter, Escape, type-ahead and submenus (right arrow).
 * Focus goes back to the trigger when it closes, unless the chosen row already moved it somewhere
 * else (Radix leaves it there). The trigger must take a ref.
 */
export function Menu({
  trigger,
  items,
  align = 'start',
  side = 'bottom',
  label,
  open,
  onOpenChange,
  className,
}: {
  trigger: ReactElement;
  items: MenuItem[];
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Accessible name of the menu, when the trigger has no text. */
  label?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Extra class of the floating box (its width, say). */
  className?: string;
}) {
  return (
    <R.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <R.Trigger asChild>{trigger}</R.Trigger>
      <R.Portal container={portalContainer()}>
        <R.Content
          className={className ? `ui-menu ${className}` : 'ui-menu'}
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          aria-label={label}
          // Radix names the menu after its trigger with aria-labelledby, which wins over
          // aria-label: with a label of its own, drop that link so the label is the name.
          {...(label ? { 'aria-labelledby': undefined } : {})}
        >
          <MenuItems items={items} parts={R} />
        </R.Content>
      </R.Portal>
    </R.Root>
  );
}
