import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/playfair-display/latin-600.css';
import OptionsApp from './OptionsApp.jsx';
import './options.css';

createRoot(document.getElementById('root')).render(<React.StrictMode><OptionsApp /></React.StrictMode>);
