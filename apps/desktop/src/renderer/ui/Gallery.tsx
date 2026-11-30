// Redesign F1.4.11: a page with every component of ui/ in its variants and states. Opened as the
// internal tab ::gallery by the dev.gallery command; loaded with lazyNamed.
import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { ThemeId } from '../../shared/api';
import { Icon } from '../components/Icon';
import { t } from '../i18n';
import { applyTheme, getState } from '../store';
import {
  Badge,
  Button,
  Checkbox,
  CopyButton,
  ContextMenu,
  Dialog,
  DialogClose,
  DialogDescription,
  EmptyState,
  Field,
  IconButton,
  Input,
  Kbd,
  List,
  ListRow,
  Menu,
  Modal,
  Panel,
  PanelState,
  Popover,
  ProgressBar,
  SegmentedControl,
  Select,
  Skeleton,
  Spinner,
  SuccessCheck,
  Switch,
  Tabs,
  Textarea,
  Tooltip,
  pushToast,
} from '.';
import type { BadgeTone, ButtonVariant, MenuItem } from '.';

const VARIANTS: ButtonVariant[] = ['primary', 'secondary', 'ghost', 'danger'];
const TONES: BadgeTone[] = ['neutral', 'info', 'ok', 'warn', 'danger', 'accent'];
const THEMES: { value: ThemeId; label: string }[] = [
  { value: 'dark', label: t('darkTheme') },
  { value: 'light', label: t('lightTheme') },
  { value: 'hc-dark', label: t('themeHcDark') },
  { value: 'hc-light', label: t('themeHcLight') },
];

const page: CSSProperties = {
  height: '100%',
  overflow: 'auto',
  padding: 'var(--space-4)',
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--space-4)',
};
const row: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 'var(--space-2)',
};

/** One block of the page: the component names as heading, its samples below. */
function Section({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section aria-label={name} style={{ display: 'grid', gap: 'var(--space-2)' }}>
      <h2 style={{ margin: 0, fontSize: 'var(--text-md)' }}>{name}</h2>
      <div style={row}>{children}</div>
    </section>
  );
}

export function Gallery() {
  const [theme, setTheme] = useState<ThemeId>(() => getState().settings.theme);
  const [on, setOn] = useState(true);
  const [tab, setTab] = useState('1');
  const [picked, setPicked] = useState(1);
  const [modal, setModal] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [pop, setPop] = useState(false);

  // Previews the theme without saving it; leaving the page puts the saved one back.
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  useEffect(() => () => applyTheme(getState().settings.theme), []);

  const items: MenuItem[] = [
    {
      label: t('galAction'),
      icon: <Icon name="plus" size={14} />,
      shortcut: 'Ctrl+N',
      onSelect() {},
    },
    { type: 'checkbox', label: t('galOn'), checked: on, onCheckedChange: setOn },
    { separator: true },
    { label: t('galDisabled'), disabled: true, onSelect() {} },
    { label: t('close'), danger: true, onSelect() {} },
  ];

  return (
    <div className="ui-gallery" style={page}>
      <h1 style={{ margin: 0, fontSize: 'var(--text-xl)' }}>{t('galTitle')}</h1>
      <SegmentedControl
        label={t('galTheme')}
        options={THEMES}
        value={theme}
        onValueChange={setTheme}
      />

      <Section name="Button · IconButton">
        {VARIANTS.map((v) => (
          <Button key={v} variant={v}>
            {v}
          </Button>
        ))}
        <Button size="sm" start={<Icon name="plus" size={14} />}>
          {t('galAction')}
        </Button>
        <Button loading>{t('galLoading')}</Button>
        <Button disabled>{t('galDisabled')}</Button>
        <Button pressed={on} onClick={() => setOn(!on)}>
          {t('galOn')}
        </Button>
        <IconButton
          icon={<Icon name="search" size={14} />}
          label={t('galAction')}
          shortcut="Ctrl+F"
        />
        <IconButton icon={<Icon name="trash" size={14} />} label={t('close')} variant="danger" />
      </Section>

      <Section name="Field · Input · Textarea · Select">
        <Field label={t('galLabel')} hint={t('galHint')}>
          <Input placeholder={t('galPlaceholder')} />
        </Field>
        <Field label={t('galLabel')} error={t('galError')}>
          <Input defaultValue={t('galSample')} />
        </Field>
        <Field label={t('galDisabled')}>
          <Input disabled defaultValue={t('galSample')} />
        </Field>
        <Field label={t('galLabel')}>
          <Textarea rows={2} defaultValue={t('galSample')} />
        </Field>
        <Field label={t('galLabel')}>
          <Select
            options={[1, 2, 3].map((n) => ({ value: String(n), label: t('galOption', { n }) }))}
          />
        </Field>
      </Section>

      <Section name="Checkbox · Switch · SegmentedControl">
        <Checkbox label={t('galOn')} checked={on} onCheckedChange={setOn} />
        <Checkbox label={t('galDisabled')} disabled />
        <Switch label={t('galOn')} checked={on} onCheckedChange={setOn} />
        <Switch label={t('galDisabled')} disabled />
        <SegmentedControl
          size="sm"
          label={t('galLabel')}
          value={tab}
          onValueChange={setTab}
          options={['1', '2', '3'].map((v) => ({ value: v, label: t('galOption', { n: v }) }))}
        />
      </Section>

      <Section name="Tabs">
        <Tabs
          label={t('galLabel')}
          value={tab}
          onValueChange={setTab}
          closeLabel={t('close')}
          items={['1', '2', '3'].map((v) => ({
            value: v,
            label: t('galOption', { n: v }),
            closable: true,
            dirty: v === '2',
            content: <p>{t('galSample')}</p>,
          }))}
        />
      </Section>

      <Section name="Tooltip · Menu · ContextMenu · Popover">
        <Tooltip content={t('galHint')} shortcut="Ctrl+K">
          <Button>{t('galHint')}</Button>
        </Tooltip>
        <Menu label={t('galMenu')} items={items} trigger={<Button>{t('galMenu')}</Button>} />
        <ContextMenu label={t('galMenu')} items={items}>
          <div style={{ padding: 'var(--space-3)', border: '1px dashed var(--border)' }}>
            {t('galContext')}
          </div>
        </ContextMenu>
        <Popover
          open={pop}
          onOpenChange={setPop}
          label="Popover"
          trigger={<Button>Popover</Button>}
        >
          <div style={{ display: 'grid', gap: 'var(--space-2)', padding: 'var(--space-3)' }}>
            <p style={{ margin: 0 }}>{t('galSample')}</p>
            <Button onClick={() => setPop(false)}>{t('close')}</Button>
          </div>
        </Popover>
      </Section>

      <Section name="Modal · Dialog · Toast">
        <Button onClick={() => setModal(true)}>Modal</Button>
        <Button onClick={() => setDialog(true)}>Dialog</Button>
        <Button onClick={() => pushToast(t('galSample'), { kind: 'ok' })}>Toast</Button>
        {modal && (
          <Modal
            title={t('galTitle')}
            description={t('galHint')}
            onClose={() => setModal(false)}
            footer={<Button onClick={() => setModal(false)}>{t('close')}</Button>}
          >
            <p>{t('galSample')}</p>
          </Modal>
        )}
        {dialog && (
          <Dialog title={t('galTitle')} onClose={() => setDialog(false)}>
            <DialogDescription>{t('galSample')}</DialogDescription>
            <DialogClose asChild>
              <Button>{t('close')}</Button>
            </DialogClose>
          </Dialog>
        )}
      </Section>

      <Section name="Badge · Kbd · Spinner · ProgressBar · Skeleton">
        {TONES.map((tone) => (
          <Badge key={tone} tone={tone} icon={<Icon name="check" size={12} />}>
            {tone}
          </Badge>
        ))}
        <Kbd keys="Ctrl+Shift+P" />
        <Spinner size="sm" />
        <Spinner label={t('galLoading')} />
        <Spinner size="lg" />
        <div style={{ width: 160, display: 'grid', gap: 'var(--space-2)' }}>
          <ProgressBar value={0.6} label={t('galLoading')} />
          <ProgressBar value={null} label={t('galLoading')} size="sm" />
          <Skeleton lines={2} />
        </div>
      </Section>

      <Section name="CopyButton · SuccessCheck">
        <CopyButton text={t('galHint')} />
        <CopyButton text={t('galHint')} showLabel />
        <SuccessCheck size={20} />
      </Section>

      <Section name="List · ListRow">
        <div style={{ width: 320 }}>
          <List aria-label={t('galLabel')}>
            {[1, 2, 3].map((n) => (
              <ListRow
                key={n}
                icon={<Icon name={n === 1 ? 'folder' : 'file'} size={14} />}
                title={t('galOption', { n })}
                subtitle={t('galHint')}
                meta={n}
                depth={n === 1 ? 0 : 1}
                selected={picked === n}
                disabled={n === 3}
                onPress={() => setPicked(n)}
                actions={
                  <IconButton
                    size="sm"
                    variant="ghost"
                    icon={<Icon name="x" size={12} />}
                    label={t('close')}
                  />
                }
              />
            ))}
          </List>
        </div>
      </Section>

      <Section name="Panel · PanelState · EmptyState">
        {(['loading', 'empty', 'error'] as const).map((kind) => (
          <div key={kind} style={{ width: 260, height: 240 }}>
            <Panel title={kind}>
              {kind === 'loading' ? (
                <PanelState kind="loading" />
              ) : kind === 'empty' ? (
                <PanelState
                  kind="empty"
                  icon={<Icon name="star" />}
                  title={t('galEmpty')}
                  action={<Button size="sm">{t('galAction')}</Button>}
                />
              ) : (
                <PanelState
                  kind="error"
                  message={t('galError')}
                  detail="Error: ENOENT"
                  onRetry={() => {}}
                />
              )}
            </Panel>
          </div>
        ))}
        <EmptyState icon={<Icon name="folder" />} title={t('galEmpty')} hint={t('galHint')} />
      </Section>
    </div>
  );
}
