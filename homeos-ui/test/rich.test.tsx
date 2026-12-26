import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { Rich } from '../src/ui/Rich'

test('shows simple formatting and never runs what is inside', () => {
  const { container } = render(<Rich text={'# Title\nHello **you**\n\n- one\n- two\n\n[site](https://a.org) [bad](javascript:alert(1)) <img src=x onerror=alert(1)>'} />)
  expect(container.querySelector('h4')!.textContent).toBe('Title')
  expect(container.querySelector('strong')!.textContent).toBe('you')
  expect(container.querySelectorAll('li')).toHaveLength(2)
  expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['https://a.org'])
  expect(container.querySelector('img')).toBeNull()
})
