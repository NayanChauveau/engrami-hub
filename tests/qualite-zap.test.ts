// OWASP ZAP, passive scan of the local production build (scripts/qualite/zap.mjs).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { added, alerts, fromContainer, IMAGE } from '../scripts/qualite/zap.mjs'

void test('the machine’s localhost, seen from the container; any other host left alone', () => {
  assert.equal(fromContainer('http://localhost:3000/fr'), 'http://host.docker.internal:3000/fr')
  assert.equal(fromContainer('http://127.0.0.1:3000'), 'http://host.docker.internal:3000')
  assert.equal(fromContainer('http://localhosted.test'), 'http://localhosted.test')
})

void test('the image is pinned by version and digest', () => {
  assert.match(IMAGE, /:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/)
})

void test('the alerts, by rule, the worst first, their pages merged; new ones against the previous', () => {
  const now = alerts({
    site: [
      {
        alerts: [
          {
            pluginid: '10038',
            alert: 'CSP Header Not Set',
            riskcode: '2',
            instances: [{ uri: 'http://x/fr' }],
          },
          {
            pluginid: '10021',
            alert: 'X-Content-Type-Options Missing',
            riskcode: '1',
            instances: [],
          },
        ],
      },
      {
        alerts: [
          {
            pluginid: '10038',
            alert: 'CSP Header Not Set',
            riskcode: '2',
            instances: [{ uri: 'http://x/en' }],
          },
        ],
      },
    ],
  })
  assert.deepEqual(
    now.map((alert) => [alert.id, alert.risque, alert.pages]),
    [
      ['10038', 'moyen', ['http://x/en', 'http://x/fr']],
      ['10021', 'faible', []],
    ],
  )
  assert.deepEqual(
    added(now, now.slice(1)).map((alert) => alert.id),
    ['10038'],
  )
})

void test('an alert without its name nor a known risk, a report without sites', () => {
  assert.deepEqual(alerts({}), [])
  assert.deepEqual(
    alerts({
      site: [
        {},
        {
          alerts: [
            { pluginid: '1', name: 'Nom', riskcode: '9' },
            { pluginid: '2', riskcode: 'x' },
          ],
        },
      ],
    }).map((alert) => [alert.id, alert.nom, alert.risque, alert.niveau]),
    [
      ['1', 'Nom', 'info', 9],
      ['2', '2', 'info', 0],
    ],
  )
})
