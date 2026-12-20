# Sequences

A sequence is a supervisory walk the server runs: write a tag, wait until the PLC reaches a state, branch, repeat, then finish or fault. The PLC keeps its interlocks. The sequence only commands and waits.

Edit a sequence in the editor's **Sequences** area: pick it in the left tree, add and order steps in the middle, and set each step's tags and limits on the right. Save writes the project's `sequences.json`. The live run is kept on the server, so a browser refresh shows the same step. A save is refused while a sequence is running, held, or waiting.

## Steps

| Step | Does |
|---|---|
| `write` | Writes `tag`. The value is `value`, the current value of `valueTag`, or the tag's number plus `add`. |
| `waitUntil` | Waits until `condition` is true, or faults with `timeout` after `timeoutSeconds`. |
| `wait` | Waits `durationSeconds`. |
| `if` | Runs `then` when `condition` holds, otherwise `else`. |
| `while` | Repeats `steps` while `condition` holds. `maxIterations` and `timeoutSeconds` are required. |
| `repeat` | Runs `steps` `count` times, or the number read from `countTag`. |
| `ask` | Holds until **Sequence: Confirm**, or **Sequence: Abort**. |
| `message` | Sets the text `$sequence` shows. |
| `fault` / `finish` | Ends the run. |

A condition names a tag, an operator (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `truthy`, `falsy`), and a `value` or `valueTag`.

## On a screen

Bind a label to `$sequence` with the sequence id and a field: `status`, `step`, `message`, or `fault`. Put **Sequence: Start**, **Hold**, **Resume**, **Confirm**, and **Abort** on buttons, each naming the same id.

The NEXT BREW example ships a `brew` sequence. On that demo the boiler temperature moves only when you change it on the Machine page, so the wait step finishes after you raise the temperature to the setpoint.

## Run rules

One run of a sequence at a time. A timeout, a failed write, or a project restart leaves the sequence in `fault` with a reason. **Abort** runs the sequence's `abortSteps`, then returns it to idle.
