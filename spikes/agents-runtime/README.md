# Spike: the Copilot runtime on a local MCP endpoint

A throwaway check, not product code. It answers two questions about `@microsoft/copilot-sdk` 2.0.16:

- Can the runtime call a tool of an extension on the local daemon?
- Which hosts does the runtime connect to in one run?

## Run

Start the daemon with the probe extension, then run the script in this folder:

```bash
npm install --no-package-lock
MCP_URL=http://127.0.0.1:4243/mcp/probe node spike.mjs
```

It prints one JSON report and exits 0 when the tool answered with the nonce of the run.

| Variable                   | Meaning                                                                       |
| -------------------------- | ----------------------------------------------------------------------------- |
| `MODEL`                    | the model id; the first of the account when unset                             |
| `ALLOW`                    | the `tools` list of the MCP server; empty means no tool                       |
| `AVAILABLE`                | the `tools.availableTools` list of the session                                |
| `RECORD=1`                 | puts a recorder before the endpoint and prints each request                   |
| `DEFAULTS=1`               | turns on telemetry and the built-in GitHub MCP server, to compare             |
| `VENDOR_URL`, `VENDOR_KEY` | an OpenAI-shaped vendor in place of the sign-in; the key stays in the process |
| `SPIKE_TMP`                | the parent of the runtime home folder                                         |

## Result

- The tool call works through the real daemon. The runtime sends only `POST`, no `Origin` and no `Sec-Fetch-Site`.
- Both allow lists filter: `tools` of the server and `availableTools` of the session.
- With the quiet options, the sign-in mode reaches the model host and `api.github.com`. The vendor mode reaches the vendor only.
- With `DEFAULTS=1` a telemetry host is added.

## Options that matter

- `mode: 'empty'` still connects the built-in GitHub MCP server. Turn it off with `mcp.disabledServers`.
- Telemetry: `github.telemetryEnabled: false` and `COPILOT_TELEMETRY_DISABLED=true`.
- Session sync: the runtime refuses the cli flag `--sync-session=off`. No sync was seen by default, and no off switch was proven.
- `session.rpc.remote.enable()` starts a sync even with `--no-remote-export`, so never call it.
- The default system prompt names built-in tools that the session does not have. Replace it.
