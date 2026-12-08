#!/usr/bin/env node
import { cliErrorLine, runCli } from "./run.js";

try {
  process.stdout.write(await runCli(process.argv.slice(2)));
} catch (error) {
  process.stderr.write(cliErrorLine(error));
  process.exitCode = 1;
}
