import { render } from 'preact';
import '@fontsource/barlow-semi-condensed/latin-400.css';
import '@fontsource/barlow-semi-condensed/latin-500.css';
import '@fontsource/barlow-semi-condensed/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-700.css';
import './ui/theme.css';
import './i18n';
import { Root } from './ui/Root';
import { boot, changed, go, hub, state } from './ui/state';

if (import.meta.env.DEV) Object.assign(window, { dev: { state, hub, go, changed } });
boot();
render(<Root />, document.getElementById('app')!);
