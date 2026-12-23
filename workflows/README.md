# Workflows

Save terminal commands and requests to agents as steps, and run them with one click.

## What it adds

- **Its own screen**: the icon on the activity bar opens it. The side bar lists the offices; pick one
  to see its workflows, create one with **+ New workflow**, and run it with **Run**.
- **Agent page**: the **Workflows** button next to the agent's name opens a menu with the workflows
  of their office. Click one to run it as that agent.
- **Palette**: `⌘P` has **Run workflow: name** for every workflow.
- **Phone**: **Workflows** is on the bar at the bottom, with what is running first. The round button
  runs a workflow, or stops it. When it has a form, or runs as the current agent, the button opens
  it first, to fill in the form and pick who runs it. A tap on the name shows the steps (tap one for
  its output). In an agent's chat, the ⚡ next to the message box has the same list and runs as
  that agent; while one runs, its step and a stop button stay above the box.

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

## Form

A workflow can ask for some values each time it runs, in a form. Add the fields under **Form** in
the editor: a label, one line or several, required or not, and a default value. **Run** (on the
screen, the agent page, the palette or the phone) opens the form first, and the run starts when you
fill it in. The form starts with what you typed last time.

Each field has a name made from its label (`PR link` becomes `pr_link`), shown next to it. Use
`{{name}}` in the steps:

- In an agent request the value goes in as it is.
- In a terminal command `{{name}}` becomes a quoted variable (`"$MINI_OFFICE_INPUT_PR_LINK"`), so the
  value is never read as shell code. The variable is there in every command too. On Windows
  (`cmd.exe`) the quotes, `%` and line breaks of the value become spaces.

```
Form: PR link or Slack request (required)
gh pr diff {{pr_link_or_slack_request}}
Agent: Review this PR ({{pr_link_or_slack_request}}) and list what to fix: {{output}}
```

The card shows the fields, and after a run the values it used. A scheduled run has nobody to fill
the form, so a workflow with a schedule needs a default value in every required field.

## Who runs it

Each workflow has a **Runs as** agent:

- **Current agent** (default): the agent you run it from. On the agent page it is that agent; from
  the screen or the palette it is the agent whose conversation is open.
- **A fixed employee**: always the same agent.

Agent steps use the workflow's agent unless they pick another one. The avatars of the agents show
next to each workflow.

## Schedule

A workflow can also run by itself. Pick it under **Schedule** in the editor:

- **Every day** at a time.
- **Every N minutes or hours**, counted from when the schedule was saved.
- **On days of the week** (pick the days) at a time.

Times are the computer's local time. The card shows the schedule and the next run, and a run the
schedule started has a ⏰ next to its state. Scheduled runs only happen while the app is open: the
ones missed while it was closed are skipped, and so is a run that comes while the last one is still
going. While a workflow has a schedule, the app asks to keep the computer awake (only with "Keep the
computer awake" on in the settings).

Nobody starts a scheduled run, so it can't use the current agent: a scheduled workflow with agent
steps needs a fixed employee in **Runs as** or in each agent step.

## Did it work?

When a run ends, the window shows a toast: green when every step worked (with how long it took),
red when a step failed, with the step, its exit code and a **See output** button. The workflow
card keeps a line with how the last run ended, and the output of the step that failed is already
open. With the window in the background, a system notification says the same. A workflow that
can't start (for example, it needs the current agent and none is open) shows a red toast too.

## Stop

**Stop** kills the running command and everything it started. On an agent step it only stops
waiting; the agent keeps working.
