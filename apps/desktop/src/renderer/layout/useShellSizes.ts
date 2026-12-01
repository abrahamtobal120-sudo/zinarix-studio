import { useEffect, useRef, useState } from 'react';
import {
  CENTER_MIN,
  PANEL_MIN,
  defaultSideWidth,
  initialChatWidth,
  panelSideWidth,
  shellSizes,
  type ShellSizes,
} from '../../shared/layout';
import { setState } from '../store';
import { getLayout, setLayoutSize } from './layoutStore';

/** Which areas take a column; the rest of what decides the sizes is read here. */
export interface ShellAreas {
  side: boolean;
  chat: boolean;
  chatSplit: boolean;
  chatList: boolean;
  zen: boolean;
}

export interface ShellSizing extends ShellSizes {
  /** Separators: `start*` syncs the dragged size with the one shown, `drag*` adds a move. */
  startSide: () => void;
  dragSide: (d: number) => void;
  startChat: () => void;
  dragChat: (d: number) => void;
  startPanel: () => void;
  dragPanel: (d: number) => void;
  startPanelSide: () => void;
  dragPanelSide: (d: number) => void;
}

/**
 * Rediseño F3.1.2: the window size, the dragged sizes of the side bar, chat and bottom panel,
 * and what is shown of each (shellSizes in shared/layout.ts).
 */
export function useShellSizes(areas: ShellAreas): ShellSizing {
  const { chatSplit, chatList } = areas;
  // The width the user last dragged the side bar to; otherwise a fifth of the window.
  const [sideW, setSideW] = useState(
    () => getLayout().sizes.side || defaultSideWidth(window.innerWidth),
  );
  // The width the user last dragged the chat to; otherwise about a third of the window.
  const [chatW, setChatW] = useState(() =>
    initialChatWidth(getLayout().sizes.chat, window.innerWidth),
  );
  // The height the user last dragged the bottom panel to.
  const [panelH, setPanelH] = useState(() => getLayout().sizes.panel ?? 260);
  const [panelSideW, setPanelSideW] = useState(() => getLayout().sizes.panelSide);
  const [winW, setWinW] = useState(window.innerWidth);
  const [winH, setWinH] = useState(window.innerHeight);
  const sizes = shellSizes({ winW, winH, sideW, chatW, panelH, panelSideW, ...areas });

  // Read by the drag handlers, which keep the closure of the render where the drag began.
  const limits = useRef(sizes);
  limits.current = sizes;

  // When the window shrinks so far that the editor would drop under CENTER_MIN, the list
  // of chats closes (the conversation stays). Only on resize: opening the list on a narrow
  // window is the user's choice.
  const layout = useRef({ center: 0, chatList: false, chatShown: false });
  layout.current = { center: sizes.centerW, chatList: Boolean(chatList), chatShown: areas.chat };
  const prevWinW = useRef(winW);
  useEffect(() => {
    const shrank = winW < prevWinW.current;
    prevWinW.current = winW;
    const l = layout.current;
    if (shrank && l.chatShown && l.chatList && l.center < CENTER_MIN) setState({ chatList: false });
  }, [winW]);

  useEffect(() => {
    // One layout pass per frame while the window is being resized.
    let frame = 0;
    const onResize = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setWinW(window.innerWidth);
        setWinH(window.innerHeight);
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(frame);
    };
  }, []);

  // Two chats side by side need room: widen the panel (the user can still drag it).
  useEffect(() => {
    if (chatSplit) setChatW((w) => Math.max(w, Math.min(760, window.innerWidth * 0.55)));
  }, [chatSplit]);

  // The list of open chats takes room from the conversation: widen the panel for it.
  useEffect(() => {
    if (chatList) setChatW((w) => Math.max(w, Math.min(600, window.innerWidth * 0.45)));
  }, [chatList]);

  // Separators. A drag starts from the size actually shown (it can be smaller than the stored
  // one on a narrow window), then each move adds its delta to the latest size; the result is
  // clamped to what can actually be shown (so dragging past the limit leaves no dead zone on
  // the way back) and remembered for the next launch.
  const dragSide = (d: number) =>
    setSideW((w) => {
      const next = Math.min(limits.current.sideHi, Math.max(160, w + d));
      setLayoutSize('side', next);
      return next;
    });
  const dragChat = (d: number) =>
    setChatW((w) => {
      const { chatLo, chatHi } = limits.current;
      const next = Math.min(chatHi, Math.max(chatLo, w - d));
      setLayoutSize('chat', next);
      return next;
    });
  const dragPanel = (d: number) =>
    setPanelH((h) => {
      const next = Math.min(sizes.panelMax, Math.max(PANEL_MIN, h - d));
      setLayoutSize('panel', next);
      return next;
    });
  // The panel at the right of the editor grows when its separator moves left.
  const dragPanelSide = (d: number) =>
    setPanelSideW((w) => {
      const next = panelSideWidth((w ?? sizes.panelSideShown) - d, limits.current.centerW);
      setLayoutSize('panelSide', next);
      return next;
    });

  return {
    ...sizes,
    startSide: () => setSideW(sizes.sideShown),
    dragSide,
    startChat: () => setChatW(sizes.chatShownW),
    dragChat,
    startPanel: () => setPanelH(sizes.panelShownH),
    dragPanel,
    startPanelSide: () => setPanelSideW(sizes.panelSideShown),
    dragPanelSide,
  };
}
