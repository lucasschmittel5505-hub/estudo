import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App';
import { startBackGesture } from './backGesture';
import { ErrorBoundary } from './ErrorBoundary';
import './styles.css';
import { startAppUpdates } from './sync/appUpdate';

startAppUpdates();
// Depois de App: a resposta do Google já saiu do endereço.
startBackGesture();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
