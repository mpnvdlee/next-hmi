# When an action fails

Tell the operator whether a write, a recipe or a sign-in worked, and why not.

## Async actions and `$result`

Ten actions wait for an answer from the server, so they can fail: the first five [Machine](action-list.md#machine) actions and all [Session](action-list.md#session) actions. Each has three lists:

| List | Runs |
|---|---|
| **On Success** | The server accepted it |
| **On Failed** | It was refused, took longer than 10 seconds, or the connection dropped |
| **On Settled** | Always, after one of the other two |

In these lists, the source **Action Result** (`$result`) gives you:

| Action | On success | On failure |
|---|---|---|
| **Login User** · **Logout User** | `username`, `groups`, `groupLabels` | `reason` |
| **Write Data Variable** · **Toggle Boolean Variable** | `datasource`, `path` | `datasource`, `path`, `reason` |
| **Edit Value** | `value`, `previous`, `datasource`, `path` | the same, plus `reason` |
| **Recipe: Load** | `result`, `datasetId`, `written`, `total`, `verified`, `failures` | `reason` |
| **Recipe: Save** | `datasetId` | `reason` |
| **Update User** | `username`, `created` | `reason` |
| **Delete User** · **Change Own Password** | `username` | `reason` |

## Reasons

The values of `reason`:

| About | Reasons |
|---|---|
| Permission | `sign_in_required` · `forbidden` · `invalid_credentials` · `wrong_password` · `locked` · `rate_limited` (over 100 a second) |
| The variable | `read_only` · `disabled` · `value_unavailable` · `array_index_out_of_bounds` · `array_state_unavailable` · `not_found` |
| The request | `invalid_value` · `invalid` · `bad_request` · `bad_path` · `bad_field` |
| The connection | `opcua_unreachable` · `write_failed` · `unavailable` · `timeout` · `disconnected` |

`sign_in_required` means the project has **Require sign-in** on and nobody is signed in. See [What the server enforces](users.md#what-the-server-enforces).

> [!TIP]
> An action with all three lists empty does not wait for an answer. That suits a control that writes all the time, like a slider.
