#!/usr/bin/env node
import { main } from "../src/cli.js";

await main(process.argv.slice(2)).catch((error) => {
  process.stderr.write("hive-run: " + (error && error.message ? error.message : String(error)) + "\n");
  process.exit(1);
});
