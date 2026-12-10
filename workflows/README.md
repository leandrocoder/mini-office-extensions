# Workflows

Save terminal commands and requests to agents as steps, and run them with one click.

## What it adds

- **Its own screen**: the icon on the activity bar opens it. The side bar lists the offices; pick one
  to see its workflows, create one with **+ New workflow**, and run it with **Run**.
- **Agent page**: the **Workflows** button next to the agent's name opens a menu with the workflows
  of their office. Click one to run it as that agent.
- **Palette**: `⌘P` has **Run workflow: name** for every workflow.
- **Phone**: the side menu has **Workflows**, with the runs step by step (tap a step for its output)
  and a **Run** button. In an agent's chat, each workflow is a shortcut above the message box
  that runs it as that agent.

## Steps

A workflow is a list of steps that run in order. If one fails, the rest is skipped.

- **Terminal**: a command that runs in the office folder with your login shell. It fails when the
  exit code is not 0, and stops after 30 minutes.
- **Agent**: a request to an employee of the office. It arrives as a request from you and the step
  waits until the agent finishes.

The output of a step goes on to the next one: `{{output}}` in an agent request, or the
`MINI_OFFICE_OUTPUT` variable in a command.

```
npm test
Agent: Fix the failing tests: {{output}}
npm test
```

## Who runs it

Each workflow has a **Runs as** agent:

- **Current agent** (default): the agent you run it from. On the agent page it is that agent; from
  the screen or the palette it is the agent whose conversation is open.
- **A fixed employee**: always the same agent.

Agent steps use the workflow's agent unless they pick another one. The avatars of the agents show
next to each workflow.

## Did it work?

When a run ends, the window shows a toast: green when every step worked (with how long it took),
red when a step failed, with the step, its exit code and a **See output** button. The workflow
card keeps a line with how the last run ended, and the output of the step that failed is already
open. With the window in the background, a system notification says the same. A workflow that
can't start (for example, it needs the current agent and none is open) shows a red toast too.

## Stop

**Stop** kills the running command and everything it started. On an agent step it only stops
waiting; the agent keeps working.
