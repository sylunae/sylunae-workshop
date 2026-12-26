// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { syncAndroidPlan } from '../platform/reminders'

const plugin = vi.hoisted(() => ({
  checkPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
  areEnabled: vi.fn().mockResolvedValue({ value: true }),
  getPending: vi.fn(), schedule: vi.fn(), cancel: vi.fn(),
}))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: plugin }))

it('keeps native alarms through resync, reconciles elapsed jobs and cancels only owned alarms', async () => {
  const sent = vi.fn()
  const now = Date.now()
  const job = { key: 'one', at: now - 1, expires: now + 3600000, title: 'Test', body: 'Message' }
  const future = { ...job, key: 'two', at: now + 300000 }
  const sync = () => syncAndroidPlan('test', 10000, [job, future], sent)
  plugin.getPending.mockResolvedValueOnce({ notifications: [] })
  await sync()
  expect(sent).not.toHaveBeenCalled()
  plugin.getPending.mockResolvedValueOnce({ notifications: [{ id: 10000 }, { id: 10001 }] })
  await sync()
  expect(plugin.schedule).toHaveBeenCalledOnce()
  plugin.getPending.mockResolvedValue({ notifications: [{ id: 10001 }, { id: 2000000001 }] })
  await sync()
  expect(sent).toHaveBeenCalledWith('one', expect.any(Number))
  await syncAndroidPlan('test', 10000, [], sent)
  expect(plugin.cancel).toHaveBeenCalledWith({ notifications: [{ id: 10001 }] })
})
