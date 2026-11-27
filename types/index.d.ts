export type Ticket = {
  id: string
  title: string
  description?: string
  acceptance?: string[]
  // Changes to the ticket's AC found on a re-read, until the person marks them handled.
  acChanges?: string[]
}

export type Category = 'code' | 'spike' | 'product' | 'design' | 'team' | 'other'

export type Question = {
  n: number
  text: string
  status: 'open' | 'found' | 'answered' | 'skipped'
  category?: Category
  answer?: string
  source?: string
  // Asked by a build agent (demo), and whether it waits for the answer.
  from?: AgentId
  blocking?: boolean
}

export type Collapsed = { ticket: boolean; notes?: boolean; questions: boolean; workingAc?: boolean; testing?: boolean; team?: boolean }

export type AcSource = 'ticket' | 'clarified' | 'added' | 'removed'

// One working acceptance criterion. A suggestion from Claude waits as `pending`
// until the person accepts it; `before` is what a rejection restores.
export type Ac = {
  n: number
  text: string
  source: AcSource
  note?: string
  fromQuestion?: number
  pending?: boolean
  before?: { text: string; source: AcSource; note?: string; fromQuestion?: number } | null
}

export type WorkingAc = { status: 'draft' | 'approved'; summary?: string; items: Ac[] }

export type AgentId = 'test-writer' | 'builder' | 'tester' | 'reviewer' | 'pr-writer'

export type Layer = 'be-unit' | 'be-integration' | 'fe-unit' | 'ui'

export type Test = {
  n: number
  layer: Layer
  title: string
  covers: number[]
  why?: string
  status: 'proposed' | 'kept' | 'dropped'
  // Set when an AC this test covers was reworded after the test was planned.
  flag?: string
}

export type TestPlan = { status: 'draft' | 'approved'; tests: Test[] }

declare module 'claude-code' {
  interface PluginState {
    'ticket-desk': {
      ticket: Shaped<Ticket | null>
      questions: Shaped<Question[]>
      collapsed: Shaped<Collapsed>
      testPlan: Shaped<TestPlan>
      team: Shaped<AgentId[]>
      workingAc: Shaped<WorkingAc>
      autoSend: Shaped<boolean>
      shortReplies: Shaped<boolean>
      inputRound: Shaped<number>
      confirmingStartOver: Shaped<boolean>
      // The question whose answer box is open, if any.
      answering: Shaped<number | null>
      // True while the (demo) build is running.
      building: Shaped<boolean>
      // What the person knows that the ticket doesn't say.
      notes: Shaped<string[]>
    }
  }
}
