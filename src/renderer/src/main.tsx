import './assets/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import icon from '../../../resources/icon.png'
import App from './App'

/** An error while drawing takes the whole page away. Say so instead of leaving an empty window. */
function showProblem(error: unknown): void {
  console.error(error)
  const message = document.createElement('main')
  message.className = 'ph-broken'
  const text = document.createElement('p')
  text.textContent = 'Plyhouse ran into a problem. Your saved studies are still there.'
  const again = document.createElement('button')
  again.textContent = 'Start again'
  again.onclick = () => window.location.reload()
  message.append(text, again)
  document.body.append(message)
}

createRoot(document.getElementById('root')!, { onUncaughtError: showProblem }).render(
  <StrictMode>
    <link rel="icon" type="image/png" href={icon} />
    <App />
  </StrictMode>
)
