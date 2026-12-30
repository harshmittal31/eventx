import { render, screen } from '@testing-library/react'
import { beforeEach, vi, test, expect } from 'vitest'
import App from './App.jsx'

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(
    JSON.stringify({ success: true, events: [] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  )))
})

test('renders the EventX public application', async () => {
  render(<App />)
  expect(await screen.findByText('EventX')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /log in \/ register/i })).toBeInTheDocument()
})
