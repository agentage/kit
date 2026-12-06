#!/usr/bin/env node
import { runOps } from './ops-commands.js';

// The image entry of the operator commands (ops in the image, bin agentage-data-ops); see docs/data-service.md.
const io = { env: process.env, stdout: process.stdout, stderr: process.stderr };
process.exitCode = await runOps(process.argv.slice(2), io);
