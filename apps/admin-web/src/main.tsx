import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import '../../../design-system/tokens.css';
import './style.css';
import { AdminApp } from './AdminApp';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode><AdminApp /></React.StrictMode>,
);
