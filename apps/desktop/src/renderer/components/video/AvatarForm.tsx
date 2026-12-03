import { useEffect, useState } from 'react';
import {
  AVATAR_ASPECTS,
  AVATAR_INFO,
  AVATAR_LOOKS,
  AVATAR_PROVIDERS,
  avatarCostText,
  avatarIssue,
} from '../../../shared/videoAvatar';
import type {
  AvatarAspect,
  AvatarLook,
  AvatarProvider,
  AvatarRequest,
  AvatarStatus,
} from '../../../shared/videoAvatar';
import { api } from '../../store';
import { Spinner } from '../../ui';
import { tg, type GenKey } from './generateStrings';
import { addToTimeline, importPaths, useV } from './videoStore';

/**
 * Fase 4D (plan de funciones): the Avatar tab of the Generate panel. A drawn character made on
 * this PC (free), or a photo of the library that talks with HeyGen / D-ID (the user's key).
 */
export function AvatarForm({ busy, onBusy }: { busy: boolean; onBusy: (b: boolean) => void }) {
  const media = useV((s) => s.project.media);
  const [status, setStatus] = useState<AvatarStatus[]>([]);
  const [provider, setProvider] = useState<AvatarProvider>('local');
  const [text, setText] = useState('');
  const [useAudio, setUseAudio] = useState(false);
  const [audioId, setAudioId] = useState('');
  const [photoId, setPhotoId] = useState('');
  const [look, setLook] = useState<AvatarLook>('sol');
  const [aspect, setAspect] = useState<AvatarAspect>('16:9');
  const [serviceVoice, setServiceVoice] = useState('');
  const [key, setKey] = useState('');
  const [toTimeline, setToTimeline] = useState(true);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [stage, setStage] = useState<{ stage: string; percent?: number } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const refresh = () =>
    void api()
      .avatar.status()
      .then(setStatus)
      .catch(() => setStatus([]));
  useEffect(refresh, []);
  useEffect(
    () =>
      api().on((ev) => {
        if (ev.type === 'avatar' && ev.requestId === requestId)
          setStage({
            stage: ev.stage,
            ...(ev.percent !== undefined ? { percent: ev.percent } : {}),
          });
      }),
    [requestId],
  );

  const audios = media.filter((m) => m.kind === 'audio' || (m.kind === 'video' && m.hasAudio));
  const photos = media.filter((m) => m.kind === 'image' && /\.(jpe?g|png)$/i.test(m.path));
  const audio = audios.find((m) => m.id === audioId) ?? audios[0];
  const photo = photos.find((m) => m.id === photoId) ?? photos[0];
  const info = AVATAR_INFO[provider];
  const st = status.find((s) => s.provider === provider);
  const service = provider !== 'local' ? (provider === 'heygen' ? 'HeyGen' : 'D-ID') : '';

  const req: AvatarRequest = {
    provider,
    ...(useAudio ? (audio ? { audioPath: audio.path } : {}) : { text }),
    ...(info.needsImage && photo ? { imagePath: photo.path } : {}),
    ...(provider !== 'local' && !useAudio && serviceVoice.trim()
      ? { voice: serviceVoice.trim() }
      : {}),
    aspect,
    ...(provider === 'local' ? { look } : {}),
  };
  const issue = avatarIssue(req, st);

  async function run() {
    if (issue || requestId) return;
    const id = `avatar-${Date.now().toString(36)}`;
    setRequestId(id);
    onBusy(true);
    setStage({ stage: provider === 'local' && !useAudio ? 'voice' : 'sending' });
    setMessage(null);
    setWarnings([]);
    try {
      const r = await api().avatar.generate(id, req);
      setWarnings(r.warnings);
      const items = await importPaths([r.path]);
      if (toTimeline) for (const item of items) addToTimeline(item);
      setMessage({ ok: true, text: tg('avDone', { s: r.seconds.toFixed(1) }) });
    } catch (e) {
      const err = (e as Error).message.replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        '',
      );
      setMessage({ ok: false, text: tg('failed', { err }) });
    } finally {
      setRequestId(null);
      setStage(null);
      onBusy(false);
    }
  }

  async function saveKey(value: string | null) {
    if (provider === 'local') return;
    await api().avatar.setKey(provider, value);
    setKey('');
    setMessage(value ? { ok: true, text: tg('avKeySaved') } : null);
    refresh();
  }

  const stageText = stage
    ? tg(`avStage_${stage.stage}` as GenKey, {
        p: stage.percent !== undefined ? `${stage.percent} %` : '',
      })
    : '';

  return (
    <>
      <label className="vs-gen-field">
        <span>{tg('avProvider')}</span>
        <select
          value={provider}
          disabled={busy}
          onChange={(e) => {
            setProvider(e.target.value as AvatarProvider);
            setMessage(null);
          }}
        >
          {AVATAR_PROVIDERS.map((p) => (
            <option key={p} value={p}>
              {AVATAR_INFO[p].label}
            </option>
          ))}
        </select>
      </label>
      <p className="vs-gen-note">{info.note}</p>

      {info.needsKey && (
        <div className="vs-gen-row vs-av-key">
          <label className="vs-gen-field">
            <span>{tg('avKey', { name: service })}</span>
            <input
              type="password"
              autoComplete="off"
              value={key}
              placeholder={st?.ready ? '••••••••' : tg('avKeyPh')}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <button disabled={!key.trim() || busy} onClick={() => void saveKey(key)}>
            {tg('avKeySave')}
          </button>
          {st?.ready && (
            <button disabled={busy} onClick={() => void saveKey(null)}>
              {tg('avKeyRemove')}
            </button>
          )}
          {info.keyUrl && (
            <a href={info.keyUrl} target="_blank" rel="noreferrer">
              {tg('avKeyGet')}
            </a>
          )}
        </div>
      )}

      {info.needsImage && (
        <label className="vs-gen-field">
          <span>{tg('avPhoto')}</span>
          {photos.length ? (
            <select value={photo?.id} onChange={(e) => setPhotoId(e.target.value)}>
              {photos.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          ) : (
            <em className="vs-dim">{tg('avNoPhoto')}</em>
          )}
        </label>
      )}

      <fieldset className="vs-av-voice" disabled={busy}>
        <legend>{tg('avVoiceFrom')}</legend>
        <label className="vs-gen-check">
          <input type="radio" checked={!useAudio} onChange={() => setUseAudio(false)} />
          {tg('avVoiceText')}
        </label>
        <label className="vs-gen-check">
          <input type="radio" checked={useAudio} onChange={() => setUseAudio(true)} />
          {tg('avVoiceAudio')}
        </label>
      </fieldset>

      {useAudio ? (
        <label className="vs-gen-field">
          <span>{tg('avAudio')}</span>
          {audios.length ? (
            <select value={audio?.id} onChange={(e) => setAudioId(e.target.value)}>
              {audios.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          ) : (
            <em className="vs-dim">{tg('avNoAudio')}</em>
          )}
        </label>
      ) : (
        <>
          <label className="vs-gen-field">
            <span>{tg('avSay')}</span>
            <textarea
              rows={4}
              value={text}
              placeholder={tg('avSayPh')}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void run();
              }}
            />
          </label>
          {provider !== 'local' && (
            <label className="vs-gen-field">
              <span>{tg('avServiceVoice')}</span>
              <input
                value={serviceVoice}
                placeholder={tg('avServiceVoicePh')}
                onChange={(e) => setServiceVoice(e.target.value)}
              />
            </label>
          )}
        </>
      )}

      <div className="vs-gen-row">
        <label className="vs-gen-field">
          <span>{tg('aspect')}</span>
          <select value={aspect} onChange={(e) => setAspect(e.target.value as AvatarAspect)}>
            {AVATAR_ASPECTS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        {provider === 'local' && (
          <label className="vs-gen-field">
            <span>{tg('avLook')}</span>
            <select value={look} onChange={(e) => setLook(e.target.value as AvatarLook)}>
              {AVATAR_LOOKS.map((l) => (
                <option key={l} value={l}>
                  {tg(`avLook_${l}` as GenKey)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label className="vs-gen-check">
        <input
          type="checkbox"
          checked={toTimeline}
          onChange={(e) => setToTimeline(e.target.checked)}
        />
        {tg('addToTimeline')}
      </label>

      <p className="vs-gen-cost" title={info.source}>
        {avatarCostText(provider)}
      </p>
      {issue && (text.trim() || useAudio || provider !== 'local') && (
        <p className="vs-gen-warn">{issue}</p>
      )}

      <div className="vs-gen-actions">
        {requestId ? (
          <>
            <span className="vs-importing">
              <Spinner size="sm" /> {stageText}
            </span>
            <button onClick={() => void api().avatar.abort(requestId)}>{tg('cancel')}</button>
          </>
        ) : (
          <button className="primary" disabled={!!issue} onClick={() => void run()}>
            {tg('avGenerate')}
          </button>
        )}
      </div>
      {message && <p className={message.ok ? 'vs-gen-ok' : 'vs-gen-warn'}>{message.text}</p>}
      {warnings.map((w) => (
        <p key={w} className="vs-gen-note">
          {w}
        </p>
      ))}
    </>
  );
}
