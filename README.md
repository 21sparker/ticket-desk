# ticket-desk

A Claude Code side panel that takes a ticket from questions to a build, in four phases:

1. **Gather**: the ticket, what you know that it doesn't say, and the open questions (Claude answers what the code can; you answer the rest).
2. **Plan**: the Working AC you and Claude agree to build, and a testing plan where every test covers an agreed AC.
3. **Build**: the team of agents. Start build is a demo: each agent asks a question back in Questions. Reopening the AC or plan pauses the build until it's approved again.
4. **Verify**: each agreed AC gets a check with evidence from its tests (a demo for now). You accept or reject each; an unmet AC goes back to the Builder, stays as a known gap, or becomes a question. Sign off when every AC is settled.

A **Needs you** box at the top lists everything waiting on you from any phase, with its buttons. The phases show as tabs, or as one page (the 📑/📜 button).

Run `/ticket 123` to start or pick up a ticket. Buttons send carefully written prompts to Claude, and Claude records its answers through the panel's own tools, so the panel can check them (for example, a test that covers no agreed AC is refused). Work is saved per ticket.

It expects an Azure DevOps connection to read tickets; without one, ask Claude to make up a ticket and call `set_ticket`.

## Install

At the prompt of a terminal session:

```
/plugin install ticket-desk --marketplace 21sparker/ticket-desk
```

Answer `y` to add the marketplace, then pick a scope.

From a shell:

```
claude plugin install ticket-desk --marketplace 21sparker/ticket-desk
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `21sparker/ticket-desk`, then Add plugin.
