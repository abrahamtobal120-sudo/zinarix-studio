import { useRovingGroup } from '../../a11y';
import { useCallback, useEffect, useState } from 'react';
import { upscaleIssue, type UpscaleFactor, type UpscaleStatus } from '../../../shared/upscale';
import { api, toast } from '../../store';
import { Button, Checkbox, ProgressBar } from '../../ui';
import { ti } from './imageStrings';

/**
 * Fase 1B: "Mejorar resolución ×2 / ×4": Real-ESRGAN on this PC (free, offline; the weights
 * ship with the app or are downloaded once), or Real-ESRGAN x4plus on Replicate.
 */
export function UpscalePanel({
  disabled,
  outW,
  outH,
  progress,
  onRun,
  onCancel,
}: {
  disabled: boolean;
  outW: number;
  outH: number;
  /** While an upscale runs: the share done (null = waiting on the cloud). */
  progress: { share: number | null } | null;
  onRun: (k: UpscaleFactor, engine: 'local' | 'cloud', faces: boolean) => void;
  onCancel: () => void;
}) {
  const engineKeys = useRovingGroup('radio');
  const [status, setStatus] = useState<UpscaleStatus | null>(null);
  const [cloud, setCloud] = useState(false);
  const [engine, setEngine] = useState<'local' | 'cloud'>('local');
  const [faces, setFaces] = useState(false);
  const [dl, setDl] = useState<{ got: number; total: number } | null>(null);
  const refresh = useCallback(() => {
    void api()
      .photo.upscaleStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
    void api()
      .photo.cloudConnected()
      .then(setCloud)
      .catch(() => setCloud(false));
  }, []);
  useEffect(() => {
    refresh();
    return api().on((ev) => {
      if (ev.type !== 'photo:progress' || ev.requestId) return;
      if (ev.error) {
        setDl(null);
        toast(ti('upFailed', { err: ev.error }));
      } else if (ev.finished) {
        setDl(null);
        toast(ti('bgDownloaded'));
        refresh();
      } else setDl({ got: ev.done, total: ev.total });
    });
  }, [refresh]);

  const local = engine === 'local';
  const ready = local ? !!status?.ready : cloud;
  return (
    <section className="ie-up">
      <h4>{ti('up')}</h4>
      <p className="ie-hint">{ti('upHint')}</p>
      <div className="ie-row ie-wrap" role="radiogroup" {...engineKeys} aria-label={ti('up')}>
        {(['local', 'cloud'] as const).map((e) => (
          <Button
            key={e}
            size="sm"
            role="radio"
            aria-checked={engine === e}
            variant={engine === e ? 'primary' : 'secondary'}
            title={ti(e === 'local' ? 'upLocalHint' : 'upCloudHint')}
            onClick={() => setEngine(e)}
          >
            {ti(e === 'local' ? 'upLocal' : 'upCloud')}
          </Button>
        ))}
      </div>
      {local && status && !status.available && <p className="ie-hint">{ti('upUnavailable')}</p>}
      {local && status?.available && !status.ready && (
        <div className="ie-row ie-wrap">
          {dl ? (
            <>
              <ProgressBar
                className="ie-progress"
                value={dl.total ? dl.got / dl.total : null}
                label={ti('bgDownloading', { pct: Math.floor((dl.got / dl.total) * 100) })}
              />
              <Button size="sm" onClick={() => void api().photo.cancelDownload()}>
                {ti('cancel')}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              onClick={() => {
                setDl({ got: 0, total: status.bytes });
                void api().photo.upscaleDownload();
              }}
            >
              {ti('upDownload', { mb: (status.bytes / 1e6).toFixed(1) })}
            </Button>
          )}
        </div>
      )}
      {!local && !cloud && <p className="ie-hint">{ti('cloudNeedsKey')}</p>}
      {!local && cloud && (
        <Checkbox
          className="ie-check"
          label={ti('upFaces')}
          checked={faces}
          onChange={(e) => setFaces(e.target.checked)}
        />
      )}
      <div className="ie-row ie-wrap">
        {([2, 4] as const).map((k) => {
          const issue = upscaleIssue(outW, outH, k);
          return (
            <Button
              key={k}
              size="sm"
              variant={k === 2 ? 'primary' : 'secondary'}
              disabled={disabled || !ready || !!progress || !!issue}
              title={issue ?? ti('upRunHint', { k, w: outW * k, h: outH * k })}
              onClick={() => onRun(k, engine, faces)}
            >
              {ti('upRun', { k })}
            </Button>
          );
        })}
      </div>
      {progress && (
        <div className="ie-row ie-wrap">
          <ProgressBar
            className="ie-progress"
            value={progress.share}
            label={
              progress.share === null
                ? ti('cloudWaiting')
                : ti('upWorking', { pct: Math.floor(progress.share * 100) })
            }
          />
          <span className="viewer-dim">
            {progress.share === null
              ? ti('cloudWaiting')
              : ti('upWorking', { pct: Math.floor(progress.share * 100) })}
          </span>
          <Button size="sm" onClick={onCancel}>
            {ti('cancel')}
          </Button>
        </div>
      )}
    </section>
  );
}
