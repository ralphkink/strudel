import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppController } from './core/app';
import { App } from './ui/App';
import { ControllerContext } from './ui/context';
import './ui/styles.css';

const controller = new AppController();

// Exposed for diagnostics and the smoke test; not an API.
(window as unknown as { strudelStudio?: AppController }).strudelStudio = controller;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ControllerContext.Provider value={controller}>
      <App />
    </ControllerContext.Provider>
  </StrictMode>,
);
