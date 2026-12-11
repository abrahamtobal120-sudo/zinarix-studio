import { confirmDialog } from './confirm';
import { interfaceLanguage, setLang, t } from './i18n';
import { dirtyCount, toast } from './store';

export async function changeLanguage(next: string, refresh = false): Promise<void> {
  if (next === interfaceLanguage && !refresh) return;
  const n = dirtyCount();
  if (n && !(await confirmDialog(t('languageUnsaved', { n }), { danger: true }))) return;
  try {
    setLang(next);
    location.reload();
  } catch (error) {
    toast(String(error));
  }
}
