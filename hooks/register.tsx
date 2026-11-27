import { atom, read, update } from 'claude-code'
import type { CoreEngineInterface, Register } from 'claude-code'

import type { Ac, AcSource, AgentId, Category, Check, Collapsed, Layer, Question, Test, TestPlan, Ticket, Verify, WorkingAc } from '../types'

const PANE = 'ticket-desk'

const ticket = atom({ plugin: 'ticket-desk', key: 'ticket' } as const, null as Ticket | null, { shape: 'ticket-1' })
const questions = atom({ plugin: 'ticket-desk', key: 'questions' } as const, [] as Question[], { shape: 'questions-2' })
const collapsed = atom({ plugin: 'ticket-desk', key: 'collapsed' } as const, { ticket: false, questions: false } as Collapsed, { shape: 'collapsed-1' })
const testPlan = atom({ plugin: 'ticket-desk', key: 'testPlan' } as const, { status: 'draft', tests: [] } as TestPlan, { shape: 'testplan-1' })
const team = atom({ plugin: 'ticket-desk', key: 'team' } as const, [] as AgentId[], { shape: 'team-1' })
const workingAc = atom({ plugin: 'ticket-desk', key: 'workingAc' } as const, { status: 'draft', items: [] } as WorkingAc, { shape: 'workingac-1' })
// On: the panel's finished prompts are sent at once. Off: they wait in the message box for Enter.
// Kept in the store too, so the choice carries over to new sessions.
const autoSend = atom({ plugin: 'ticket-desk', key: 'autoSend' } as const, false, { shape: 'autosend-1' })
// On: the panel's prompts ask Claude for a one-line reply, since the panel shows the details.
// Tabs (one phase at a time) or one long page; kept in the store too.
const tabbed = atom({ plugin: 'ticket-desk', key: 'tabbed' } as const, true, { shape: 'tabbed-1' })
// The phase tab the person picked; null follows the current phase.
const tab = atom({ plugin: 'ticket-desk', key: 'tab' } as const, null as 'gather' | 'plan' | 'build' | 'verify' | null, { shape: 'tab-1' })
const shortReplies = atom({ plugin: 'ticket-desk', key: 'shortReplies' } as const, false, { shape: 'shortreplies-1' })
// True while Start over is asking "are you sure?".
const confirmingStartOver = atom({ plugin: 'ticket-desk', key: 'confirmingStartOver' } as const, false, { shape: 'confirm-1' })
// Bumped after a text box is sent, so the box is drawn again empty.
// What the person knows that the ticket doesn't say, one note per line.
const notes = atom({ plugin: 'ticket-desk', key: 'notes' } as const, [] as string[], { shape: 'notes-1' })
// Verify: each agreed AC's check result, and whether the person signed off.
const EMPTY_VERIFY: Verify = { checks: [], signedOff: false }
const verify = atom({ plugin: 'ticket-desk', key: 'verify' } as const, EMPTY_VERIFY, { shape: 'verify-1' })
// A prompt /ticket wants sent: a command can't send one while it runs, so it goes when the turn ends.
const pendingPrompt = atom({ plugin: 'ticket-desk', key: 'pendingPrompt' } as const, null as string | null, { shape: 'pending-1' })
// True while a build that was running is paused, because its AC or plan was reopened.
const buildPaused = atom({ plugin: 'ticket-desk', key: 'buildPaused' } as const, false, { shape: 'buildpaused-1' })
// True while the (demo) build is running.
const building = atom({ plugin: 'ticket-desk', key: 'building' } as const, false, { shape: 'building-1' })
// The question whose answer box is open under it.
const answering = atom({ plugin: 'ticket-desk', key: 'answering' } as const, null as number | null, { shape: 'answering-1' })
const inputRound = atom({ plugin: 'ticket-desk', key: 'inputRound' } as const, 0, { shape: 'inputround-1' })

const SHORT =
  'Reply in one short line, like "AC updated" or "Test added": the panel shows the details. ' +
  "If you couldn't do it, say why in a line or two."
const SHORT_LONG = 'Keep your reply to two or three lines: the panel shows the details.'
const ADD_TEST =
  "Add a test to the plan. If it checks behavior no Working AC covers, or contradicts one, don't add it: " +
  'tell me which AC it conflicts with and suggest the Working AC change instead. The test: '
const AC_SOURCES: { id: AcSource; label: string; icon: string }[] = [
  { id: 'ticket', label: 'ticket', icon: '📋' },
  { id: 'clarified', label: 'clarified', icon: '✏️' },
  { id: 'added', label: 'added', icon: '➕' },
  { id: 'removed', label: 'removed', icon: '➖' },
]
const asSource = (v: unknown): AcSource => (AC_SOURCES.some(s => s.id === v) ? (v as AcSource) : 'added')
const ADDED_SOURCE = { id: 'added' as AcSource, label: 'added', icon: '➕' }
const sourceOf = (id: AcSource) => AC_SOURCES.find(s => s.id === id) ?? ADDED_SOURCE

const LAYERS: { id: Layer; label: string; icon: string }[] = [
  { id: 'be-unit', label: 'Back-end unit', icon: '⚙️' },
  { id: 'be-integration', label: 'Back-end integration', icon: '🔗' },
  { id: 'fe-unit', label: 'Front-end unit', icon: '🧩' },
  { id: 'ui', label: 'UI (Playwright)', icon: '🖥️' },
]
const LAYER_IDS = LAYERS.map(l => l.id)

// Demo only: the question each agent asks once the build starts. Blocking ones pause the agent;
// the rest say what the agent will do unless you object.
const BUILD_QUESTIONS: Record<AgentId, { text: string; category: Category; blocking: boolean }> = {
  'test-writer': { text: 'AC 2 says the refund is reversed. Should the test check the refund record itself, or only the return status?', category: 'product', blocking: true },
  builder: { text: 'If the warehouse marks the return Processing while the cancel is in flight, should the cancel fail, or go through and notify the warehouse?', category: 'product', blocking: true },
  tester: { text: 'There is no local test return in LabelCreated, so I will add one to the seed data. OK?', category: 'other', blocking: false },
  reviewer: { text: 'The Cancel button also shows for Processing returns on mobile. I will treat that as a bug and fix it. OK?', category: 'design', blocking: false },
  'pr-writer': { text: 'I will link the PBI and the answered spikes in the PR description. OK?', category: 'other', blocking: false },
}

// The build team, in the order the agents run. needsPlan: only once the testing plan is approved.
const AGENTS: { id: AgentId; label: string; icon: string; needsPlan: boolean }[] = [
  { id: 'test-writer', label: 'Test writer', icon: '📝', needsPlan: true },
  { id: 'builder', label: 'Builder', icon: '🛠️', needsPlan: false },
  { id: 'tester', label: 'Tester', icon: '🧪', needsPlan: false },
  { id: 'reviewer', label: 'Reviewer', icon: '👀', needsPlan: false },
  { id: 'pr-writer', label: 'PR writer', icon: '📦', needsPlan: false },
]
const asLayer = (v: unknown): Layer => (LAYER_IDS.includes(v as Layer) ? (v as Layer) : 'be-unit')
const numbers = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter(n => Number.isFinite(n)) : [])

// Colors are theme keys, so they follow the app's light or dark mode.
const CATEGORIES: { id: Category; label: string; hint: string; icon: string; color: string }[] = [
  { id: 'code', label: 'In the code', hint: 'Claude can likely look these up', icon: '💻', color: 'suggestion' },
  { id: 'spike', label: 'Needs a spike', hint: 'Try it to find out', icon: '⚗️', color: 'permission' },
  { id: 'product', label: 'Product decision', hint: 'For the PO', icon: '🧭', color: 'claude' },
  { id: 'design', label: 'Design', hint: 'UX, copy, Figma', icon: '🎨', color: 'merged' },
  { id: 'team', label: 'Another team', hint: 'API teams, support, finance', icon: '🤝', color: 'warning' },
  { id: 'other', label: 'Other', hint: '', icon: '❔', color: 'subtle' },
]
const CATEGORY_IDS = CATEGORIES.map(c => c.id)
const iconFor = (q: Question) => CATEGORIES.find(c => c.id === (q.category ?? 'other'))?.icon ?? '❔'
const asCategory = (v: unknown): Category =>
  CATEGORY_IDS.includes(v as Category) ? (v as Category) : 'other'

// Category subheaders over the open questions. Off: one list, still sorted by
// category, with each row's colored dot and the summary strip as the key.
const SHOW_SUBHEADERS = false


const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const paneTitle = (t: Ticket | null) => (t ? `Ticket ${t.id}` : 'Ticket')

// Each ticket's work is saved in the mod's store (kept between sessions), so
// /ticket N picks up where it left off. Only the person's work is saved, not
// which sections are collapsed.
type Eng = Pick<CoreEngineInterface, 'state' | 'store'>
type Saved = {
  ticket: Ticket
  questions: Question[]
  testPlan: TestPlan
  team: AgentId[]
  workingAc: WorkingAc
  notes?: string[]
  verify?: Verify
  building?: boolean
  buildPaused?: boolean
  savedAt: string
}
const storeKey = (id: string) => `ticket:${id}`
// What Start over cleared, kept until the next Start over, so it can be undone.
const undoKey = (id: string) => `undo:${id}`
const persist = async ($: Eng) => {
  const t = await read($, ticket)
  if (!t?.id) return
  const saved: Saved = {
    ticket: t,
    questions: await read($, questions),
    testPlan: await read($, testPlan),
    team: await read($, team),
    workingAc: await read($, workingAc),
    notes: await read($, notes),
    verify: await read($, verify),
    building: await read($, building),
    buildPaused: await read($, buildPaused),
    savedAt: new Date().toISOString(),
  }
  await $.store.set(storeKey(t.id), saved)
}
// update, then save the ticket. Every change to the person's work goes through these.
const putVerify = ($: Eng, fn: (v: Verify) => Verify) => update($, verify, fn).then(() => persist($))
const putNotes = ($: Eng, fn: (v: string[]) => string[]) => update($, notes, fn).then(() => persist($))
const putTicket = ($: Eng, fn: (v: Ticket | null) => Ticket | null) => update($, ticket, fn).then(() => persist($))
// A sign-off in Verify holds only while nothing before it changes: questions, Working AC, plan and team.
const unsign = ($: Eng) => update($, verify, v => (v.signedOff ? { ...v, signedOff: false } : v))
const putQuestions = ($: Eng, fn: (v: Question[]) => Question[]) =>
  update($, questions, fn).then(() => unsign($)).then(() => persist($))
const putTestPlan = ($: Eng, fn: (v: TestPlan) => TestPlan) =>
  update($, testPlan, fn).then(() => unsign($)).then(() => persist($))
const putTeam = ($: Eng, fn: (v: AgentId[]) => AgentId[]) => update($, team, fn).then(() => unsign($)).then(() => persist($))
const putWorkingAc = ($: Eng, fn: (v: WorkingAc) => WorkingAc) =>
  update($, workingAc, fn).then(() => unsign($)).then(() => persist($))

// The ticket's steps, in order. Each is done before the next can be approved.
type Step = { id: 'questions' | 'workingAc' | 'testing' | 'team'; label: string }
const STEPS: Step[] = [
  { id: 'questions', label: 'Questions' },
  { id: 'workingAc', label: 'Working AC' },
  { id: 'testing', label: 'Testing' },
  { id: 'team', label: 'Team' },
]

// The panel's sections, grouped into four phases.
type Phase = { id: 'gather' | 'plan' | 'build' | 'verify'; label: string; what: string }
const PHASES: Phase[] = [
  { id: 'gather', label: 'Gather', what: "what the ticket says, what you know, what's unanswered" },
  { id: 'plan', label: 'Plan', what: "what we'll build and how we'll prove it" },
  { id: 'build', label: 'Build', what: 'who builds it, and their questions' },
  { id: 'verify', label: 'Verify', what: 'did we build what we agreed' },
]

// What changed in the ticket's own AC between two reads of it, one line per change.
export const diffAc = (before: string[], after: string[]) => {
  const out: string[] = []
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const o = before[i]
    const n = after[i]
    if (o !== undefined && n !== undefined && o.trim() !== n.trim()) out.push(`AC ${i + 1} reworded: "${o}" → "${n}"`)
    else if (o === undefined && n !== undefined) out.push(`AC ${i + 1} added: "${n}"`)
    else if (o !== undefined && n === undefined) out.push(`AC ${i + 1} removed: "${o}"`)
  }
  return out
}

// Tests whose covered AC is gone or reworded since the test was planned.
export const staleTests = (tests: Test[], liveAc: number[]) =>
  tests
    .filter(x => x.status !== 'dropped')
    .map(x => {
      const gone = x.covers.filter(n => !liveAc.includes(n))
      const why = gone.length
        ? `AC ${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} no longer in the Working AC`
        : x.flag
      return why ? { n: x.n, why } : null
    })
    .filter((x): x is { n: number; why: string } => x !== null)

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'ticket',
      description: 'Start work on a ticket: /ticket 123',
    })

    await $.tool.register({
      name: 'set_ticket',
      description:
        'Call this once you have read the ticket the person is starting work on, so the Ticket panel shows it, ' +
        'with its description and acceptance criteria as written in the ticket (converted from HTML to plain text, not summarized).',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The ticket number, e.g. "123"' },
          title: { type: 'string', description: 'The ticket title' },
          description: {
            type: 'string',
            description: 'The description as plain text: paragraphs separated by a blank line, list items starting with "- "',
          },
          acceptanceCriteria: {
            type: 'array',
            items: { type: 'string' },
            description: 'Each acceptance criterion, one per item',
          },
        },
        required: ['id', 'title'],
      },
      isDeferred: false,
    })

    await $.tool.register({
      name: 'update_questions',
      description:
        "Keeps the Ticket panel's open questions current. Questions are numbered 1, 2, 3 in the order added.\n" +
        "- add: after reading a ticket, add every question you'd want answered before or while building it, each with a category: " +
        "code (answerable by reading the codebase or linked work items), spike (only answerable by trying something: calling an API, checking a schema, a rough local prototype), product (a PO decision), design (UX, copy, Figma), " +
        'team (another team: API teams, support, finance), other.\n' +
        '- found: when YOU answer a question from your own research, put it here with the answer and where you found it ' +
        '(file:line or work item). The person then confirms it in the panel. Never put your own findings in answered.\n' +
        '- answered: when the PERSON answers a question (in chat or via the Answer button), with a one-line summary.\n' +
        '- reopen: question numbers the person says your finding got wrong.\n' +
        'The panel shows no question numbers: when you talk to the person, name a question by quoting it briefly, never by its number.\n' +
        'Whenever you record an answer (found or answered) and the Working AC exists: if it changes what should be ' +
        'built, suggest the change with update_working_ac in the same turn, with the question number as fromQuestion. ' +
        "If it doesn't, say so in one line.",
      inputSchema: {
        type: 'object',
        properties: {
          add: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'The question, short and plain' },
                category: { type: 'string', enum: CATEGORY_IDS },
              },
              required: ['text', 'category'],
            },
          },
          found: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                n: { type: 'number' },
                answer: { type: 'string', description: 'One-line answer' },
                source: { type: 'string', description: 'Where you found it: file:line or a work item' },
              },
              required: ['n', 'answer', 'source'],
            },
          },
          answered: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                n: { type: 'number' },
                answer: { type: 'string', description: "One-line summary of the person's answer" },
              },
              required: ['n', 'answer'],
            },
          },
          reopen: { type: 'array', items: { type: 'number' } },
        },
      },
      isDeferred: false,
    })

    await $.tool.register({
      name: 'update_working_ac',
      description:
        "Keeps the Ticket panel's Working AC current: the acceptance criteria the person and Claude agree to build, " +
        "which can differ from the ticket's. Criteria are numbered 1, 2, 3 in the order added; tests cover these numbers.\n" +
        '- summary: two or three plain lines on what the ticket is really asking.\n' +
        "- add: new criteria. source 'ticket' for ones copied from the ticket's AC (shown as agreed at once); " +
        "'added' for anything else, e.g. pulled from the description or from an answered question (note says where; " +
        'fromQuestion gives its number). Added ones wait for the person to accept.\n' +
        '- clarify: reword a criterion to make it specific or testable, with a note on what changed. Waits for the person.\n' +
        '- remove: take a criterion out of scope, with a note on why. Waits for the person.\n' +
        'Each criterion should be one testable behavior. Once the person approves the Working AC it is locked: ' +
        'ask them to press Reopen first.',
      inputSchema: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          add: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string' },
                source: { type: 'string', enum: ['ticket', 'added'] },
                note: { type: 'string' },
                fromQuestion: { type: 'number' },
              },
              required: ['text', 'source'],
            },
          },
          clarify: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                n: { type: 'number' },
                text: { type: 'string' },
                note: { type: 'string' },
                fromQuestion: { type: 'number' },
              },
              required: ['n', 'text', 'note'],
            },
          },
          remove: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                n: { type: 'number' },
                note: { type: 'string' },
                fromQuestion: { type: 'number' },
              },
              required: ['n', 'note'],
            },
          },
        },
      },
      isDeferred: false,
    })

    await $.tool.register({
      name: 'update_team',
      description:
        "Adds or removes agents on the Ticket panel's build team, when the person asks. Agents: test-writer, builder, " +
        'tester, reviewer, pr-writer. test-writer needs an approved testing plan. The tester runs the plan\'s ' +
        'Playwright (ui) tests locally; without it they stay planned but unrun. ' +
        'This only lines agents up; nothing runs until the person starts the build.',
      inputSchema: {
        type: 'object',
        properties: {
          add: { type: 'array', items: { type: 'string', enum: AGENTS.map(a => a.id) } },
          remove: { type: 'array', items: { type: 'string', enum: AGENTS.map(a => a.id) } },
        },
      },
      isDeferred: false,
    })

    await $.tool.register({
      name: 'update_test_plan',
      description:
        "Keeps the Ticket panel's testing plan current. Tests are numbered 1, 2, 3 in the order added. " +
        'Layers: be-unit (back-end unit), be-integration (back-end integration), fe-unit (front-end unit), ' +
        'ui (headless UI test with the Playwright CLI). covers lists the acceptance criteria numbers (1-based, as ' +
        'numbered in the panel) the test checks.\n' +
        '- add: new tests. - change: edit a test when the person asks. - remove: tests the person asks to take out.\n' +
        'The person drops tests and approves the plan in the panel; approving keeps every test not dropped. Once the plan is approved it is locked: ' +
        'ask the person to press Reopen first. This only plans tests; never write test code from it unless asked.\n' +
        'Every test must cover at least one agreed AC. A test for behavior no AC covers, or that contradicts one, ' +
        'is refused: suggest the Working AC change first.',
      inputSchema: {
        type: 'object',
        properties: {
          add: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                layer: { type: 'string', enum: LAYER_IDS },
                title: { type: 'string', description: 'What the test checks, one line' },
                covers: { type: 'array', items: { type: 'number' } },
                why: { type: 'string', description: 'Why this test is needed, one short line' },
              },
              required: ['layer', 'title', 'covers'],
            },
          },
          change: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                n: { type: 'number' },
                layer: { type: 'string', enum: LAYER_IDS },
                title: { type: 'string' },
                covers: { type: 'array', items: { type: 'number' } },
                why: { type: 'string' },
              },
              required: ['n'],
            },
          },
          remove: { type: 'array', items: { type: 'number' } },
        },
      },
      isDeferred: false,
    })

    const sendPref = await $.store.get('autoSend')
    if (typeof sendPref === 'boolean') await update($, autoSend, () => sendPref)
    const shortPref = await $.store.get('shortReplies')
    if (typeof shortPref === 'boolean') await update($, shortReplies, () => shortPref)
    const tabbedPref = await $.store.get('tabbed')
    if (typeof tabbedPref === 'boolean') await update($, tabbed, () => tabbedPref)

    const t = await read($, ticket)
    if (t) void $.ui.open({ id: PANE, title: paneTitle(t) })

    return next(e)
  })

  on('command.run', { command: 'ticket' }, async ($, e) => {
    const id = e.args.trim()
    if (!id) return { text: 'Add the ticket number, like /ticket 123' }

    // Save the ticket that was open before switching away from it.
    await persist($)
    await update($, tab, () => null)
    await update($, collapsed, () => ({ ticket: false, notes: false, questions: false, workingAc: false, testing: false, team: false }))

    const saved = (await $.store.get(storeKey(id))) as Saved | undefined
    if (saved?.ticket) {
      await update($, ticket, () => saved.ticket)
      await update($, questions, () => saved.questions ?? [])
      await update($, testPlan, () => saved.testPlan ?? { status: 'draft' as const, tests: [] })
      await update($, team, () => saved.team ?? [])
      await update($, workingAc, () => saved.workingAc ?? { status: 'draft' as const, items: [] as Ac[] })
      await update($, notes, () => saved.notes ?? [])
      await update($, verify, () => saved.verify ?? EMPTY_VERIFY)
      await update($, building, () => saved.building ?? false)
      await update($, buildPaused, () => saved.buildPaused ?? false)
      await $.ui.open({ id: PANE, title: `Ticket ${id}` })
      await update($, pendingPrompt, () =>
          `I'm picking ticket ${id} back up; the panel restored where I left off. Read it again with the Azure ` +
          `DevOps MCP, or \`az boards work-item show --id ${id}\`, and call set_ticket with what it says now. If ` +
          `the description or acceptance criteria changed since the panel's copy, tell me what changed and suggest ` +
          `Working AC changes with update_working_ac. Then tell me in two lines where I left off.`,
      )
      return { text: `Picking ticket ${id} back up.` }
    }

    await update($, ticket, () => ({ id, title: '' }))
    await update($, questions, () => [])
    await update($, testPlan, () => ({ status: 'draft' as const, tests: [] }))
    await update($, team, () => [] as AgentId[])
    await update($, workingAc, () => ({ status: 'draft' as const, items: [] as Ac[] }))
    await update($, notes, () => [] as string[])
    await update($, verify, () => EMPTY_VERIFY)
    await update($, building, () => false)
    await update($, buildPaused, () => false)
    await $.ui.open({ id: PANE, title: `Ticket ${id}` })
    await update($, pendingPrompt, () =>
        `Start work on ticket ${id}. Read it with the Azure DevOps MCP, or \`az boards work-item show --id ${id}\` ` +
        `if that isn't available. Then call set_ticket with its description and acceptance criteria, ` +
        `and give me a short summary. Don't list questions or start coding yet: I'll ask for questions from the panel.`,
    )

    return { text: `Starting ticket ${id}.` }
  })

  // Sends what /ticket left waiting, once the turn the command started has ended.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const text = await read($, pendingPrompt)
    if (text) {
      await update($, pendingPrompt, () => null)
      void $.prompt.submit({ text }).catch(() => undefined)
    }
    return result
  })

  on('tool.call', { tool: 'mcp__ticket-desk__set_ticket' }, async ($, e) => {
    const old = await read($, ticket)
    if (old?.id && old.id !== String(e.id)) {
      return {
        deny:
          `The panel is on ticket ${old.id}. To work on ticket ${String(e.id)}, ask the person to run /ticket ${String(e.id)}, ` +
          `which saves ${old.id} and opens ${String(e.id)} with its own questions and plan.`,
      }
    }
    const acceptance = Array.isArray(e.acceptanceCriteria) ? e.acceptanceCriteria.map(String) : undefined
    // A re-read of the same ticket: anything that changed in its AC is kept until the person marks it handled.
    const hasWorkingAc = (await read($, workingAc)).items.length > 0
    const sameTicket = old?.id === String(e.id) && (old.acceptance?.length ?? 0) > 0 && hasWorkingAc
    const changes = sameTicket ? diffAc(old?.acceptance ?? [], acceptance ?? []) : []
    const acChanges = [...(sameTicket ? old?.acChanges ?? [] : []), ...changes]
    const t: Ticket = {
      id: String(e.id),
      title: String(e.title),
      description: typeof e.description === 'string' ? e.description : undefined,
      acceptance,
      acChanges: acChanges.length ? acChanges : undefined,
    }
    await putTicket($, () => t)
    await $.ui.open({ id: PANE, title: paneTitle(t) })

    const hasWac = hasWorkingAc
    return {
      result:
        `The Ticket panel now shows ${t.id}: ${t.title}.` +
        (changes.length
          ? ` The ticket's acceptance criteria changed since the panel's copy:\n${changes.join('\n')}\n` +
            (hasWac
              ? 'Tell the person, and suggest the Working AC changes these imply with update_working_ac ' +
                '(if the Working AC is approved, ask them to press Reopen first).'
              : 'Tell the person what changed.')
          : '')
    }
  })

  on('tool.call', { tool: 'mcp__ticket-desk__update_questions' }, async ($, e) => {
    const list = <T,>(v: unknown) => (Array.isArray(v) ? (v as T[]) : [])
    const add = list<{ text: string; category?: string } | string>(e.add)
    const found = list<{ n: number; answer: string; source: string }>(e.found)
    const answered = list<{ n: number; answer: string }>(e.answered)
    const reopen = list<number>(e.reopen).map(Number)

    await putQuestions($, qs => {
      let out = qs.map(q => {
        const a = answered.find(x => Number(x.n) === q.n)
        if (a) return { ...q, status: 'answered' as const, answer: String(a.answer) }
        const f = found.find(x => Number(x.n) === q.n)
        if (f) return { ...q, status: 'found' as const, answer: String(f.answer), source: String(f.source) }
        if (reopen.includes(q.n)) return { ...q, status: 'open' as const, answer: undefined, source: undefined }
        return q
      })
      let n = out.reduce((max, q) => Math.max(max, q.n), 0)
      out = [
        ...out,
        ...add.map(item => {
          const text = typeof item === 'string' ? item : String(item.text)
          const category = typeof item === 'string' ? 'other' : asCategory(item.category)
          return { n: ++n, text, category, status: 'open' as const }
        }),
      ]
      return out
    })
    await $.ui.open({ id: PANE, title: paneTitle(await read($, ticket)) })

    const qs = await read($, questions)
    const open = qs.filter(q => q.status === 'open').length
    const check = qs.filter(q => q.status === 'found').length
    const hasWac = (await read($, workingAc)).items.length > 0
    return {
      result:
        `Saved. ${open} open, ${check} waiting for the person to confirm.` +
        ((answered.length || found.length) && hasWac
          ? ' If an answer changes what should be built, suggest the Working AC change now (fromQuestion); if not, say so in one line.'
          : ''),
    }
  })

  on('tool.call', { tool: 'mcp__ticket-desk__update_working_ac' }, async ($, e) => {
    const current = await read($, workingAc)
    if (current.status === 'approved') {
      return { deny: 'The Working AC is approved and locked. Ask the person to press Reopen in the panel first.' }
    }
    const list = <T,>(v: unknown) => (Array.isArray(v) ? (v as T[]) : [])
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined)
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
    const add = list<Record<string, unknown>>(e.add)
    const clarify = list<Record<string, unknown>>(e.clarify)
    const remove = list<Record<string, unknown>>(e.remove)

    await putWorkingAc($, w => {
      // A suggested addition nobody has accepted yet has nothing to go back to: removing it
      // withdraws it, and rewording it just changes the suggestion.
      const pendingAdd = (a: Ac) => a.pending === true && !a.before
      const withdrawn = remove.filter(x => w.items.some(a => a.n === Number(x.n) && pendingAdd(a))).map(x => Number(x.n))
      const original = (a: Ac) => a.before ?? { text: a.text, source: a.source, note: a.note, fromQuestion: a.fromQuestion }
      let items: Ac[] = w.items.filter(a => !withdrawn.includes(a.n)).map(a => {
        const c0 = clarify.find(x => Number(x.n) === a.n)
        if (c0 && str(c0.text) && pendingAdd(a)) {
          return { ...a, text: String(c0.text), note: str(c0.note) ?? a.note, fromQuestion: num(c0.fromQuestion) ?? a.fromQuestion }
        }
        const r = remove.find(x => Number(x.n) === a.n)
        if (r && a.source !== 'removed') {
          return {
            ...a,
            source: 'removed' as const,
            note: str(r.note),
            fromQuestion: num(r.fromQuestion) ?? a.fromQuestion,
            pending: true,
            before: original(a),
          }
        }
        const c = clarify.find(x => Number(x.n) === a.n)
        if (c && str(c.text)) {
          return {
            ...a,
            text: String(c.text),
            source: 'clarified' as const,
            note: str(c.note),
            fromQuestion: num(c.fromQuestion) ?? a.fromQuestion,
            pending: true,
            before: original(a),
          }
        }
        return a
      })
      let n = w.items.reduce((max, a) => Math.max(max, a.n), 0)
      items = [
        ...items,
        ...add
          .filter(x => str(x.text))
          .map(x => {
            const source = x.source === 'ticket' ? ('ticket' as const) : ('added' as const)
            return {
              n: ++n,
              text: String(x.text),
              source,
              note: str(x.note),
              fromQuestion: num(x.fromQuestion),
              pending: source !== 'ticket',
              before: null,
            }
          }),
      ]
      return { ...w, summary: str(e.summary) ?? w.summary, items }
    })
    await $.ui.open({ id: PANE, title: paneTitle(await read($, ticket)) })

    const w = await read($, workingAc)
    const live = w.items.filter(a => a.source !== 'removed' && !a.pending).length
    const waiting = w.items.filter(a => a.pending).length
    return { result: `Saved. ${live} agreed, ${waiting} waiting for the person to accept or reject.` }
  })

  on('tool.call', { tool: 'mcp__ticket-desk__update_team' }, async ($, e) => {
    const ids = AGENTS.map(a => a.id)
    const pick = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is AgentId => ids.includes(x as AgentId)) : [])
    const approved = (await read($, testPlan)).status === 'approved'
    const wanted = pick(e.add)
    const blocked = wanted.filter(id => !approved && AGENTS.find(a => a.id === id)?.needsPlan)
    const add = wanted.filter(id => !blocked.includes(id))
    const remove = pick(e.remove)

    await putTeam($, l => [...l.filter(x => !remove.includes(x)), ...add.filter(x => !l.includes(x))])
    await $.ui.open({ id: PANE, title: paneTitle(await read($, ticket)) })

    const crew = await read($, team)
    const names = AGENTS.filter(a => crew.includes(a.id)).map(a => a.label)
    return {
      result:
        `Team: ${names.length ? names.join(', ') : 'empty'}.` +
        (blocked.length ? ` Not added (the testing plan isn't approved yet): ${blocked.join(', ')}.` : ''),
    }
  })

  on('tool.call', { tool: 'mcp__ticket-desk__update_test_plan' }, async ($, e) => {
    const plan = await read($, testPlan)
    if (plan.status === 'approved') {
      return { deny: 'The testing plan is approved and locked. Ask the person to press Reopen in the panel first.' }
    }
    const list = <T,>(v: unknown) => (Array.isArray(v) ? (v as T[]) : [])
    const add = list<Record<string, unknown>>(e.add)
    const change = list<Record<string, unknown>>(e.change)
    const remove = numbers(e.remove)

    // Every test checks an agreed AC. One that covers none, or an AC that isn't agreed,
    // is new behavior: it belongs in the Working AC first.
    const w = await read($, workingAc)
    const t = await read($, ticket)
    const agreed = w.items.length
      ? w.items.filter(a => a.source !== 'removed' && !(a.pending && !a.before)).map(a => a.n)
      : (t?.acceptance ?? []).map((_, i) => i + 1)
    const offAc = [
      ...add.map(a => ({ title: String(a.title ?? ''), covers: numbers(a.covers) })),
      ...change.filter(c => c.covers !== undefined).map(c => ({ title: `test ${Number(c.n)}`, covers: numbers(c.covers) })),
    ].filter(x => x.covers.length === 0 || x.covers.some(n => !agreed.includes(n)))
    if (offAc.length) {
      return {
        deny:
          `Not added: ${offAc.map(x => `"${x.title}"`).join(', ')} ${offAc.length === 1 ? 'covers' : 'cover'} no agreed ` +
          `acceptance criterion (agreed: ${agreed.join(', ') || 'none'}). A test for new behavior needs a Working AC ` +
          `first: tell the person which AC it conflicts with or is missing, and suggest the change with ` +
          `update_working_ac (the Working AC may need Reopen). Add the test once that AC is accepted.`,
      }
    }

    await putTestPlan($, p => {
      let tests = p.tests
        .filter(x => !remove.includes(x.n))
        .map(x => {
          const ch = change.find(c => Number(c.n) === x.n)
          if (!ch) return x
          return {
            ...x,
            layer: ch.layer !== undefined ? asLayer(ch.layer) : x.layer,
            title: typeof ch.title === 'string' ? ch.title : x.title,
            covers: ch.covers !== undefined ? numbers(ch.covers) : x.covers,
            why: typeof ch.why === 'string' ? ch.why : x.why,
            status: 'proposed' as const,
            flag: undefined,
          }
        })
      let n = p.tests.reduce((max, x) => Math.max(max, x.n), 0)
      tests = [
        ...tests,
        ...add.map(a => ({
          n: ++n,
          layer: asLayer(a.layer),
          title: String(a.title ?? ''),
          covers: numbers(a.covers),
          why: typeof a.why === 'string' ? a.why : undefined,
          status: 'proposed' as const,
        })),
      ]
      return { ...p, tests }
    })
    await $.ui.open({ id: PANE, title: paneTitle(await read($, ticket)) })

    const tests = (await read($, testPlan)).tests.filter(x => x.status !== 'dropped')
    return { result: `Saved. ${tests.length} test${tests.length === 1 ? '' : 's'} in the plan, waiting for the person to review.` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const t = await read($, ticket)
    const qs = await read($, questions)
    const open = qs.filter(q => q.status === 'open')
    const toCheck = qs.filter(q => q.status === 'found')
    const done = qs.filter(q => q.status === 'answered' || q.status === 'skipped')
    const c = await read($, collapsed)
    // Prompts that are complete go through send; ones that end waiting for the person's words
    // (Answer, Edit, Add a test, Suggest a change) always wait in the message box.
    const autoSendOn = await read($, autoSend)
    const shortOn = await read($, shortReplies)
    const tabsOn = await read($, tabbed)
    const toggleTabs = async () => {
      const next = !(await read($, tabbed))
      await update($, tabbed, () => next)
      await $.store.set('tabbed', next)
    }
    const picked = await read($, tab)
    const pickTab = (id: Phase['id']) => update($, tab, () => id)
    const tail = (long = false) => (shortOn ? `\n\n${long ? SHORT_LONG : SHORT}` : '')
    // long: prompts whose reply is the answer itself (a spike, generating questions) get a few lines.
    const send = (p: { text: string }, long = false) => {
      const text = p.text + tail(long)
      return autoSendOn ? $.prompt.submit({ text }) : $.prompt.fill({ text })
    }
    // Prompts that end waiting for the person's words put the reply note first.
    const lead = (text: string) => $.prompt.fill({ text: shortOn ? `Short reply please. ${text}` : text })
    const toggleAutoSend = async () => {
      const next = !(await read($, autoSend))
      await update($, autoSend, () => next)
      await $.store.set('autoSend', next)
    }
    const toggleShort = async () => {
      const next = !(await read($, shortReplies))
      await update($, shortReplies, () => next)
      await $.store.set('shortReplies', next)
    }
    // A text box's Enter is the person's send, so it always goes straight to Claude.
    const round = await read($, inputRound)
    const sendTyped = async (text: string) => {
      await $.prompt.submit({ text: text + tail() })
      await update($, inputRound, n => n + 1)
    }
    const typedAc = (v: string) => (v.trim() ? sendTyped(`Change the working AC: ${v.trim()}`) : undefined)
    const typedTest = (v: string) => (v.trim() ? sendTyped(`${ADD_TEST}${v.trim()}`) : undefined)
    const toggle = (part: keyof Collapsed) => update($, collapsed, x => ({ ...x, [part]: !x[part] }))
    const needsYou = open.length + toCheck.length

    const plan = await read($, testPlan)
    const approved = plan.status === 'approved'
    const liveTests = plan.tests.filter(x => x.status !== 'dropped')
    const droppedTests = plan.tests.filter(x => x.status === 'dropped')
    // Working AC: what we agree to build. Testing and the Reviewer use it once it
    // has anything in it; until then they fall back to the ticket's own AC.
    const wac = await read($, workingAc)
    const wacApproved = wac.status === 'approved'
    const wacPending = wac.items.filter(a => a.pending)
    const wacChanges = wac.items.filter(a => a.source !== 'ticket' && !a.pending).length
    const usingWorking = wac.items.length > 0
    const acList: { n: number; text: string }[] = usingWorking
      ? wac.items.filter(a => a.source !== 'removed' && !(a.pending && !a.before)).map(a => ({
          n: a.n,
          text: a.pending && a.before ? a.before.text : a.text,
        }))
      : (t?.acceptance ?? []).map((text, i) => ({ n: i + 1, text }))
    const acCount = acList.length
    const uncovered = acList.map(a => a.n).filter(ac => !liveTests.some(x => x.covers.includes(ac)))
    // ACs a test may still point at: a pending removal counts until it's accepted.
    const liveAc = usingWorking
      ? wac.items.filter(a => !(a.pending && !a.before) && (a.source !== 'removed' || a.pending)).map(a => a.n)
      : acList.map(a => a.n)
    const stale = staleTests(plan.tests, liveAc)
    const staleWhy = (x: Test) => stale.find(s => s.n === x.n)?.why


    const acceptAc = (a: Ac) =>
      putWorkingAc($, w => ({
        ...w,
        items: w.items.map(x => (x.n === a.n ? { ...x, pending: false, before: null } : x)),
      })).then(async () => {
        // A reworded or removed AC sends the tests that cover it back for review.
        if (!a.before) return
        const reason = a.source === 'removed' ? `AC ${a.n} was removed` : `AC ${a.n} was reworded`
        await putTestPlan($, p => ({
          status: p.tests.some(y => y.covers.includes(a.n) && y.status !== 'dropped') ? ('draft' as const) : p.status,
          tests: p.tests.map(y =>
            y.covers.includes(a.n) && y.status !== 'dropped' ? { ...y, status: 'proposed' as const, flag: reason } : y,
          ),
        }))
      })
    const rejectAc = (a: Ac) =>
      putWorkingAc($, w => ({
        ...w,
        items: a.before
          ? w.items.map(x => (x.n === a.n ? { ...x, ...a.before, pending: false, before: null, fromQuestion: a.before?.fromQuestion } : x))
          : w.items.filter(x => x.n !== a.n),
      }))
    // Approving needs every question settled; reopening sends the testing plan back to draft,
    // since the plan is only approved against an approved Working AC.
    const acChanges = t?.acChanges ?? []
    const clearAcChanges = () => putTicket($, x => (x ? { ...x, acChanges: undefined } : x))
    const acBlocker =
      acChanges.length > 0
        ? "Review the ticket's AC changes first, then press Handled."
        : wacPending.length > 0
        ? "Accept or reject Claude's suggestions first."
        : open.length + toCheck.length > 0
          ? `Settle the ${open.length + toCheck.length} open question${open.length + toCheck.length === 1 ? '' : 's'} first (Answer, Confirm or Not needed).`
          : null
    const approveAc = () => putWorkingAc($, w => ({ ...w, status: 'approved' as const }))
    const pauseBuild = async () => {
      if (!(await read($, building))) return
      await update($, building, () => false)
      await update($, buildPaused, () => true)
    }
    // Reopening the Working AC also clears Verify: the checks were against the old AC.
    const reopenAc = async () => {
      await pauseBuild()
      await putWorkingAc($, w => ({ ...w, status: 'draft' as const }))
      await putTestPlan($, p => ({ ...p, status: 'draft' as const }))
      await putVerify($, () => EMPTY_VERIFY)
    }
    const draftAc = () =>
      send({
        text:
          `Draft the working AC for ticket ${t?.id ?? ''}. Write a two- or three-line summary of what the ticket is ` +
          `really asking. Copy the ticket's acceptance criteria in as source ticket. Then suggest changes with ` +
          `update_working_ac: criteria buried in the description (add, note "from the description"), vague or ` +
          `compound ones made specific and testable (clarify), and anything out of scope (remove).` +
          (qs.some(q => q.status === 'answered') ? ` Use the settled answers in the Questions section too.` : '') +
          ` Then check every criterion for vague wording, things that can't be tested, and missing cases (errors, ` +
          `permissions, empty states, failing halfway) and add a question with update_questions for each problem.`,
      })
    const setTest = (x: Test, status: Test['status']) =>
      putTestPlan($, p => ({
        ...p,
        // Still fits clears the flag and drops any AC it covered that's gone.
        tests: p.tests.map(y =>
          y.n === x.n
            ? status === 'kept'
              ? { ...y, status, flag: undefined, covers: y.covers.filter(n => liveAc.includes(n)) }
              : { ...y, status }
            : y,
        ),
      }))
    const editTest = (x: Test) => lead(`Change test ${x.n} (${x.title}): `)
    // Updates only what the Working AC change touched: flagged tests and ACs with no test.
    // Tests you already kept that aren't flagged are left alone.
    const flaggedTests = liveTests.filter(x => staleWhy(x))
    const updateFlagged = () => {
      const acOf = (n: number) => acList.find(a => a.n === n)?.text ?? '(no longer in the Working AC)'
      const touched = [...new Set([...flaggedTests.flatMap(x => x.covers), ...uncovered])].sort((a, b) => a - b)
      return send({
        text:
          `Update the testing plan for ticket ${t?.id ?? ''} after the Working AC change. Only these need work; ` +
          `leave every other test as it is.\n\n` +
          `Working AC involved:\n${touched.map(n => `${n}. ${acOf(n)}`).join('\n')}\n\n` +
          (flaggedTests.length
            ? `Flagged tests:\n${flaggedTests.map(x => `${x.n}. [${x.layer}] ${x.title} · AC ${x.covers.join(', ') || 'none'} (${staleWhy(x)})`).join('\n')}\n\n`
            : '') +
          (uncovered.length ? `ACs with no test: ${uncovered.join(', ')}\n\n` : '') +
          `For each flagged test: if it still fits, say so and I'll press Still fits. If its title or covers need to change, ` +
          `fix it with update_test_plan change. If it no longer fits any AC, tell me so I can drop it. Add a test for ` +
          `each AC with no test. If a test would need behavior no AC covers, suggest the Working AC change instead. ` +
          `Then list what you changed in a few lines.`,
      })
    }
    const approvePlan = () =>
      putTestPlan($, p => ({
        status: 'approved' as const,
        tests: p.tests.map(y => (y.status === 'proposed' ? { ...y, status: 'kept' as const } : y)),
      }))
    const reopenPlan = async () => {
      await pauseBuild()
      await putTestPlan($, p => ({ ...p, status: 'draft' as const }))
    }
    const planBlocker = !wacApproved
      ? usingWorking
        ? 'Approve the Working AC first.'
        : 'Draft and approve the Working AC first.'
      : stale.length > 0
        ? `Check the ${stale.length} flagged test${stale.length === 1 ? '' : 's'} first (Still fits, Edit or Drop).`
        : null
    const crew = await read($, team)
    const hasTester = crew.includes('tester')
    const uiTests = liveTests.filter(x => x.layer === 'ui')
    const codeTests = liveTests.filter(x => x.layer !== 'ui')
    const addAgent = (id: AgentId) => putTeam($, l => (l.includes(id) ? l : [...l, id]))
    const removeAgent = (id: AgentId) => putTeam($, l => l.filter(x => x !== id))
    const proposePlan = () => {
      const settled = qs.filter(q => q.status === 'answered')
      return send({
        text:
          `Propose a testing plan for ticket ${t?.id ?? ''}. ` +
          (acCount
            ? `${usingWorking ? 'Working acceptance criteria' : 'Acceptance criteria'}, numbered as in the panel:\n` +
              `${acList.map(a => `${a.n}. ${a.text}`).join('\n')}\n`
            : '') +
          (settled.length ? `Settled answers:\n${settled.map(q => `- ${q.text} → ${q.answer}`).join('\n')}\n` : '') +
          `\nLook at the code this ticket touches and its existing tests. We can use back-end unit tests, back-end ` +
          `integration tests, front-end unit tests, and headless UI tests with the Playwright CLI. Add each test with ` +
          `update_test_plan: its layer, a one-line title, the acceptance criteria it covers, and a short why. ` +
          `Pick the lowest layer that proves each thing, cover every acceptance criterion, and tell me if one can't be ` +
          `tested. Don't write any tests yet.`,
      })
    }

    const setStatus = (q: Question, status: Question['status']) =>
      putQuestions($, l => l.map(x => (x.n === q.n ? { ...x, status } : x)))
    // Answer opens a box under the question; pressing it again closes the box.
    const answeringN = await read($, answering)
    const answer = (q: Question) => update($, answering, n => (n === q.n ? null : q.n))
    const answerHere = (q: Question) => update($, answering, n => (n === -q.n ? null : -q.n))
    const typedAnswer = (q: Question) => async (v: string) => {
      if (!v.trim()) return
      await update($, answering, () => null)
      const asker = q.from ? ` from the ${AGENTS.find(a => a.id === q.from)?.label ?? q.from}` : ''
      await sendTyped(
        usingWorking
          ? `Answer to "${q.text}"${asker} (question ${q.n}). If it changes what we build, suggest the Working AC change. My answer: ${v.trim()}`
          : `Answer to "${q.text}"${asker} (question ${q.n}): ${v.trim()}`,
      )
    }
    // A spike: a short throwaway experiment whose result is an answer, never code.
    const tryIt = (q: Question) =>
      send({
        text:
          `Spike: \"${q.text}\" (question ${q.n})\n\n` +
          `Find out by trying it, in a throwaway git worktree, never on my branch. Keep it to about 10 minutes, ` +
          `and don't write production code or tests. Before removing the worktree, save the evidence (command ` +
          `output, screenshots) to spikes/${t?.id ?? 'ticket'}/q${q.n}/ in my main checkout, outside the worktree, and ` +
          `add spikes/ to .git/info/exclude so it's never committed. Then record what you learned with update_questions ` +
          `under found for question ${q.n}, with that folder as the source. ` +
          `Finally remove the worktree, and tell me in a few lines what you tried and what you found.`,
      }, true)
    const wrong = async (q: Question) => {
      await putQuestions($, l =>
        l.map(x => (x.n === q.n ? { ...x, status: 'open' as const, answer: undefined, source: undefined } : x)),
      )
      await lead(`Your finding for "${q.text}" (question ${q.n}) is wrong: `)
    }
    // Notes: saved at once; once there are questions, Claude checks the new note against them.
    const myNotes = await read($, notes)
    const addNote = async (v: string) => {
      const text = v.trim()
      if (!text) return
      await putNotes($, l => [...l, text])
      if (qs.length) {
        await sendTyped(
          `I added a note to ticket ${t?.id ?? ''}: "${text}"\n` +
            `If it settles any open question in the panel, record it under answered, ending with "(from your note)". ` +
            `If it changes what we build, suggest the Working AC change. If it changes nothing, say so in one line.`,
        )
      } else {
        await update($, inputRound, n => n + 1)
      }
    }
    const removeNote = (i: number) => putNotes($, l => l.filter((_, j) => j !== i))

    // Puts the prompt in the message box; the person reads it and presses Enter.
    const generate = () =>
      send({
        text:
          `Read the code for ticket ${t?.id ?? ''} and generate questions. ` +
          `Find the code this ticket touches, plus any linked work items, then list every question you'd want answered ` +
          `before building it with update_questions (add), each with a category (use spike for ones only an experiment can answer)` +
          (qs.length ? `, skipping ones already in the panel` : '') +
          `. Then, for each question the code or work items answer, record it under found with the answer and ` +
          `where you found it (file:line or work item). Leave the rest open. ` +
          (myNotes.length
            ? `\n\nWhat I already know (treat it as true):\n${myNotes.map(x => `- ${x}`).join('\n')}\n` +
              `For any question these notes settle, record it under answered with the answer, ending with "(from your note)". `
            : '') +
          `Finish with a few lines on what you found and who to ask about the rest. Don't start coding yet.`,
      }, true)

    // The demo build: each agent on the team asks its question, back in the Questions section.
    const isBuilding = await read($, building)
    const paused = await read($, buildPaused)
    const agentQs = open.filter(q => q.from)
    const startBuild = async () => {
      await update($, building, () => true)
      await update($, buildPaused, () => false)
      await putQuestions($, l => {
        let n = l.reduce((m, q) => Math.max(m, q.n), 0)
        const asked = AGENTS.filter(a => crew.includes(a.id) && !l.some(q => q.from === a.id))
        return [
          ...l,
          ...asked.map(a => ({ n: ++n, status: 'open' as const, from: a.id, ...BUILD_QUESTIONS[a.id] })),
        ]
      })
    }
    const stopBuild = async () => {
      await update($, building, () => false)
      await update($, buildPaused, () => false)
      await persist($)
    }
    const fine = (q: Question) =>
      putQuestions($, l => l.map(x => (x.n === q.n ? { ...x, status: 'answered' as const, answer: 'OK, go ahead' } : x)))

    // Verify (demo): Run checks gives each agreed AC a result with evidence from the tests that
    // cover it. The person accepts or rejects each one; an unmet AC goes back to the Builder,
    // stays as a known gap, or becomes a question. Sign-off once every AC is settled.
    const ver = await read($, verify)
    const agreedAc = wac.items.filter(a => a.source !== 'removed' && !(a.pending && !a.before))
    const checkOf = (n: number) => ver.checks.find(c => c.n === n)
    const questionOpen = (c: Check) => c.questionN !== undefined && qs.some(q => q.n === c.questionN && (q.status === 'open' || q.status === 'found'))
    const resolved = (c: Check | undefined) =>
      !!c && c.accepted && (c.status === 'met' || c.outcome === 'gap' || (c.outcome === 'question' && !questionOpen(c)))
    const buildDone = isBuilding && agentQs.length === 0
    const checksBy = (covering: Test[]) =>
      covering.some(x => x.layer === 'ui') && crew.includes('tester') ? '🧪 Tester' : crew.includes('reviewer') ? '👀 Reviewer' : '🛠️ Builder'
    const runChecks = () =>
      putVerify($, v => {
        const last = agreedAc[agreedAc.length - 1]?.n
        const checks = agreedAc.map((a): Check => {
          const old = v.checks.find(c => c.n === a.n)
          const covering = liveTests.filter(x => x.covers.includes(a.n))
          if (old && old.status === 'fixing') {
            return { ...old, status: 'met', accepted: false, evidence: [...old.evidence, '✓ Fixed by the Builder; its tests pass now'] }
          }
          if (old) return old
          const fails = a.n === last
          const evidence = covering.length
            ? covering.map((x, i) =>
                fails && i === covering.length - 1
                  ? `✗ ${x.title}: failed in the demo run`
                  : `✓ ${x.title}${x.layer === 'ui' ? ' (Playwright, screenshot saved)' : ''}`,
              )
            : ['No planned test covers this AC; checked by reading the code']
          return { n: a.n, status: fails ? 'notmet' : 'met', evidence, by: checksBy(covering), accepted: false }
        })
        return { checks, signedOff: false }
      })
    const setCheck = (n: number, fn: (c: Check) => Check) =>
      putVerify($, v => ({ ...v, checks: v.checks.map(c => (c.n === n ? fn(c) : c)) }))
    const acceptCheck = (c: Check) => setCheck(c.n, x => ({ ...x, accepted: true }))
    const rejectCheck = (c: Check) =>
      setCheck(c.n, x => ({
        ...x,
        status: x.status === 'met' ? 'notmet' : 'met',
        accepted: true,
        by: '🙋 You',
        evidence: [...x.evidence, x.status === 'met' ? 'You checked it: not met' : 'You checked it: met'],
      }))
    const sendToBuilder = (c: Check) => setCheck(c.n, x => ({ ...x, status: 'fixing', outcome: undefined }))
    const knownGap = (c: Check) => setCheck(c.n, x => ({ ...x, outcome: 'gap' }))
    const acQuestion = async (c: Check) => {
      const a = agreedAc.find(x => x.n === c.n)
      const n = qs.reduce((m, q) => Math.max(m, q.n), 0) + 1
      await putQuestions($, l => [
        ...l,
        { n, status: 'open' as const, category: 'product' as const, text: `AC ${c.n} wasn't met: "${a?.text ?? ''}". Is the AC right, or should it change?` },
      ])
      await setCheck(c.n, x => ({ ...x, outcome: 'question', questionN: n }))
    }
    const signOff = () => putVerify($, v => ({ ...v, signedOff: true }))
    const unsignOff = () => putVerify($, v => ({ ...v, signedOff: false }))
    const unaccepted = ver.checks.filter(c => !c.accepted)
    const undecided = ver.checks.filter(c => c.accepted && c.status === 'notmet' && !c.outcome)
    const fixing = ver.checks.filter(c => c.status === 'fixing')
    const allResolved = agreedAc.length > 0 && agreedAc.every(a => resolved(checkOf(a.n)))
    const verifyNext = !buildDone
      ? 'The build is running (demo).'
      : ver.checks.length === 0
        ? 'Run the checks.'
        : unaccepted.length
          ? `Accept or reject ${count(unaccepted.length, 'check result')}.`
          : undecided.length
            ? `Decide what to do about ${count(undecided.length, 'unmet AC')}.`
            : fixing.length
              ? "Re-run the checks once the Builder's fixes are in."
              : !allResolved
                ? 'Settle the questions Verify raised.'
                : !ver.signedOff
                  ? 'Sign off: verified, ready for PR.'
                  : 'Ready for PR.'

    // Where the ticket stands: each step's state, and the one thing to do next.
    const stepDone: Record<Step['id'], boolean> = {
      questions: qs.length > 0 && needsYou === 0,
      workingAc: wacApproved,
      testing: approved,
      team: crew.length > 0,
    }
    const phaseDone: Record<Phase['id'], boolean> = {
      gather: stepDone.questions,
      plan: wacApproved && approved,
      build: isBuilding && agentQs.length === 0,
      verify: ver.signedOff,
    }
    const current = PHASES.find(ph => !phaseDone[ph.id])?.id
    const shown: Phase['id'] = picked ?? current ?? 'verify'
    const showPhase = (id: Phase['id']) => !tabsOn || shown === id
    const phaseHeader = (id: Phase['id']) => {
      const ph = PHASES.find(x => x.id === id)!
      const i = PHASES.indexOf(ph)
      return (
        <Box key={`phase-${id}`} flexDirection="column">
          <Text size="title" bold color={phaseDone[id] ? 'success' : current === id ? 'suggestion' : undefined} dimColor={!phaseDone[id] && current !== id}>
            {i + 1} · {ph.label}{phaseDone[id] ? ' ✅' : ''}
          </Text>
          <Text dimColor>{ph.what}</Text>
        </Box>
      )
    }

    const nextStep = !t?.title
      ? 'Claude is reading the ticket.'
      : isBuilding && agentQs.length
        ? `Answer ${agentQs.length} question${agentQs.length === 1 ? '' : 's'} from the build team.`
      : qs.length === 0
        ? 'Read the code and generate questions.'
        : toCheck.length
          ? `Check the ${toCheck.length} answer${toCheck.length === 1 ? '' : 's'} Claude found.`
          : open.length
            ? `Settle ${open.length} open question${open.length === 1 ? '' : 's'}.`
            : !usingWorking
              ? 'Draft the Working AC.'
              : acChanges.length
                ? `Review ${acChanges.length} change${acChanges.length === 1 ? '' : 's'} to the ticket's AC in DevOps.`
              : wacPending.length
                ? `Accept or reject ${wacPending.length} Working AC suggestion${wacPending.length === 1 ? '' : 's'}.`
                : !wacApproved
                    ? 'Approve the Working AC.'
                    : plan.tests.length === 0
                      ? 'Propose a testing plan.'
                      : stale.length
                        ? `Check ${stale.length} test${stale.length === 1 ? '' : 's'} whose AC changed.`
                        : !approved
                          ? uncovered.length
                            ? `Cover AC ${uncovered.join(', ')}, or approve the plan without ${uncovered.length === 1 ? 'it' : 'them'}.`
                            : 'Review and approve the testing plan.'
                          : crew.length === 0
                            ? 'Line up the build team.'
                            : isBuilding
                              ? verifyNext
                              : paused
                                ? 'Resume the build.'
                                : 'Ready to build.'
    const readyToBuild = nextStep === 'Ready to build.' || nextStep === 'Resume the build.'
    const savedAt = t?.id ? ((await $.store.get(storeKey(t.id))) as Saved | undefined)?.savedAt : undefined
    const confirming = await read($, confirmingStartOver)
    const undoable = t?.id ? ((await $.store.get(undoKey(t.id))) as Saved | undefined) : undefined
    const askStartOver = () => update($, confirmingStartOver, () => true)
    const cancelStartOver = () => update($, confirmingStartOver, () => false)
    const startOver = async () => {
      if (!t) return
      await update($, confirmingStartOver, () => false)
      const before = (await $.store.get(storeKey(t.id))) as Saved | undefined
      if (before) await $.store.set(undoKey(t.id), before)
      await $.store.delete(storeKey(t.id))
      await update($, ticket, x => (x ? { ...x, acChanges: undefined } : x))
      await update($, questions, () => [])
      await update($, testPlan, () => ({ status: 'draft' as const, tests: [] }))
      await update($, team, () => [] as AgentId[])
      await update($, workingAc, () => ({ status: 'draft' as const, items: [] as Ac[] }))
      await update($, building, () => false)
      await update($, buildPaused, () => false)
      await update($, notes, () => [] as string[])
      await update($, verify, () => EMPTY_VERIFY)
      await persist($)
    }
    const undoStartOver = async () => {
      if (!t || !undoable) return
      await update($, ticket, x => (x ? { ...x, acChanges: undoable.ticket?.acChanges } : x))
      await update($, questions, () => undoable.questions ?? [])
      await update($, testPlan, () => undoable.testPlan ?? { status: 'draft' as const, tests: [] })
      await update($, team, () => undoable.team ?? [])
      await update($, workingAc, () => undoable.workingAc ?? { status: 'draft' as const, items: [] as Ac[] })
      await update($, notes, () => undoable.notes ?? [])
      await update($, verify, () => undoable.verify ?? EMPTY_VERIFY)
      await update($, building, () => undoable.building ?? false)
      await update($, buildPaused, () => undoable.buildPaused ?? false)
      await persist($)
      await $.store.delete(undoKey(t.id))
    }
    const updateFromTicket = () =>
      send({
        text:
          `The acceptance criteria on ticket ${t?.id ?? ''} changed in DevOps:\n${(t?.acChanges ?? []).join('\n')}\n\n` +
          `Suggest the Working AC changes these imply with update_working_ac` +
          (wacApproved ? ` (the Working AC is approved: ask me to press Reopen first)` : '') +
          `. If one needs no change, say why in a line.`,
      })
    const rereadTicket = () =>
      send({
        text:
          `Read ticket ${t?.id ?? ''} again with the Azure DevOps MCP (or az boards work-item show) and call ` +
          `set_ticket with what it says now. If the description or acceptance criteria changed, tell me what ` +
          `changed and suggest Working AC changes with update_working_ac.`,
      })
    const postSpike = (q: Question) =>
      send({
        text:
          `Add a comment to PBI ${t?.id ?? ''} with the result of the spike "${q.text}": ${q.answer}. ` +
          `Include a short summary of what was tried from ${q.source ?? `spikes/${t?.id ?? ''}/q${q.n}/`}, and ` +
          `show me the comment before posting it.`,
      })

    if (!t) {
      return (
        <Box flexDirection="column" gap={1} flexGrow={1} minHeight={e.viewport?.rows} padding={1}>
          <Text bold>No ticket yet</Text>
          <Text dimColor>Type /ticket followed by its number, like /ticket 123.</Text>
        </Box>
      )
    }

    // Needs you: everything waiting on the person, from any phase, with its buttons right here.
    // Each section still holds the record; acting here changes it there.
    const agentOf = (q: Question) => AGENTS.find(a => a.id === q.from)
    const needRow = (key: string, tag: string, text: string, buttons: JSX.Element[], below?: JSX.Element | null) => (
      <Box key={`nu-${key}`} flexDirection="column" gap={1}>
        <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
          <Box flexGrow={1} flexShrink={1}>
            <Text><Text dimColor>{tag} · </Text>{text}</Text>
          </Box>
          <Box flexDirection="row" flexShrink={0} gap={1}>{buttons}</Box>
        </Box>
        {below ?? null}
      </Box>
    )
    const needs: JSX.Element[] = [
      ...(acChanges.length
        ? [needRow('acchg', 'Ticket', `${count(acChanges.length, 'change')} to the ticket's AC in DevOps`, [
            <Button key="nu-acchg-update" variant="primary" onPress={updateFromTicket}>Suggest changes</Button>,
            <Button key="nu-acchg-done" onPress={clearAcChanges}>Handled</Button>,
          ])]
        : []),
      ...toCheck.map(q =>
        needRow(`found-${q.n}`, 'Claude found', `${q.text} → ${q.answer ?? ''}`, [
          <Button key={`nu-ok-${q.n}`} variant="primary" onPress={() => setStatus(q, 'answered')}>Confirm</Button>,
          <Button key={`nu-wrong-${q.n}`} onPress={() => wrong(q)}>That's wrong</Button>,
        ]),
      ),
      ...[...open.filter(q => q.from && q.blocking), ...open.filter(q => !(q.from && q.blocking))].map(q =>
        needRow(
          `q-${q.n}`,
          q.from ? `${agentOf(q)?.icon ?? ''} ${agentOf(q)?.label ?? q.from} asks${q.blocking ? ' (blocking)' : ''}` : 'Question',
          q.text,
          [
            ...(q.from && !q.blocking ? [<Button key={`nu-fine-${q.n}`} variant="primary" onPress={() => fine(q)}>OK</Button>] : []),
            <Button key={`nu-answer-${q.n}`} variant={q.from && !q.blocking ? 'secondary' : 'primary'} onPress={() => answerHere(q)}>Answer</Button>,
            <Button key={`nu-skip-${q.n}`} dimColor onPress={() => setStatus(q, 'skipped')}>Not needed</Button>,
          ],
          answeringN === -q.n ? (
            <Box flexDirection="column" width="100%">
              <Input key={`nu-answer-input-${q.n}-${round}`} placeholder="Your answer…" submitLabel="Send" rows={3} autoFocus onSubmit={typedAnswer(q)} />
            </Box>
          ) : null,
        ),
      ),
      ...wacPending.map(a =>
        needRow(`ac-${a.n}`, 'Working AC', `${a.source === 'removed' ? 'Remove' : a.before ? 'Reword' : 'Add'} AC ${a.n}: ${a.text}`, [
          <Button key={`nu-ac-ok-${a.n}`} variant="primary" onPress={() => acceptAc(a)}>Accept</Button>,
          <Button key={`nu-ac-no-${a.n}`} onPress={() => rejectAc(a)}>Reject</Button>,
        ]),
      ),
      ...plan.tests
        .filter(x => x.status !== 'dropped' && staleWhy(x))
        .map(x =>
          needRow(`test-${x.n}`, 'Testing', `Test ${x.n}: ${x.title} · ${staleWhy(x) ?? ''}`, [
            <Button key={`nu-fits-${x.n}`} variant="primary" onPress={() => setTest(x, 'kept')}>Still fits</Button>,
            <Button key={`nu-drop-${x.n}`} dimColor onPress={() => setTest(x, 'dropped')}>Drop</Button>,
          ]),
        ),
      ...unaccepted
        .filter(c => c.status !== 'fixing')
        .map(c =>
          needRow(`check-${c.n}`, 'Verify', `AC ${c.n}: ${c.by} says ${c.status === 'met' ? 'met' : 'not met'}`, [
            <Button key={`nu-check-ok-${c.n}`} variant="primary" onPress={() => acceptCheck(c)}>Accept</Button>,
            <Button key={`nu-check-no-${c.n}`} onPress={() => rejectCheck(c)}>Reject</Button>,
          ]),
        ),
      ...undecided.map(c =>
        needRow(`unmet-${c.n}`, 'Verify', `AC ${c.n} isn't met`, [
          <Button key={`nu-check-fix-${c.n}`} variant="primary" onPress={() => sendToBuilder(c)}>Send back</Button>,
          <Button key={`nu-check-gap-${c.n}`} onPress={() => knownGap(c)}>Known gap</Button>,
          <Button key={`nu-check-q-${c.n}`} onPress={() => acQuestion(c)}>AC is wrong</Button>,
        ]),
      ),
    ]

    return (
      <Box flexDirection="column" gap={2} flexGrow={1} minHeight={e.viewport?.rows} padding={1}>
        <Box flexDirection="column">
          <Text size="title" bold>PBI: {t.id}{t.title ? ` - ${t.title}` : ''}</Text>
          {!t.title && <Text dimColor>Claude is reading the ticket…</Text>}
        </Box>

        <Box flexDirection="column" gap={1}>
          {tabsOn ? (
            <Box flexDirection="row" flexWrap="wrap" gap={1}>
              {PHASES.map(ph => (
                <Button key={`tab-${ph.id}`} variant={shown === ph.id ? 'primary' : 'secondary'} onPress={() => pickTab(ph.id)}>
                  {`${phaseDone[ph.id] ? '✅' : current === ph.id ? '●' : '○'} ${ph.label}`}
                </Button>
              ))}
            </Box>
          ) : (
          <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
            {PHASES.map((ph, i) => (
              <Text
                key={`step-${ph.id}`}
                bold={current === ph.id}
                color={phaseDone[ph.id] ? 'success' : current === ph.id ? 'suggestion' : undefined}
                dimColor={!phaseDone[ph.id] && current !== ph.id}
              >
                {phaseDone[ph.id] ? '✅' : current === ph.id ? '●' : '○'} {ph.label}{i < PHASES.length - 1 ? '  →' : ''}
              </Text>
            ))}
          </Box>
          )}
          <Text bold color={readyToBuild || nextStep === 'Ready for PR.' ? 'success' : 'suggestion'}>Next: {nextStep}</Text>
          {needs.length > 0 && (
            <Box flexDirection="column" gap={1} borderStyle="round" paddingX={1}>
              <Text bold color="warning">Needs you ({needs.length})</Text>
              {needs}
            </Box>
          )}
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={2}>
            <Text dimColor>
              {savedAt
                ? `Saved for next time · /ticket ${t.id} picks it back up · last saved ${new Date(savedAt).toLocaleString()}`
                : `Saved as you go · /ticket ${t.id} picks it back up`}
            </Text>
            <Box flexDirection="row" flexShrink={0} gap={1}>
              <Button key="auto-send" onPress={toggleAutoSend}>
                {autoSendOn ? '⚡ Prompts send right away' : '✋ Prompts wait for Enter'}
              </Button>
              <Button key="layout" onPress={toggleTabs}>{tabsOn ? '📑 Tabs' : '📜 One page'}</Button>
              <Button key="short-replies" onPress={toggleShort}>
                {shortOn ? '🤐 Short replies' : '💬 Full replies'}
              </Button>
              {!confirming && (
                <Button key="start-over" dimColor onPress={askStartOver}>Start over</Button>
              )}
            </Box>
          </Box>
          {confirming && (
            <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={2}>
              <Text color="warning">Clear this ticket's questions, Working AC, testing plan and team?</Text>
              <Box flexDirection="row" flexShrink={0} gap={1}>
                <Button key="start-over-yes" onPress={startOver}>Yes, start over</Button>
                <Button key="start-over-no" variant="primary" onPress={cancelStartOver}>Cancel</Button>
              </Box>
            </Box>
          )}
          {!confirming && undoable && qs.length === 0 && wac.items.length === 0 && plan.tests.length === 0 && (
            <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={2}>
              <Text dimColor>
                Started over. {count(undoable.questions?.length ?? 0, 'question')},{' '}
                {count(undoable.workingAc?.items.length ?? 0, 'AC')}, {count(undoable.testPlan?.tests.length ?? 0, 'test')} and{' '}
                {count(undoable.team?.length ?? 0, 'agent')} can still be brought back.
              </Text>
              <Button key="undo-start-over" variant="primary" onPress={undoStartOver}>Undo start over</Button>
            </Box>
          )}
        </Box>

        {showPhase('gather') && (
        <Box flexDirection="column" gap={2}>
        {phaseHeader('gather')}
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text size="heading" bold>Ticket</Text>
          <Box flexDirection="row" gap={1}>
            <Button key="reread-ticket" onPress={rereadTicket}>Re-read from DevOps</Button>
            <Button key="toggle-ticket" onPress={() => toggle('ticket')}>{c.ticket ? '▸ Show' : '▾ Hide'}</Button>
          </Box>
        </Box>
        {c.ticket && (
          <Text dimColor>
            {t.acceptance?.length ? `Description and ${t.acceptance.length} acceptance criteria hidden.` : 'Description hidden.'}
          </Text>
        )}

        {!c.ticket && (
          <Box flexDirection="column" gap={2}>
            <Box flexDirection="column" gap={1}>
              <Text bold>Description</Text>
              {t.description ? (
                t.description.split(/\n\s*\n/).map((para, i) => (
                  <Box key={`p-${i}`} flexDirection="column">
                    {para.split('\n').map((line, j) => (
                      <Text key={`l-${i}-${j}`}>
                        {line.trim().startsWith('- ') ? `•  ${line.trim().slice(2)}` : line}
                      </Text>
                    ))}
                  </Box>
                ))
              ) : (
                <Text dimColor>{t.title ? 'No description on this ticket.' : 'Claude is reading the ticket…'}</Text>
              )}
            </Box>

            <Box flexDirection="column" gap={1}>
              <Text bold>Acceptance criteria</Text>
              {t.acceptance && t.acceptance.length > 0 ? (
                t.acceptance.map((ac, i) => (
                  <Text key={`ac-${i}`}><Text dimColor>{i + 1}.</Text> {ac}</Text>
                ))
              ) : (
                <Text dimColor>{t.title ? 'No acceptance criteria on this ticket.' : 'Claude is reading the ticket…'}</Text>
              )}
            </Box>
          </Box>
        )}

        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text size="heading" bold>What I know{myNotes.length ? ` (${myNotes.length})` : ''}</Text>
          <Button key="toggle-notes" onPress={() => toggle('notes')}>{c.notes ? '▸ Show' : '▾ Hide'}</Button>
        </Box>
        {c.notes && (
          <Text dimColor>{myNotes.length ? `${count(myNotes.length, 'note')} hidden.` : 'No notes yet · hidden.'}</Text>
        )}
        {!c.notes && (
          <Box flexDirection="column" gap={1}>
            <Text dimColor>Anything the ticket doesn't say: who to ask, what was agreed, links, limits. Optional.</Text>
            {myNotes.map((x, i) => (
              <Box key={`note-${i}`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                <Box flexGrow={1} flexShrink={1}>
                  <Text>💡 {x}</Text>
                </Box>
                <Box flexShrink={0}>
                  <Button key={`note-remove-${i}`} dimColor onPress={() => removeNote(i)}>Remove</Button>
                </Box>
              </Box>
            ))}
            <Box flexDirection="column" width="100%">
              <Input
                key={`note-input-${round}`}
                placeholder="Add something the ticket doesn't say…"
                submitLabel="Add"
                rows={2}
                onSubmit={addNote}
              />
            </Box>
          </Box>
        )}

        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text size="heading" bold>Questions{needsYou ? ` (${needsYou})` : stepDone.questions ? ' ✅' : ''}</Text>
          <Button key="toggle-questions" onPress={() => toggle('questions')}>{c.questions ? '▸ Show' : '▾ Hide'}</Button>
        </Box>
        {c.questions && (
          <Text dimColor>
            {needsYou ? `${needsYou} need${needsYou === 1 ? 's' : ''} you · hidden.` : 'Questions hidden.'}
          </Text>
        )}

        {!c.questions && (
        <Box flexDirection="column" gap={2}>
        {qs.length === 0 && (
          <Box flexDirection="column" gap={1}>
            <Text dimColor>No questions yet. Claude reads the code this ticket touches and lists what needs answering.</Text>
            <Box flexDirection="row">
              <Button key="generate" variant="primary" onPress={generate}>Read code and generate questions</Button>
            </Box>
          </Box>
        )}
        {(open.length > 0 || toCheck.length > 0) && (
          <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
            {toCheck.length > 0 && (
              <Text key="sum-found" color="success" bold>🔎 {toCheck.length} to check</Text>
            )}
            {CATEGORIES.map(cat => {
              const count = open.filter(q => (q.category ?? 'other') === cat.id).length
              return count > 0 ? (
                <Text key={`sum-${cat.id}`} color={cat.color}>{cat.icon} {count} {cat.label.toLowerCase()}</Text>
              ) : null
            })}
          </Box>
        )}
        {toCheck.length > 0 && (
          <Box flexDirection="column" gap={1}>
            <Text size="heading" bold color="success">🔎 Claude found ({toCheck.length})</Text>
            <Text dimColor>Check these answers before they count.</Text>
            {toCheck.map(q => (
              <Box key={`f-${q.n}`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                  <Text><Text color="success">●</Text> {iconFor(q)} {q.text}</Text>
                  <Text italic>   Claude found: {q.answer}</Text>
                  {q.source && <Text dimColor mono>   {q.source}</Text>}
                </Box>
                <Box flexDirection="row" flexShrink={0} gap={1}>
                  <Button key={`ok-${q.n}`} variant="primary" onPress={() => setStatus(q, 'answered')}>Confirm</Button>
                  <Button key={`wrong-${q.n}`} onPress={() => wrong(q)}>That's wrong</Button>
                </Box>
              </Box>
            ))}
          </Box>
        )}

        {qs.length > 0 && (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            <Text size="heading" bold>Open questions{open.length ? ` (${open.length})` : ''}</Text>
            <Button key="generate-again" onPress={generate}>Read code again</Button>
          </Box>
          {open.length === 0 && (
            <Text dimColor>{qs.length ? 'None left open.' : 'None yet.'}</Text>
          )}
          {CATEGORIES.map(cat => {
            const inCat = open.filter(q => (q.category ?? 'other') === cat.id)
            if (inCat.length === 0) return null
            return (
              <Box key={`cat-${cat.id}`} flexDirection="column" gap={1}>
                {SHOW_SUBHEADERS && (
                  <Text bold color={cat.color}>
                    {cat.icon} {cat.label} ({inCat.length}){cat.hint ? <Text dimColor> · {cat.hint}</Text> : null}
                  </Text>
                )}
                {inCat.map(q => (
                  <Box key={`qwrap-${q.n}`} flexDirection="column" gap={1}>
                  <Box key={`q-${q.n}`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                    <Box flexGrow={1} flexShrink={1}>
                      <Text>
                        <Text color={cat.color}>●</Text> {cat.icon}{' '}
                        {q.from ? <Text bold>{AGENTS.find(a => a.id === q.from)?.icon} {AGENTS.find(a => a.id === q.from)?.label} asks: </Text> : null}
                        {q.text}
                        {q.from && q.blocking ? <Text color="warning"> · blocking</Text> : null}
                      </Text>
                    </Box>
                    <Box flexDirection="row" flexShrink={0} gap={1}>
                      {q.category === 'spike' ? (
                        <Button key={`try-${q.n}`} variant="primary" onPress={() => tryIt(q)}>Try it</Button>
                      ) : null}
                      {q.from && !q.blocking ? (
                        <Button key={`fine-${q.n}`} variant="primary" onPress={() => fine(q)}>OK</Button>
                      ) : null}
                      <Button key={`answer-${q.n}`} variant={q.category === 'spike' ? 'secondary' : 'primary'} onPress={() => answer(q)}>Answer</Button>
                      <Button key={`skip-${q.n}`} dimColor onPress={() => setStatus(q, 'skipped')}>Not needed</Button>
                    </Box>
                  </Box>
                  {answeringN === q.n && (
                    <Box flexDirection="column" width="100%">
                      <Input
                        key={`answer-input-${q.n}-${round}`}
                        placeholder="Your answer…"
                        submitLabel="Send"
                        rows={3}
                        autoFocus
                        onSubmit={typedAnswer(q)}
                      />
                    </Box>
                  )}
                  </Box>
                ))}
              </Box>
            )
          })}
        </Box>
        )}

        {done.length > 0 && (
          <Box flexDirection="column">
            <Text dimColor bold>✅ Settled</Text>
            {done.map(q => (
              <Box key={`d-${q.n}`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                <Box flexGrow={1} flexShrink={1}>
                  <Text dimColor>
                    {q.text} — {q.status === 'answered' ? q.answer : 'not needed'}
                    {q.source ? ` (${q.source})` : ''}
                  </Text>
                </Box>
                {q.category === 'spike' && q.status === 'answered' && (
                  <Box flexShrink={0}>
                    <Button key={`post-${q.n}`} dimColor onPress={() => postSpike(q)}>Post to PBI</Button>
                  </Box>
                )}
              </Box>
            ))}
          </Box>
        )}
        </Box>
        )}

        </Box>
        )}
        {showPhase('plan') && (
        <Box flexDirection="column" gap={2}>
        {phaseHeader('plan')}
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text size="heading" bold>
            Working AC{wacPending.length ? ` (${wacPending.length})` : wacApproved ? ' ✅' : ''}
          </Text>
          <Button key="toggle-wac" onPress={() => toggle('workingAc')}>{c.workingAc ? '▸ Show' : '▾ Hide'}</Button>
        </Box>
        {c.workingAc && (
          <Text dimColor>
            {wac.items.length
              ? `${acCount} criteria · ${wacChanges} change${wacChanges === 1 ? '' : 's'} from the ticket · ${wacApproved ? 'approved' : 'draft'} · hidden.`
              : 'Not drafted yet · hidden.'}
          </Text>
        )}

        {!c.workingAc && (
          <Box flexDirection="column" gap={1}>
            {wac.items.length === 0 ? (
              <Box flexDirection="column" gap={1}>
                <Text dimColor>
                  What we agree to build, which can differ from the ticket. Claude starts from the ticket's AC, pulls in
                  anything buried in the description, and flags vague or missing cases.
                </Text>
                <Box flexDirection="row">
                  <Button key="draft-ac" variant="primary" onPress={draftAc}>Draft working AC</Button>
                </Box>
              </Box>
            ) : (
              <Box flexDirection="column" gap={1}>
                {wac.summary && <Text italic>{wac.summary}</Text>}
                {acChanges.length > 0 && (
                  <Box flexDirection="column" gap={1}>
                    <Text color="warning" bold>⚠️ The ticket's AC changed in DevOps</Text>
                    {acChanges.map((line, i) => (
                      <Text key={`acchg-${i}`} color="warning">   {line}</Text>
                    ))}
                    <Box flexDirection="row" gap={1}>
                      <Button key="acchg-update" variant="primary" onPress={updateFromTicket}>Suggest Working AC changes</Button>
                      <Button key="acchg-done" onPress={clearAcChanges}>Handled</Button>
                    </Box>
                  </Box>
                )}
                {wacChanges > 0 && (
                  <Text dimColor>{wacChanges} change{wacChanges === 1 ? '' : 's'} from the ticket</Text>
                )}

                {wac.items.map(a => {
                  const fromQ = a.fromQuestion ? qs.find(q => q.n === a.fromQuestion)?.text : undefined
                  const src = sourceOf(a.source)
                  const gone = a.source === 'removed'
                  return (
                    <Box key={`ac-${a.n}`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                        <Text>
                          {gone ? (
                            <Text dimColor strikethrough>{a.n}. {a.text}</Text>
                          ) : (
                            <Text>{a.n}. {a.text}</Text>
                          )}
                          <Text dimColor> · {src.icon} {src.label}</Text>
                          {a.pending ? <Text color="suggestion" bold> · Claude suggests</Text> : null}
                        </Text>
                        {(a.note || a.fromQuestion) && (
                          <Text dimColor italic>
                            {'   '}
                            {a.note ?? ''}
                            {fromQ ? `${a.note ? ' · ' : ''}from "${fromQ.length > 50 ? `${fromQ.slice(0, 50)}…` : fromQ}"` : ''}
                          </Text>
                        )}
                        {a.pending && a.before && a.source === 'clarified' && (
                          <Text dimColor>   was: {a.before.text}</Text>
                        )}
                      </Box>
                      {a.pending && !wacApproved && (
                        <Box flexDirection="row" flexShrink={0} gap={1}>
                          <Button key={`ac-ok-${a.n}`} variant="primary" onPress={() => acceptAc(a)}>Accept</Button>
                          <Button key={`ac-no-${a.n}`} onPress={() => rejectAc(a)}>Reject</Button>
                        </Box>
                      )}
                    </Box>
                  )
                })}

                {wacApproved ? (
                  <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                    <Text color="success" bold>✅ Working AC approved</Text>
                    <Box flexDirection="row" alignItems="center" gap={1}>
                      {approved && <Text dimColor>Reopening sends Testing back to draft</Text>}
                      <Button key="reopen-ac" onPress={reopenAc}>Reopen</Button>
                    </Box>
                  </Box>
                ) : (
                  <Box flexDirection="column" gap={1}>
                    {acBlocker && <Text color="warning">{acBlocker}</Text>}
                    <Box flexDirection="row" gap={1}>
                      {!acBlocker && (
                        <Button key="approve-ac" variant="primary" onPress={approveAc}>Approve working AC</Button>
                      )}
                    </Box>
                    <Box flexDirection="column" width="100%">
                      <Input
                        key={`ac-input-${round}`}
                        placeholder="Suggest a change to the Working AC…"
                        submitLabel="Send"
                        rows={3}
                        onSubmit={typedAc}
                      />
                    </Box>
                  </Box>
                )}
              </Box>
            )}
          </Box>
        )}

        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text size="heading" bold>Testing{stale.length ? ` (${stale.length})` : approved ? ' ✅' : ''}</Text>
          <Button key="toggle-testing" onPress={() => toggle('testing')}>{c.testing ? '▸ Show' : '▾ Hide'}</Button>
        </Box>
        {c.testing && (
          <Text dimColor>
            {liveTests.length
              ? `${liveTests.length} test${liveTests.length === 1 ? '' : 's'} · ${approved ? 'approved' : 'draft'} · hidden.`
              : 'No plan yet · hidden.'}
          </Text>
        )}

        {!c.testing && (
          <Box flexDirection="column" gap={2}>
            {plan.tests.length === 0 ? (
              <Box flexDirection="column" gap={1}>
                <Text dimColor>No testing plan yet. Claude proposes one from the acceptance criteria and the code.</Text>
                <Box flexDirection="row">
                  <Button key="propose-plan" variant="primary" onPress={proposePlan}>Propose testing plan</Button>
                </Box>
              </Box>
            ) : (
              <Box flexDirection="column" gap={2}>
                {acCount > 0 && (
                  <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
                    <Text bold>Coverage:</Text>
                    {acList.map(a => a.n).map(ac => (
                      <Text key={`cov-${ac}`} color={uncovered.includes(ac) ? 'warning' : 'success'}>
                        AC {ac} {uncovered.includes(ac) ? '⚠️' : '✅'}
                      </Text>
                    ))}
                  </Box>
                )}
                {uncovered.length > 0 && (
                  <Text color="warning">
                    {uncovered.length === 1 ? `AC ${uncovered[0]} has` : `ACs ${uncovered.join(', ')} have`} no test yet.
                  </Text>
                )}

                {LAYERS.map(layer => {
                  const inLayer = liveTests.filter(x => x.layer === layer.id)
                  if (inLayer.length === 0) return null
                  return (
                    <Box key={`layer-${layer.id}`} flexDirection="column" gap={1}>
                      <Text size="heading" bold>{layer.icon} {layer.label} ({inLayer.length})</Text>
                      {inLayer.map(x => (
                        <Box key={`t-${x.n}`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                            <Text>
                              {x.n}. {x.title}
                              {x.covers.length ? <Text dimColor> · AC {x.covers.join(', ')}</Text> : null}
                            </Text>
                            {x.why && <Text dimColor italic>   {x.why}</Text>}
                            {staleWhy(x) && <Text color="warning">   ⚠️ {staleWhy(x)}: check this test still fits</Text>}
                            {x.layer === 'ui' && (
                              hasTester
                                ? <Text dimColor>   🧪 Run locally by the Tester</Text>
                                : <Text color="warning">   🧪 Needs the Tester to run (not on the team)</Text>
                            )}
                          </Box>
                          {!approved && (
                            <Box flexDirection="row" flexShrink={0} gap={1}>
                              {staleWhy(x) && (
                                <Button key={`fits-${x.n}`} variant="primary" onPress={() => setTest(x, 'kept')}>Still fits</Button>
                              )}
                              <Button key={`edit-${x.n}`} onPress={() => editTest(x)}>Edit</Button>
                              <Button key={`drop-${x.n}`} dimColor onPress={() => setTest(x, 'dropped')}>Drop</Button>
                            </Box>
                          )}
                        </Box>
                      ))}
                    </Box>
                  )
                })}

                {droppedTests.length > 0 && (
                  <Box flexDirection="column">
                    <Text dimColor bold>Dropped</Text>
                    {droppedTests.map(x => (
                      <Box key={`dt-${x.n}`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                        <Box flexGrow={1} flexShrink={1}>
                          <Text dimColor strikethrough>{x.n}. {x.title}</Text>
                        </Box>
                        {!approved && (
                          <Button key={`restore-${x.n}`} dimColor onPress={() => setTest(x, 'proposed')}>Restore</Button>
                        )}
                      </Box>
                    ))}
                  </Box>
                )}

                {approved ? (
                  <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                    <Text color="success" bold>✅ Plan approved</Text>
                    <Box flexDirection="row" flexShrink={0} gap={1}>
                      <Button key="reopen-plan" onPress={reopenPlan}>Reopen</Button>
                    </Box>
                  </Box>
                ) : (
                  <Box flexDirection="column" gap={1}>
                    {planBlocker && <Text color="warning">{planBlocker}</Text>}
                    <Box flexDirection="row" gap={1}>
                      {!planBlocker && (
                        <Button key="approve-plan" variant="primary" onPress={approvePlan}>Approve plan</Button>
                      )}
                      {(flaggedTests.length > 0 || uncovered.length > 0) && (
                        <Button key="update-flagged" variant={wacApproved ? 'primary' : 'secondary'} onPress={updateFlagged}>
                          Update what changed
                        </Button>
                      )}
                    </Box>
                    <Box flexDirection="column" width="100%">
                      <Input
                        key={`test-input-${round}`}
                        placeholder="Add a test to the plan…"
                        submitLabel="Send"
                        rows={3}
                        onSubmit={typedTest}
                      />
                    </Box>
                    <Text dimColor italic>
                      Testing something no AC covers? That's new behavior: change the Working AC first, then add its test.
                    </Text>
                  </Box>
                )}
              </Box>
            )}
          </Box>
        )}

        </Box>
        )}
        {showPhase('build') && (
        <Box flexDirection="column" gap={2}>
        {phaseHeader('build')}
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text size="heading" bold>Team{crew.length ? ` (${crew.length})` : ''}</Text>
          <Button key="toggle-team" onPress={() => toggle('team')}>{c.team ? '▸ Show' : '▾ Hide'}</Button>
        </Box>
        {c.team && (
          <Text dimColor>{crew.length ? `${crew.length} agent${crew.length === 1 ? '' : 's'} lined up · hidden.` : 'No agents yet · hidden.'}</Text>
        )}

        {!c.team && (
          <Box flexDirection="column" gap={1}>
            <Text dimColor>In run order. Nothing runs until you start the build.</Text>
            {crew.length === 0 && <Text dimColor>No agents yet.</Text>}

            {AGENTS.filter(a => crew.includes(a.id)).map((a, i) => {
              const what =
                a.id === 'test-writer'
                  ? `Writes ${codeTests.length ? `the ${codeTests.length}` : 'the'} planned tests first`
                  : a.id === 'builder'
                    ? crew.includes('test-writer')
                      ? 'Writes code until tests pass'
                      : 'Writes each planned test, then the code to pass it'
                    : a.id === 'tester'
                      ? `Runs ${uiTests.length ? `${uiTests.length} ` : ''}Playwright test${uiTests.length === 1 ? '' : 's'}, screenshots, steps`
                      : a.id === 'reviewer'
                        ? `Checks against ${acCount ? `the ${acCount}` : 'the'} ACs, asks you`
                        : `Opens the PR, links PBI ${t.id}`
              const waiting = a.needsPlan && !approved
              const asking = open.find(q => q.from === a.id && q.blocking)
              return (
                <Box key={`agent-${a.id}`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                  <Box flexGrow={1} flexShrink={1}>
                    <Text wrap="truncate-end">
                      <Text bold>{i + 1}. {a.icon} {a.label}</Text>
                      <Text dimColor> · {what}</Text>
                      {waiting ? <Text color="warning"> · waits for the plan to be approved again</Text> : null}
                      {isBuilding && !waiting ? (
                        asking ? <Text color="warning"> · waiting on your answer</Text> : <Text color="success"> · working</Text>
                      ) : null}
                      {paused && !waiting ? <Text color="warning"> · paused</Text> : null}
                    </Text>
                  </Box>
                  <Box flexShrink={0}>
                    <Button key={`remove-${a.id}`} dimColor onPress={() => removeAgent(a.id)}>Remove</Button>
                  </Box>
                </Box>
              )
            })}

            {AGENTS.some(a => !crew.includes(a.id)) && (
              <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap={1}>
                <Text dimColor>Add:</Text>
                {AGENTS.filter(a => !crew.includes(a.id)).map(a =>
                  a.needsPlan && !approved ? null : (
                    <Button key={`add-${a.id}`} onPress={() => addAgent(a.id)}>{`${a.icon} ${a.label}`}</Button>
                  ),
                )}
              </Box>
            )}
            {!approved && AGENTS.some(a => a.needsPlan && !crew.includes(a.id)) && (
              <Text dimColor>Approve the testing plan to add the Test writer.</Text>
            )}
            {crew.length > 0 && (
              <Box flexDirection="row" alignItems="center" gap={1}>
                {isBuilding ? (
                  <Button key="stop-build" onPress={stopBuild}>Stop build</Button>
                ) : readyToBuild ? (
                  <Button key="start-build" variant="primary" onPress={startBuild}>{paused ? 'Resume build' : 'Start build'}</Button>
                ) : null}
                <Text dimColor>
                  {isBuilding
                    ? 'Demo: the agents ask their questions in Questions.'
                    : paused
                      ? readyToBuild
                        ? 'Paused while the plan was reopened. Resume when you are ready.'
                        : 'Paused: approve the Working AC and plan again to resume.'
                      : readyToBuild
                        ? 'Demo: no code is written.'
                        : 'Finish the steps above first.'}
                </Text>
              </Box>
            )}
          </Box>
        )}

        </Box>
        )}
        {showPhase('verify') && (
        <Box flexDirection="column" gap={2}>
        {phaseHeader('verify')}
        <Box flexDirection="column" gap={1}>
          {!wacApproved ? (
            <Text dimColor>Approve the Working AC first: each agreed AC gets checked here.</Text>
          ) : (
            agreedAc.map(a => {
              const c = checkOf(a.n)
              const icon = !c ? '○' : c.status === 'met' ? '✅' : c.status === 'fixing' ? '🔧' : '❌'
              const state = !c
                ? 'not checked yet'
                : c.status === 'fixing'
                  ? 'the Builder is fixing it'
                  : !c.accepted
                    ? `${c.by} says ${c.status === 'met' ? 'met' : 'not met'} · your call`
                    : c.outcome === 'gap'
                      ? 'not met · known gap, noted in the PR'
                      : c.outcome === 'question'
                        ? questionOpen(c) ? 'not met · waiting on the question in Questions' : 'not met · question settled'
                        : `${c.status === 'met' ? 'met' : 'not met'} · checked by ${c.by}`
              return (
                <Box key={`verify-${a.n}`} flexDirection="column">
                  <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={2}>
                    <Box flexGrow={1} flexShrink={1}>
                      <Text>
                        {icon} {a.n}. {a.text}{' '}
                        <Text dimColor={!c || c.accepted} color={c && !c.accepted ? 'suggestion' : undefined}>· {state}</Text>
                      </Text>
                    </Box>
                    {c && !c.accepted && c.status !== 'fixing' ? (
                      <Box flexDirection="row" flexShrink={0} gap={1}>
                        <Button key={`check-ok-${a.n}`} variant="primary" onPress={() => acceptCheck(c)}>Accept</Button>
                        <Button key={`check-no-${a.n}`} onPress={() => rejectCheck(c)}>Reject</Button>
                      </Box>
                    ) : null}
                  </Box>
                  {c?.evidence.map((line, i) => (
                    <Text key={`evidence-${a.n}-${i}`} dimColor>     {line}</Text>
                  ))}
                  {c && c.accepted && c.status === 'notmet' && !c.outcome ? (
                    <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap={1}>
                      <Text dimColor>     Not met:</Text>
                      <Button key={`check-fix-${a.n}`} variant="primary" onPress={() => sendToBuilder(c)}>Send back to the Builder</Button>
                      <Button key={`check-gap-${a.n}`} onPress={() => knownGap(c)}>Known gap</Button>
                      <Button key={`check-q-${a.n}`} onPress={() => acQuestion(c)}>The AC is wrong</Button>
                    </Box>
                  ) : null}
                </Box>
              )
            })
          )}
          {wacApproved && !buildDone && (
            <Text dimColor>Demo: once the build is running and its questions are answered, Run checks fills this in.</Text>
          )}
          {buildDone && !ver.signedOff && (ver.checks.length === 0 || fixing.length > 0) && (
            <Box flexDirection="row" gap={1}>
              <Button key="run-checks" variant="primary" onPress={runChecks}>{ver.checks.length ? 'Re-run checks' : 'Run checks'}</Button>
              <Text dimColor>Demo: made-up results from the planned tests.</Text>
            </Box>
          )}
          {allResolved && !ver.signedOff && (
            <Button key="sign-off" variant="primary" onPress={signOff}>Verified, ready for PR</Button>
          )}
          {ver.signedOff && (
            <Box flexDirection="row" alignItems="center" gap={1}>
              <Text color="success" bold>✅ Verified, ready for PR</Text>
              <Button key="unsign-off" dimColor onPress={unsignOff}>Reopen</Button>
            </Box>
          )}
        </Box>
        </Box>
        )}
      </Box>
    )
  })
}
