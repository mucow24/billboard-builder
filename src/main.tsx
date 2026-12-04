import React from 'react';
import ReactDOM from 'react-dom/client';

import App from './App';
import { readEditorRuntimeFlags } from './app/editorRuntimeFlags';
import { listenForUncaughtErrors } from './app/uncaughtErrors';
import './styles/tokens.css';
import './styles/base.css';
import './styles/shared-controls.css';
import './styles/toolbar.css';
import './styles/tool-palette.css';
import './styles/editor-layout.css';
import './styles/canvas.css';
import './styles/panel.css';
import './styles/inspector.css';
import './styles/inspector-rail.css';
import './styles/inspector-list.css';
import './styles/pickers.css';
import './styles/layers.css';
import './styles/library.css';
import './styles/google-fonts.css';

listenForUncaughtErrors();
const runtimeFlags = readEditorRuntimeFlags();
const app = <App />;

ReactDOM.createRoot(document.getElementById('root')!).render(
  runtimeFlags.useStrictMode ? <React.StrictMode>{app}</React.StrictMode> : app,
);

