// The interface as the desktop app shows it: the same React app, told that sites are folders.

import { createRoot } from 'react-dom/client';
import { App } from '../src/ui/App';
import '../src/ui/styles.css';

const root = document.getElementById('root')!;
createRoot(root).render(<App nonce={root.dataset.nonce ?? ''} user={root.dataset.user || 'local'} extended={root.dataset.extended} local />);
