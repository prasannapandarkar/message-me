import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './style.css'

const root = ReactDOM.createRoot(document.getElementById('root')!)

// Load the app separately so a startup failure (such as missing Firebase
// configuration) shows a message instead of a blank page.
import('./App').then(({ default: App }) => {
  root.render(<React.StrictMode><BrowserRouter><App /></BrowserRouter></React.StrictMode>)
}).catch((error: unknown) => {
  console.error(error)
  root.render(
    <main className="login-page"><div className="login-card" role="alert">
      <h1>Message Me could not start.</h1>
      <p className="muted">{error instanceof Error ? error.message : 'Please reload the page and try again.'}</p>
    </div></main>,
  )
})
