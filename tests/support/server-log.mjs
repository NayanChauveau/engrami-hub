// The test server's own log: tests/run.mjs (withServer) copies what the server writes to the suite's
// log, as every process's, and to a file of its own, given to the tests as SERVER_LOG. A test that
// checks what the server wrote (a code never logged) reads that file, never the suite's whole log,
// where other stages write durations and numbers of their own.
import { closeSync, openSync, writeSync } from 'node:fs'

/**
 * Copies a child's stdout and stderr (spawned with pipes) to `suiteFd` and to `file`, chunk by
 * chunk, in the order they come.
 * @param {import('node:child_process').ChildProcess} child
 * @param {number} suiteFd
 * @param {string} file
 */
export function teeOutput(child, suiteFd, file) {
  const own = openSync(file, 'a', 0o600)
  const write = (/** @type {Buffer} */ chunk) => {
    writeSync(suiteFd, chunk)
    writeSync(own, chunk)
  }
  child.stdout?.on('data', write)
  child.stderr?.on('data', write)
  child.once('close', () => closeSync(own))
}
