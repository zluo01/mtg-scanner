/* @refresh reload */
import { render } from 'solid-js/web';
import { App } from './App';
import { registerServiceWorker } from './lib/sw-register';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');
// A reload starts at the top of the page (Phase 6, decision 21). Left at 'auto', the browser puts the old
// scroll position back whenever the library arrives before it stops trying. Set before the first render,
// so that it holds before the page can be tall enough to scroll.
history.scrollRestoration = 'manual';
render(() => <App />, root);
registerServiceWorker();
