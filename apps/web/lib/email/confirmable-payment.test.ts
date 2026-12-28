import assert from 'node:assert/strict'
import { test } from 'node:test'

import { selectPaymentForConfirmation, type ConfirmablePayment } from './confirmable-payment'

const payment = (overrides: Partial<ConfirmablePayment> & { id: string }): ConfirmablePayment => ({
  type: 'rental',
  status: 'completed',
  amount: '100.00',
  paidAt: '2026-07-01T10:00:00.000Z',
  createdAt: '2026-07-01T10:00:00.000Z',
  refundOfPaymentId: null,
  ...overrides,
})

test('the most recent completed payment is chosen', () => {
  const selected = selectPaymentForConfirmation([
    payment({ id: 'old', paidAt: '2026-07-01T10:00:00.000Z' }),
    payment({ id: 'new', paidAt: '2026-07-05T10:00:00.000Z' }),
    payment({ id: 'middle', paidAt: '2026-07-03T10:00:00.000Z' }),
  ])
  assert.equal(selected?.id, 'new')
})

test('only completed payments count, however recent the others are', () => {
  const selected = selectPaymentForConfirmation([
    payment({ id: 'paid', paidAt: '2026-07-01T10:00:00.000Z' }),
    payment({ id: 'pending', status: 'pending', paidAt: '2026-07-09T10:00:00.000Z' }),
    payment({ id: 'failed', status: 'failed', paidAt: '2026-07-09T10:00:00.000Z' }),
    payment({ id: 'refunded', status: 'refunded', paidAt: '2026-07-09T10:00:00.000Z' }),
  ])
  assert.equal(selected?.id, 'paid')
})

test('deposit movements, refunds and non-positive amounts never qualify', () => {
  const later = '2026-07-09T10:00:00.000Z'
  const selected = selectPaymentForConfirmation([
    payment({ id: 'rental' }),
    payment({ id: 'deposit', type: 'deposit', paidAt: later }),
    payment({ id: 'hold', type: 'deposit_hold', paidAt: later }),
    payment({ id: 'capture', type: 'deposit_capture', paidAt: later }),
    payment({ id: 'return', type: 'deposit_return', paidAt: later }),
    payment({ id: 'refund', refundOfPaymentId: 'rental', paidAt: later }),
    payment({ id: 'negative', type: 'adjustment', amount: '-20.00', paidAt: later }),
    payment({ id: 'zero', amount: 0, paidAt: later }),
  ])
  assert.equal(selected?.id, 'rental')
})

test('damage and adjustment payments are confirmable like rental ones', () => {
  assert.equal(selectPaymentForConfirmation([payment({ id: 'd', type: 'damage' })])?.id, 'd')
  assert.equal(selectPaymentForConfirmation([payment({ id: 'a', type: 'adjustment' })])?.id, 'a')
})

test('paidAt decides over createdAt, createdAt stands in when paidAt is missing', () => {
  const selected = selectPaymentForConfirmation([
    payment({ id: 'recorded-late', paidAt: '2026-07-01T10:00:00.000Z', createdAt: '2026-07-10T10:00:00.000Z' }),
    payment({ id: 'no-paid-at', paidAt: null, createdAt: '2026-07-05T10:00:00.000Z' }),
  ])
  assert.equal(selected?.id, 'no-paid-at')
})

test('equal times keep the later list entry', () => {
  const selected = selectPaymentForConfirmation([payment({ id: 'first' }), payment({ id: 'second' })])
  assert.equal(selected?.id, 'second')
})

test('no qualifying payment gives null', () => {
  assert.equal(selectPaymentForConfirmation([]), null)
  assert.equal(selectPaymentForConfirmation(undefined), null)
  assert.equal(selectPaymentForConfirmation([payment({ id: 'p', status: 'pending' })]), null)
})
