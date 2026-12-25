import './assets/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import icon from '../../../resources/icon.png'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <link rel="icon" type="image/png" href={icon} />
    <App />
  </StrictMode>
)
