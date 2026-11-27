import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { isStudioFile } from '../components/video/videoCommands';
import { getV as getVideo, openStudio } from '../components/video/videoStore';
import { t } from '../i18n';
import { api, openDropped } from '../store';

/** Drop a folder (or a file) anywhere in the window to open it. Capture phase so the editor
 *  does not swallow the drop as text. Own component: the "dragging" state re-renders only
 *  the overlay. */
export function DropOverlay() {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    // Images dropped on the chat's message box are attachments (Chat.tsx), not a folder to open.
    const onChatBox = (e: DragEvent) =>
      e.target instanceof Element &&
      Boolean(e.target.closest('.chat-input')) &&
      [...(e.dataTransfer?.items ?? [])].some(
        (i) => i.kind === 'file' && i.type.startsWith('image/'),
      );
    // Video Studio takes its own drops (media library, timeline).
    const onStudio = () => {
      const v = getVideo();
      return v.open && !v.minimized;
    };
    const hasFiles = (e: DragEvent) =>
      Boolean(e.dataTransfer?.types.includes('Files')) && !onChatBox(e) && !onStudio();
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      depth = 0;
      setDragging(false);
      const file = e.dataTransfer?.files[0];
      if (!file) return;
      const path = api().app.pathForFile(file);
      // A video, an audio file or a video project opens Video Studio.
      if (path && isStudioFile(path)) void openStudio(path);
      else if (path) void openDropped(path);
    };
    window.addEventListener('dragenter', enter, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('dragover', over, true);
    window.addEventListener('drop', drop, true);
    return () => {
      window.removeEventListener('dragenter', enter, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('drop', drop, true);
    };
  }, []);
  if (!dragging) return null;
  return (
    <div className="drop-overlay">
      <div className="drop-box">
        <div className="drop-icon">
          <Icon name="folder" size={30} />
        </div>
        {t('dropRelease')}
      </div>
    </div>
  );
}
