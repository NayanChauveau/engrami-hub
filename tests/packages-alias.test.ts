import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

// A site's shared packages (packages/<name>/, code it shares with its app) are read by the site as
// its own sources, under `@packages/<name>/...`: no package name, which carries the site's name,
// is written in the site's code. They are compiled with it (they sit inside the project), and the
// Docker build brings their sources (tests/test_runtime_hardening.py).

void test('the site reads a shared package as its own sources, under @packages', () => {
  const config = ts.readConfigFile('tsconfig.json', (path) => ts.sys.readFile(path))
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd())
  assert.deepEqual(options.paths?.['@packages/*'], ['./packages/*'])
})

void test('the site type-checks a shared package that imports its files with their extension', () => {
  const tsconfig = JSON.parse(readFileSync('tsconfig.json', 'utf8')) as {
    compilerOptions: { allowImportingTsExtensions?: boolean; noEmit?: boolean }
  }
  assert.equal(tsconfig.compilerOptions.allowImportingTsExtensions, true)
  assert.equal(tsconfig.compilerOptions.noEmit, true)
})
