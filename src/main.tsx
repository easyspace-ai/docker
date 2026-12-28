import React from 'react';
import { createRoot } from 'react-dom/client';
import { PrototypeShell } from './prototype';
import 'dockview-react/dist/styles/dockview.css';
import './dock.css';

const el = document.getElementById('dock-root');
if (el) {
  createRoot(el).render(<PrototypeShell />);
}
