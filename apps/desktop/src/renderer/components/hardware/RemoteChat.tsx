import { useEffect, useRef, useState } from 'react';
import { netPort } from '../../../shared/platformio';
import { api } from '../../store';
import { Button, Field, Input } from '../../ui';
import { th } from './hardwareStrings';

const defaultAddress = 'esp32.gmajlebtora.com.mx';
const addressPreference = 'zs.hw.chatAddress';
const portPreference = 'zs.hw.chatPort';
const cloudDestination = 'esp32-https';

export function RemoteChat() {
  const [address, setAddress] = useState(
    () => localStorage.getItem(addressPreference) || defaultAddress,
  );
  const [tcpPort, setTcpPort] = useState(() => localStorage.getItem(portPreference) || '23');
  const [cloud, setCloud] = useState(true);
  const [code, setCode] = useState('');
  const [connected, setConnected] = useState(false);
  const [pending, setPending] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<{ from: 'otaChatYou' | 'otaChatBoard'; text: string }[]>(
    [],
  );
  const active = useRef<string | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const chatAddress = address.trim() || defaultAddress;
  const destination = cloud ? cloudDestination : `socket://${chatAddress}:${tcpPort.trim()}`;
  const validDestination = cloud
    ? !code.trim() || /^[a-f0-9]{64}$/.test(code.trim())
    : !!netPort(destination);

  useEffect(() => {
    const unsubscribe = api().on((ev) => {
      if (ev.type !== 'pio') return;
      const e = ev.event;
      if (e.kind === 'serial-data' && e.port === active.current) {
        setMessages((previous) => {
          const last = previous.at(-1);
          if (last?.from === 'otaChatBoard') {
            return [
              ...previous.slice(0, -1),
              { ...last, text: (last.text + e.chunk).slice(-8192) },
            ];
          }
          return [...previous, { from: 'otaChatBoard' as const, text: e.chunk.slice(-8192) }].slice(
            -100,
          );
        });
      }
      if (e.kind === 'serial-state' && !e.open && e.port === active.current) {
        active.current = null;
        setConnected(false);
        if (e.error) setError(e.error);
      }
    });
    return () => {
      unsubscribe();
      const port = active.current;
      active.current = null;
      if (port && port !== cloudDestination)
        void api()
          .pio.serialClose(port)
          .catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);

  const connect = async () => {
    if (active.current || !validDestination) return;
    active.current = destination;
    setPending(true);
    setError('');
    setMessages([]);
    try {
      if (cloud) await api().pio.espChatConnect(code.trim() || undefined);
      else await api().pio.serialOpen(destination, 115200);
      if (active.current === destination) {
        if (cloud) setCode('');
        else {
          localStorage.setItem(addressPreference, chatAddress);
          localStorage.setItem(portPreference, tcpPort.trim());
        }
        setConnected(true);
      } else if (!cloud) await api().pio.serialClose(destination);
    } catch (e) {
      active.current = null;
      setError(String((e as Error).message));
    } finally {
      setPending(false);
    }
  };

  const disconnect = async () => {
    if (!active.current) return;
    setPending(true);
    try {
      if (active.current !== cloudDestination) await api().pio.serialClose(active.current);
      active.current = null;
      setConnected(false);
    } catch (e) {
      setError(String((e as Error).message));
    } finally {
      setPending(false);
    }
  };

  const send = async () => {
    const text = draft.trim();
    if (!active.current || !text || sending) return;
    setSending(true);
    setError('');
    setMessages((previous) => [...previous, { from: 'otaChatYou' as const, text }].slice(-100));
    try {
      if (active.current === cloudDestination) {
        const reply = await api().pio.espChatSend(text);
        if (active.current === cloudDestination) {
          setMessages((previous) =>
            [...previous, { from: 'otaChatBoard' as const, text: reply }].slice(-100),
          );
        }
      } else await api().pio.serialWrite(active.current, `${text}\n`);
      setDraft('');
    } catch (e) {
      setError(String((e as Error).message));
    } finally {
      setSending(false);
    }
  };

  return (
    <details>
      <summary>{th('otaChat')}</summary>
      <Field className="hw-field col" label={th('espChatMode')}>
        <select
          value={cloud ? 'cloud' : 'local'}
          disabled={pending || connected}
          onChange={(event) => {
            setCloud(event.target.value === 'cloud');
            setError('');
          }}
        >
          <option value="cloud">{th('espChatCloud')}</option>
          <option value="local">{th('espChatLocal')}</option>
        </select>
      </Field>
      <p className="hw-hint">{th(cloud ? 'espChatHint' : 'otaChatHint')}</p>
      {cloud ? (
        <Field className="hw-field col" label={th('espChatCode')}>
          <Input
            type="password"
            autoComplete="off"
            placeholder={th('espChatSaved')}
            value={code}
            disabled={pending || connected}
            onChange={(event) => setCode(event.target.value)}
            maxLength={64}
          />
        </Field>
      ) : (
        <>
          <Field className="hw-field col" label={th('otaAddress')}>
            <Input
              value={address}
              placeholder={defaultAddress}
              disabled={pending || connected}
              onChange={(event) => setAddress(event.target.value)}
              maxLength={180}
            />
          </Field>
          <Field className="hw-field col" label={th('otaChatPort')}>
            <Input
              value={tcpPort}
              disabled={pending || connected}
              inputMode="numeric"
              onChange={(event) => setTcpPort(event.target.value)}
              maxLength={5}
            />
          </Field>
        </>
      )}
      <div className="hw-row-btns">
        {connected ? (
          <Button size="sm" disabled={pending || sending} onClick={() => void disconnect()}>
            {th('close')}
          </Button>
        ) : (
          <Button
            size="sm"
            loading={pending}
            disabled={!validDestination}
            onClick={() => void connect()}
          >
            {th('open')}
          </Button>
        )}
      </div>
      {error && (
        <p className="hw-hint hw-bad" role="alert">
          {error}
        </p>
      )}
      <div className="hw-serial hw-remote-chat" role="log" aria-label={th('otaChat')} ref={log}>
        {messages.map((message, index) => (
          <div key={index}>
            <strong>{th(message.from)}</strong> {message.text}
          </div>
        ))}
        {!messages.length && (
          <span className="hw-dim">{th(connected ? 'monitorEmpty' : 'monitorClosed')}</span>
        )}
      </div>
      <form
        className="hw-send"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <Input
          className="hw-sendinput"
          aria-label={th('sendPh')}
          placeholder={th('sendPh')}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={cloud ? 64 : 512}
          disabled={!connected || pending || sending}
        />
        <Button
          type="submit"
          size="sm"
          disabled={!connected || pending || sending || !draft.trim()}
        >
          {th('send')}
        </Button>
      </form>
    </details>
  );
}
