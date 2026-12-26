import { describe, expect, it, vi } from 'vitest'
import { ReminderQueue, type Reminder } from '../shared/notifications'
import { normalizeBirthdays } from '../birthdays/reminders'
import { birthdayPlan } from '../birthdays/reminders'

const job: Reminder = { key: 'one', title: 'Test', body: 'Message', at: 100, expires: 200 }
describe('desktop reminder queue', () => {
  it('isolates sources, tolerates resync, and expires stale jobs on wake', async () => {
    const show = vi.fn().mockResolvedValue(true)
    const emit = vi.fn()
    const queue = new ReminderQueue(show, emit)
    queue.replace('a', [job])
    queue.replace('b', [job])
    queue.replace('c', [{ ...job, expires: 130 }])
    queue.replace('b', [])
    expect(queue.tick(90)).toBe(10)
    expect(show).not.toHaveBeenCalled()
    queue.tick(150)
    queue.replace('a', [job])
    queue.tick(150)
    await Promise.resolve()
    await Promise.resolve()
    queue.tick(199)
    expect(show).toHaveBeenCalledOnce()
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ source: 'a', key: job.key }))
  })

  it('retries failures and ignores late acknowledgements after cancellation', async () => {
    const now = Date.now()
    const show = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const emit = vi.fn()
    const queue = new ReminderQueue(show, emit)
    queue.replace('test', [{ ...job, expires: now + 60000 }])
    queue.tick(now)
    await Promise.resolve()
    await Promise.resolve()
    queue.tick(now + 1000)
    expect(show).toHaveBeenCalledOnce()
    queue.tick(now + 31000)
    queue.replace('test', [])
    await Promise.resolve()
    await Promise.resolve()
    expect(show).toHaveBeenCalledTimes(2)
    expect(emit).not.toHaveBeenCalled()
  })
})

describe('native birthday planning', () => {
  const state = normalizeBirthdays({ people: [{ id: 'a', date: '2000-01-03', name: '小月', enabled: true }] })
  it('prepares Android repeats across the year boundary and skips missed slots when requested', () => {
    expect(birthdayPlan(state, new Date(2026, 11, 25), true, true).map(j => j.at)).toEqual([
      +new Date(2026, 11, 27, 9), +new Date(2027, 0, 3, 9),
    ])
    expect(birthdayPlan(state, new Date(2027, 0, 1), false)[0].count).toBe(2)
    expect(birthdayPlan(state, new Date(2027, 0, 1), true, true)).toHaveLength(1)
    expect(birthdayPlan(state, new Date(2027, 0, 3, 11), false)).toEqual([])
  })
})
