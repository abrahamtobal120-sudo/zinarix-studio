import { StrictMode } from 'react';
// F7.4.4: React's profiling build, so the zones' <Profiler> report renders to the developer
// panel (the production build never calls onRender). Same API as react-dom/client.
import { createRoot } from 'react-dom/profiling';
import './monaco';
import './ui/tokens.css';
import './ui/motion.css';
import './styles';
import { readSystem } from './a11yPrefs';
import { App } from './App';
import { ErrorBoundary, reportError } from './components/ErrorBoundary';
import { installFocusUnobscured } from './focusUnobscured';
import { interfaceLanguage } from './i18n';
import { finishStartup, showStartupStage } from './startup';
import { TooltipProvider } from './ui/Tooltip';

// index.html says "es"; the page takes the language the UI is actually shown in.
document.documentElement.lang = interfaceLanguage;
showStartupStage('settings');

// Until the preferences arrive (loadPrefs), reduced motion follows the system: the stylesheets only
// read data-motion (F5.1.3), so without this a system that asks for less motion would get the full
// animations of the first paint.
document.documentElement.dataset.motion ??= readSystem().reducedMotion ? 'reduce' : 'full';

// Errors outside React's render (event handlers, promises) leave a trace in the log file.
window.addEventListener('error', (e) => reportError('window', e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => reportError('promise', e.reason));

// Toasts, banners and the help button step aside while the keyboard focus is under them (F6.1.1).
installFocusUnobscured(document);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="app" root onError={finishStartup}>
      <TooltipProvider delayDuration={400} skipDelayDuration={150}>
        <App />
      </TooltipProvider>
    </ErrorBoundary>
  </StrictMode>,
);
