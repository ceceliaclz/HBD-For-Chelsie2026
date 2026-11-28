import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RollingNumber } from '../../src/ui/RollingNumber'
import { ToastProvider, useToast } from '../../src/ui/Toast'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function Demo({ onUndo }: { onUndo: () => void }) {
  const toast = useToast()
  return (
    <>
      <button onClick={() => toast('已移除 东京', { action: '撤销', onAction: onUndo })}>remove</button>
      <button onClick={() => toast('东京 亮起来了')}>add</button>
    </>
  )
}

describe('toasts', () => {
  it('offers an undo and goes away on its own', () => {
    vi.useFakeTimers()
    const onUndo = vi.fn()
    render(<ToastProvider><Demo onUndo={onUndo} /></ToastProvider>)
    fireEvent.click(screen.getByText('remove'))
    fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    expect(onUndo).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(400) })
    expect(screen.queryByText('已移除 东京')).toBeNull()
  })

  it('shows one at a time: a newer undo replaces the older one', () => {
    render(<ToastProvider><Demo onUndo={() => {}} /></ToastProvider>)
    fireEvent.click(screen.getByText('add'))
    fireEvent.click(screen.getByText('remove'))
    expect(screen.queryByText('东京 亮起来了')).toBeNull()
    expect(screen.getByText('已移除 东京')).toBeTruthy()
  })

  it('does not let plain news push a chance to undo off the screen; the news waits', () => {
    vi.useFakeTimers()
    render(<ToastProvider><Demo onUndo={() => {}} /></ToastProvider>)
    fireEvent.click(screen.getByText('remove'))
    fireEvent.click(screen.getByText('add'))
    expect(screen.getByRole('button', { name: '撤销' })).toBeTruthy()
    expect(screen.queryByText('东京 亮起来了')).toBeNull()
    act(() => { vi.advanceTimersByTime(7000) })
    act(() => { vi.advanceTimersByTime(400) })
    expect(screen.getByText('东京 亮起来了')).toBeTruthy()
  })
})

describe('RollingNumber', () => {
  it('rolls up when the value grows and keeps the value readable', () => {
    const view = render(<RollingNumber value={3} />)
    expect(view.container.querySelector('.roll__digit--in-up')).toBeNull()
    view.rerender(<RollingNumber value={4} />)
    expect(view.container.querySelector('.roll__digit--in-up')?.textContent).toBe('4')
    expect(view.container.querySelector('.roll__digit--out-up')?.textContent).toBe('3')
    expect(view.container.querySelector('.visually-hidden')?.textContent).toBe('4')
    view.rerender(<RollingNumber value={2} />)
    expect(view.container.querySelector('.roll__digit--in-down')?.textContent).toBe('2')
  })
})
