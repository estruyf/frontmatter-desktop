// Starts the interface in the window.

import { createRoot } from 'react-dom/client';
import { App } from '../src/ui/App';
import { Feedback } from '../src/ui/Feedback';
import { UpdateNews } from '../src/ui/Updates';
import '../src/ui/styles.css';

// The window has no title bar of its own: the header of the page is it. See `desktop/main.ts`.
document.documentElement.classList.toggle('titlebar', / Electron\//.test(navigator.userAgent));

const root = document.getElementById('root')!;
createRoot(root).render(<><App nonce={root.dataset.nonce ?? ''} user={root.dataset.user || 'local'} extended={root.dataset.extended} /><UpdateNews /><Feedback version={root.dataset.version ?? ''} /></>);
