import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { diffAc, staleTests } from './register'

const PANE = {
  plugin: 'ticket-desk',
  component: 'Pane',
  requestId: 'ticket-desk',
  props: {
    title: 'Ticket 123',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const tool = <N extends string>(name: N) => `mcp__ticket-desk__${name}` as const

test('a test covering a removed AC is flagged; a reworded one keeps its own flag', async () => {
  const tests = [
    { n: 1, layer: 'be-unit' as const, title: 'a', covers: [1, 2], status: 'kept' as const },
    { n: 2, layer: 'be-unit' as const, title: 'b', covers: [3], status: 'kept' as const, flag: 'AC 3 was reworded' },
    { n: 3, layer: 'be-unit' as const, title: 'c', covers: [1], status: 'kept' as const },
    { n: 4, layer: 'be-unit' as const, title: 'd', covers: [2], status: 'dropped' as const },
  ]
  expect(staleTests(tests, [1, 3])).toEqual([
    { n: 1, why: 'AC 2 is no longer in the Working AC' },
    { n: 2, why: 'AC 3 was reworded' },
  ])
})

test('the pane says what to do next, and the ticket is saved for next time', async ($, on) => {
  mock.store(on)
  on('command.register', () => ({ value: { command: 'ticket' } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A', 'B'] })
  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Who can cancel?', category: 'product' }] })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Next:/ }))?.text).toBe('Next: Settle 1 open question.')
    await ui.unmount()
  }

  // The saved line only shows a time once the store holds this ticket.
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  expect((await ui.find({ type: 'Text', text: /last saved/ }))?.text).toMatch(/^Saved for next time/)
  await ui.unmount()
})

test('the testing plan cannot be approved before the Working AC', async ($, on) => {
  mock.store(on)
  on('command.register', () => ({ value: { command: 'ticket' } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }] })
  await $.tool.call({ tool: tool('update_test_plan'), add: [{ layer: 'be-unit', title: 'checks A', covers: [1] }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  expect(await ui.find({ type: 'Text', text: /Approve the Working AC first/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'approve-plan' })).toBeFalsy()
  await ui.unmount()
})

test('a test that covers no agreed AC is refused', async ($, on) => {
  mock.store(on)
  on('command.register', () => ({ value: { command: 'ticket' } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }] })
  await $.tool.call({ tool: tool('update_test_plan'), add: [{ layer: 'be-unit', title: 'new behavior', covers: [2] }] })
  await $.tool.call({ tool: tool('update_test_plan'), add: [{ layer: 'be-unit', title: 'checks A', covers: [1] }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  expect(await ui.find({ type: 'Text', text: /[0-9]+[.] new behavior/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /[0-9]+[.] checks A/ })).toBeTruthy()
  await ui.unmount()
})

test('typing in the Working AC box sends the change to Claude', async ($, on) => {
  mock.store(on)
  on('command.register', () => ({ value: { command: 'ticket' } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const sent: string[] = []
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  await ui.input({ key: 'ac-input-0', text: 'Add Processing to AC 1' })
  expect(sent).toEqual(['Change the working AC: Add Processing to AC 1'])
  await ui.unmount()
})

test('Start over asks first, and can be undone', async ($, on) => {
  mock.store(on)
  on('command.register', () => ({ value: { command: 'ticket' } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Who can cancel?', category: 'product' }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  await ui.press({ key: 'start-over' })
  expect(await ui.find({ type: 'Text', text: /Who can cancel/ })).toBeTruthy()
  await ui.press({ key: 'start-over-yes' })
  expect(await ui.find({ type: 'Text', text: /Who can cancel/ })).toBeFalsy()
  await ui.press({ key: 'undo-start-over' })
  expect(await ui.find({ type: 'Text', text: /Who can cancel/ })).toBeTruthy()
  await ui.unmount()
})

const setup = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) => {
  mock.store(on)
  on('command.register', () => ({ value: { command: 'ticket' } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
}

test('accepting a reworded AC flags its tests and holds the plan until they are checked', async ($, on) => {
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A', 'B'] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }, { text: 'B', source: 'ticket' }] })
  await $.tool.call({ tool: tool('update_test_plan'), add: [
    { layer: 'be-unit', title: 'checks A', covers: [1] },
    { layer: 'be-unit', title: 'checks B', covers: [2] },
  ] })
  await $.tool.call({ tool: tool('update_working_ac'), clarify: [{ n: 1, text: 'A, made testable', note: 'sharper' }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  await ui.press({ key: 'ac-ok-1' })
  await ui.press({ key: 'approve-ac' })

  // Only the test on AC 1 is flagged, and the plan can't be approved yet.
  expect(await ui.find({ type: 'Text', text: /AC 1 was reworded/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'fits-2' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'approve-plan' })).toBeFalsy()

  await ui.press({ key: 'fits-1' })
  expect(await ui.find({ type: 'Text', text: /AC 1 was reworded/ })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'approve-plan' })).toBeTruthy()
  await ui.unmount()
})

test('re-reading a ticket whose AC changed holds the Working AC until it is handled', async ($, on) => {
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A', 'B'] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }, { text: 'B', source: 'ticket' }] })
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A', 'B2', 'C'] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  expect(await ui.find({ type: 'Text', text: /AC 2 reworded/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /AC 3 added/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'approve-ac' })).toBeFalsy()

  await ui.press({ key: 'acchg-done' })
  expect(await ui.find({ type: 'Text', text: /AC 2 reworded/ })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'approve-ac' })).toBeTruthy()
  await ui.unmount()
})

test('diffAc names each reworded, added and removed criterion', async () => {
  expect(diffAc(['A', 'B', 'C'], ['A', 'B2'])).toEqual(['AC 2 reworded: "B" → "B2"', 'AC 3 removed: "C"'])
  expect(diffAc(['A'], ['A', 'B'])).toEqual(['AC 2 added: "B"'])
  expect(diffAc(['A'], ['A '])).toEqual([])
})

test('rewording a suggested AC keeps it a suggestion, and rejecting it withdraws it', async ($, on) => {
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }, { text: 'New thing', source: 'added' }] })
  await $.tool.call({ tool: tool('update_working_ac'), clarify: [{ n: 2, text: 'New thing, sharper', note: 'sharper' }] })
  // Still only a suggestion, so a test can't cover it yet.
  await $.tool.call({ tool: tool('update_test_plan'), add: [{ layer: 'be-unit', title: 'checks new thing', covers: [2] }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  expect(await ui.find({ type: 'Text', text: /[0-9]+[.] checks new thing/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /was: / })).toBeFalsy()
  await ui.press({ key: 'ac-no-2' })
  expect(await ui.find({ type: 'Text', text: /New thing/ })).toBeFalsy()
  await ui.unmount()
})

test('set_ticket for a different ticket is refused while one is open', async ($, on) => {
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('set_ticket'), id: '124', title: 'Something else', acceptanceCriteria: ['Z'] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  expect((await ui.find({ type: 'Text', text: /^PBI:/ }))?.text).toBe('PBI: 123 - Cancel a return')
  await ui.unmount()
})

test('ticket AC changes before any Working AC exist are not held against it', async ($, on) => {
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A2'] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A2', source: 'ticket' }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  expect(await ui.find({ type: 'Text', text: /changed in DevOps/ })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'approve-ac' })).toBeTruthy()
  await ui.unmount()
})

test('Answer opens a box under the question, and sending it answers that question', async ($, on) => {
  mock.store(on)
  on('command.register', () => ({ value: { command: 'ticket' } }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const sent: string[] = []
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Who can cancel?', category: 'product' }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  expect(await ui.find({ type: 'Input', key: 'answer-input-1-0' })).toBeFalsy()
  await ui.press({ key: 'answer-1' })
  await ui.input({ key: 'answer-input-1-0', text: 'Only the customer' })
  expect(sent).toEqual(['Answer to "Who can cancel?" (question 1): Only the customer'])
  expect(await ui.find({ type: 'Input', key: 'answer-input-1-1' })).toBeFalsy()
  await ui.unmount()
})

test('Start build sends the team questions back to Questions, and blocking ones hold the agent', async ($, on) => {
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Who can cancel?', category: 'product' }] })
  await $.tool.call({ tool: tool('update_questions'), answered: [{ n: 1, answer: 'The customer' }] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }] })
  await $.tool.call({ tool: tool('update_test_plan'), add: [{ layer: 'be-unit', title: 'checks A', covers: [1] }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  await ui.press({ key: 'approve-ac' })
  await ui.press({ key: 'approve-plan' })
  await $.tool.call({ tool: tool('update_team'), add: ['builder', 'reviewer'] })
  expect((await ui.find({ type: 'Text', text: /^Next:/ }))?.text).toBe('Next: Ready to build.')

  await ui.press({ key: 'start-build' })
  expect((await ui.find({ type: 'Text', text: /^Next:/ }))?.text).toBe('Next: Answer 2 questions from the build team.')
  expect(await ui.find({ type: 'Text', text: /waiting on your answer/ })).toBeTruthy()

  // The reviewer's question isn't blocking: OK settles it.
  await ui.press({ key: 'fine-3' })
  expect((await ui.find({ type: 'Text', text: /^Next:/ }))?.text).toBe('Next: Answer 1 question from the build team.')
  await ui.unmount()
})

test('notes are kept quietly before questions, and checked against them after', async ($, on) => {
  const sent: string[] = []
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  await ui.input({ key: 'note-input-0', text: 'Dana owns the label code' })
  expect(await ui.find({ type: 'Text', text: /Dana owns the label code/ })).toBeTruthy()
  expect(sent).toEqual([])

  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Who can cancel?', category: 'product' }] })
  await ui.input({ key: 'note-input-1', text: 'Only customers can cancel' })
  expect(sent.length).toBe(1)
  expect(sent[0]).toMatch(/^I added a note to ticket 123: "Only customers can cancel"/)

  await ui.press({ key: 'note-remove-0' })
  expect(await ui.find({ type: 'Text', text: /Dana owns the label code/ })).toBeFalsy()
  await ui.unmount()
})

test('the step bar shows the four phases, with the current one marked', async ($, on) => {
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Who can cancel?', category: 'product' }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  expect(await ui.find({ type: 'Text', text: /^● Gather/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^○ Verify/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Approve the Working AC first: each agreed AC/ })).toBeTruthy()
  await ui.unmount()
})

test('Verify: checks are accepted, an unmet AC goes back to the Builder, then sign-off', async ($, on) => {
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A', 'B'] })
  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Who can cancel?', category: 'product' }] })
  await $.tool.call({ tool: tool('update_questions'), answered: [{ n: 1, answer: 'The customer' }] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }, { text: 'B', source: 'ticket' }] })
  await $.tool.call({ tool: tool('update_test_plan'), add: [
    { layer: 'be-unit', title: 'checks A', covers: [1] },
    { layer: 'be-unit', title: 'checks B', covers: [2] },
  ] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  const next = async () => (await ui.find({ type: 'Text', text: /^Next:/ }))?.text
  await ui.press({ key: 'approve-ac' })
  await ui.press({ key: 'approve-plan' })
  await $.tool.call({ tool: tool('update_team'), add: ['builder'] })
  await ui.press({ key: 'start-build' })
  await $.tool.call({ tool: tool('update_questions'), answered: [{ n: 2, answer: 'Fail the cancel' }] })
  expect(await next()).toBe('Next: Run the checks.')

  await ui.press({ key: 'run-checks' })
  expect(await next()).toBe('Next: Accept or reject 2 check results.')
  expect(await ui.find({ type: 'Text', text: /✗ checks B: failed in the demo run/ })).toBeTruthy()
  await ui.press({ key: 'check-ok-1' })
  await ui.press({ key: 'check-ok-2' })
  expect(await next()).toBe('Next: Decide what to do about 1 unmet AC.')

  await ui.press({ key: 'check-fix-2' })
  expect(await next()).toBe("Next: Re-run the checks once the Builder's fixes are in.")
  await ui.press({ key: 'run-checks' })
  await ui.press({ key: 'check-ok-2' })
  expect(await next()).toBe('Next: Sign off: verified, ready for PR.')

  await ui.press({ key: 'sign-off' })
  expect(await next()).toBe('Next: Ready for PR.')
  expect(await ui.find({ type: 'Text', text: /^✅ Verify/ })).toBeTruthy()

  // Anything earlier that changes takes the sign-off back.
  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Late question', category: 'product' }] })
  expect(await ui.find({ type: 'Text', text: /^✅ Verify/ })).toBeFalsy()
  await $.tool.call({ tool: tool('update_questions'), answered: [{ n: 3, answer: 'Fine' }] })
  expect(await next()).toBe('Next: Sign off: verified, ready for PR.')
  await ui.unmount()
})

test('Needs you gathers what waits on the person, and acting there updates the section', async ($, on) => {
  const sent: string[] = []
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_questions'), add: [
    { text: 'Who can cancel?', category: 'product' },
    { text: 'Where is the status?', category: 'code' },
  ] })
  await $.tool.call({ tool: tool('update_questions'), found: [{ n: 2, answer: 'Return.cs', source: 'Return.cs:1' }] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }, { text: 'B', source: 'added' }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' }) // these tests read the whole page at once
  expect((await ui.find({ type: 'Text', text: /^Needs you/ }))?.text).toBe('Needs you (3)')

  await ui.press({ key: 'nu-ok-2' })
  await ui.press({ key: 'nu-ac-ok-2' })
  expect((await ui.find({ type: 'Text', text: /^Needs you/ }))?.text).toBe('Needs you (1)')

  await ui.press({ key: 'nu-answer-1' })
  await ui.input({ key: 'nu-answer-input-1-0', text: 'Only the customer' })
  expect(sent.length).toBe(1)
  expect(sent[0]).toMatch(/^Answer to "Who can cancel[?]" \(question 1\)/)
  await $.tool.call({ tool: tool('update_questions'), answered: [{ n: 1, answer: 'Only the customer' }] })
  expect(await ui.find({ type: 'Text', text: /^Needs you/ })).toBeFalsy()
  await ui.unmount()
})

test('tabs show one phase at a time, following the current phase until one is picked', async ($, on) => {
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Who can cancel?', category: 'product' }] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^1 · Gather/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^2 · Plan/ })).toBeFalsy()

  await ui.press({ key: 'tab-plan' })
  expect(await ui.find({ type: 'Text', text: /^2 · Plan/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^1 · Gather/ })).toBeFalsy()

  // One page shows every phase.
  await ui.press({ key: 'layout' })
  expect(await ui.find({ type: 'Text', text: /^1 · Gather/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^4 · Verify/ })).toBeTruthy()
  await ui.unmount()
})

test('reopening the plan pauses the build, and approving it again offers Resume', async ($, on) => {
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Who can cancel?', category: 'product' }] })
  await $.tool.call({ tool: tool('update_questions'), answered: [{ n: 1, answer: 'The customer' }] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }] })
  await $.tool.call({ tool: tool('update_test_plan'), add: [{ layer: 'be-unit', title: 'checks A', covers: [1] }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' })
  const next = async () => (await ui.find({ type: 'Text', text: /^Next:/ }))?.text
  await ui.press({ key: 'approve-ac' })
  await ui.press({ key: 'approve-plan' })
  await $.tool.call({ tool: tool('update_team'), add: ['reviewer'] })
  await ui.press({ key: 'start-build' })
  expect(await ui.find({ type: 'Button', key: 'stop-build' })).toBeTruthy()
  await ui.press({ key: 'fine-2' })

  await ui.press({ key: 'reopen-plan' })
  expect(await ui.find({ type: 'Button', key: 'stop-build' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /· paused/ })).toBeTruthy()

  await ui.press({ key: 'approve-plan' })
  expect(await next()).toBe('Next: Resume the build.')
  await ui.press({ key: 'start-build' })
  expect(await ui.find({ type: 'Button', key: 'stop-build' })).toBeTruthy()
  await ui.unmount()
})

test('a running build is saved with its ticket and comes back with /ticket', async ($, on) => {
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await setup($, on)
  await $.tool.call({ tool: tool('set_ticket'), id: '123', title: 'Cancel a return', acceptanceCriteria: ['A'] })
  await $.tool.call({ tool: tool('update_questions'), add: [{ text: 'Who can cancel?', category: 'product' }] })
  await $.tool.call({ tool: tool('update_questions'), answered: [{ n: 1, answer: 'The customer' }] })
  await $.tool.call({ tool: tool('update_working_ac'), add: [{ text: 'A', source: 'ticket' }] })
  await $.tool.call({ tool: tool('update_test_plan'), add: [{ layer: 'be-unit', title: 'checks A', covers: [1] }] })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'layout' })
  await ui.press({ key: 'approve-ac' })
  await ui.press({ key: 'approve-plan' })
  await $.tool.call({ tool: tool('update_team'), add: ['reviewer'] })
  await ui.press({ key: 'start-build' })

  // Switch to another ticket and back: the build is still running.
  await $.command.run({ command: 'ticket', args: '124', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(await ui.find({ type: 'Button', key: 'stop-build' })).toBeFalsy()
  await $.command.run({ command: 'ticket', args: '123', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(await ui.find({ type: 'Button', key: 'stop-build' })).toBeTruthy()
  await ui.unmount()
})
