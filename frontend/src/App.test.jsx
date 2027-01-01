import { render, screen } from '@testing-library/react'
import { beforeEach, vi, test, expect } from 'vitest'
import App from './App.jsx'
import { getVenueSectionInfo, getVenueSections } from './venueSections.js'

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

test('venue sections include standard and custom names with safe fallback styling', () => {
  expect(getVenueSections([
    { section: 'VIP' },
    { section: 'BALCONY EAST' },
    { section: 'VIP' },
    {},
  ])).toEqual(['VIP', 'BALCONY EAST', 'Other'])
  expect(getVenueSectionInfo('VIP').color).toBe('vip')
  expect(getVenueSectionInfo('BALCONY EAST')).toEqual({
    label: 'BALCONY EAST',
    color: 'custom',
    description: 'Custom venue section',
  })
  expect(getVenueSectionInfo('<img onerror=alert(1)>').color).toBe('custom')
})
