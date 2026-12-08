import '@fontsource/krona-one/400.css';
import '@fontsource/ibm-plex-sans-condensed/400.css';
import '@fontsource/ibm-plex-sans-condensed/500.css';
import '@fontsource/ibm-plex-sans-condensed/600.css';
import './ui/theme.css';
import './ui/game.css';
import { App } from './app';
import { bindUiScale } from './core/device';
import { bindFullscreenKey } from './core/fullscreen';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLElement;
bindUiScale();
bindFullscreenKey();
const app = new App(canvas, ui);
const boot = document.getElementById('boot');
app.boot().then(() => boot?.remove()).catch((e: unknown) => {
  boot?.remove();
  console.error(e);
  ui.textContent = '';
  const p = document.createElement('p');
  p.className = 'on-picture';
  p.style.cssText = 'position:absolute;inset:auto 0 40% 0;text-align:center;color:var(--ink)';
  p.textContent = 'Something went wrong while loading. Reload the page to try again.';
  ui.appendChild(p);
});
