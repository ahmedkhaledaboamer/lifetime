import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles/app.css';
import { App } from './App';

// Apply the saved theme before first paint to avoid a light flash in dark mode.
try { const p = JSON.parse(localStorage.getItem('apexaora.ltf-erp.prefs') || '{}'); document.documentElement.dataset.theme = p.theme || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch { /* ignore */ }

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter basename="/ltf">
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
