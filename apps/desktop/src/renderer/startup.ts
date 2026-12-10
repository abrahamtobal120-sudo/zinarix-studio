import { t } from './i18n';

export function showStartupStage(stage: 'settings' | 'workspace'): void {
  const progress = document.querySelector<HTMLProgressElement>('#startup-progress');
  const status = document.getElementById('startup-status');
  if (!progress || !status) return;
  progress.value = stage === 'settings' ? 40 : 75;
  status.textContent = t(stage === 'settings' ? 'startupSettings' : 'startupWorkspace');
}

export function finishStartup(): void {
  document.getElementById('startup-screen')?.remove();
  const root = document.querySelector('#root[data-starting]');
  root?.removeAttribute('data-starting');
  root?.removeAttribute('inert');
}
