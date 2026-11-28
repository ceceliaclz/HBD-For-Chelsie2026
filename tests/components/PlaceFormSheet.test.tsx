import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlaceFormSheet } from '../../src/components/PlaceFormSheet'
import { ORIGINAL_PROFILES } from '../../src/domain/profiles'
import type { Place } from '../../src/domain/types'

afterEach(cleanup)

function open(overrides: Partial<Parameters<typeof PlaceFormSheet>[0]> = {}) {
  const props = {
    open: true,
    mode: 'visited' as const,
    places: [] as Place[],
    profiles: ORIGINAL_PROFILES,
    myRole: 'rabbit' as const,
    onClose: vi.fn(),
    onSubmit: vi.fn(),
    onOpenExisting: vi.fn(),
    ...overrides,
  }
  render(<PlaceFormSheet {...props} />)
  return props
}

describe('PlaceFormSheet', () => {
  it('picks the best match for you and names it on the button', () => {
    const props = open()
    expect(screen.getByRole('button', { name: '先搜一个地方' })).toHaveProperty('disabled', true)

    fireEvent.change(screen.getByLabelText('搜城市或国家'), { target: { value: '东京' } })
    fireEvent.click(screen.getByRole('button', { name: '点亮 东京' }))

    expect(props.onSubmit).toHaveBeenCalledTimes(1)
    const [hit, visitor, details] = props.onSubmit.mock.calls[0]!
    expect(hit).toMatchObject({ name: 'Tokyo', nameZh: '东京', countryCode: 'JP', placeType: 'city' })
    expect(visitor).toBe('together')
    expect(details).toEqual({ mode: 'visited' })
  })

  it('finds 東京 written the Japanese way, and whole countries', () => {
    open()
    fireEvent.change(screen.getByLabelText('搜城市或国家'), { target: { value: '東京' } })
    expect(screen.getByRole('button', { name: '点亮 东京' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('搜城市或国家'), { target: { value: '冰岛' } })
    expect(screen.getByRole('button', { name: '点亮 冰岛' })).toBeTruthy()
    expect(screen.getByText('整个国家 / 地区')).toBeTruthy()
  })

  it('turns into a wish form with one tap, keeping what was typed', () => {
    const props = open()
    fireEvent.change(screen.getByLabelText('搜城市或国家'), { target: { value: '京都' } })
    fireEvent.click(screen.getByRole('radio', { name: '想去' }))
    fireEvent.click(screen.getByRole('radio', { name: /兔子/ }))
    fireEvent.click(screen.getByRole('button', { name: '想去 京都' }))
    expect(props.onSubmit.mock.calls[0]![1]).toBe('rabbit')
    expect(props.onSubmit.mock.calls[0]![2]).toEqual({ mode: 'wish' })
  })

  it('offers to open a place that is already lit instead of adding it twice', () => {
    const saved: Place = {
      id: 'p', bookId: 'b', placeType: 'city', name: '东京', countryCode: 'JP', lat: 35.6, lng: 139.7,
      visitor: 'together', updatedAt: '2026-01-01T00:00:00.000Z',
    }
    const props = open({ places: [saved] })
    fireEvent.change(screen.getByLabelText('搜城市或国家'), { target: { value: '东京' } })
    expect(screen.getByText('已点亮')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /东京 已经点亮啦/ }))
    expect(props.onOpenExisting).toHaveBeenCalledWith(saved)
    expect(props.onSubmit).not.toHaveBeenCalled()
  })

  it('starts from the spot pressed on the map', () => {
    const props = open({
      initialPlace: { placeType: 'city', name: 'Kyoto', nameZh: '京都', countryCode: 'JP', countryName: 'Japan', lat: 35, lng: 135.7 },
    })
    fireEvent.click(screen.getByRole('button', { name: '点亮 京都' }))
    expect(props.onSubmit.mock.calls[0]![0]).toMatchObject({ name: 'Kyoto' })
  })

  it('closes with Escape and leaves the page once it has slid away', () => {
    vi.useFakeTimers()
    const onClose = vi.fn()
    const props = { open: true, mode: 'visited' as const, places: [], profiles: ORIGINAL_PROFILES, myRole: 'rabbit' as const, onClose, onSubmit: vi.fn(), onOpenExisting: vi.fn() }
    const view = render(<PlaceFormSheet {...props} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    view.rerender(<PlaceFormSheet {...props} open={false} />)
    expect(screen.queryByRole('dialog')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(400) })
    expect(screen.queryByRole('dialog')).toBeNull()
    vi.useRealTimers()
  })
})
