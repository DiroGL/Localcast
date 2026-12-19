import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './styles.css';
import './catalog-cinema.css';
import './cinema-shell.css';
import './catchup.css';
import './assistant.css';
import './title-sheet.css';
import './mobile-management.css';
const Viewer = lazy(() => import('./Viewer.js').then((module) => ({ default: module.Viewer })));
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={<div className="splash">Preparando reproductor…</div>}>
      {location.pathname === '/ver' ? <Viewer /> : <App />}
    </Suspense>
  </React.StrictMode>,
);
