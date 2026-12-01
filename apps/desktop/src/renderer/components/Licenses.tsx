import gplText from '../../../build/ffmpeg/COPYING.GPLv3.txt?raw';
import ffmpegSource from '../../../build/ffmpeg/FFMPEG-SOURCE.txt?raw';
import { t } from '../i18n';
import { setState } from '../store';
import { Modal } from '../ui/Modal';
import { ThirdPartyNotices } from './ThirdPartyNotices';

const pre = {
  whiteSpace: 'pre-wrap',
  fontSize: 'var(--text-sm)',
  maxHeight: '40vh',
  overflow: 'auto',
} as const;

/** Ayuda → Acerca de → Licencias: Zinarix (GPL-3.0-or-later) and the third-party parts it ships. */
export function Licenses() {
  return (
    <Modal
      size="lg"
      className="licenses"
      title={t('licensesTitle')}
      onClose={() => setState({ modal: null })}
    >
      <p>{t('licensesApp')}</p>
      <h3>FFmpeg / FFprobe</h3>
      <p>{t('licensesFfmpeg')}</p>
      <details open>
        <summary>{t('licensesFfmpegSource')}</summary>
        {/* A long text that scrolls: a Tab stop, so the keyboard can scroll it (WCAG 2.1.1). */}
        <pre style={pre} tabIndex={0} aria-label={t('licensesFfmpegSource')}>
          {ffmpegSource}
        </pre>
      </details>
      <details>
        <summary>{t('licensesGpl')}</summary>
        <pre style={pre} tabIndex={0} aria-label={t('licensesGpl')}>
          {gplText}
        </pre>
      </details>
      <ThirdPartyNotices />
    </Modal>
  );
}
