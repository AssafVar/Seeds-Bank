import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import AuthProvider from './components/AuthProvider';
import ColorModeProvider from './components/ColorModeProvider';
import InstallProvider from './components/InstallProvider';
import { connectivity } from './libs/connectivity';
import { registerServiceWorker } from './serviceWorkerRegistration';

connectivity.start();
registerServiceWorker();

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <InstallProvider>
    <BrowserRouter>
      <React.StrictMode>
      <ColorModeProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ColorModeProvider>
      </React.StrictMode>
    </BrowserRouter>
  </InstallProvider>
);
