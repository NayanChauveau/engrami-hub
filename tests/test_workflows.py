import importlib.util
import re
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = sorted((ROOT / '.github' / 'workflows').glob('*.yml'))


def module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'deploy' / f'{name}.py')
    result = importlib.util.module_from_spec(spec)
    sys.modules[name] = result
    spec.loader.exec_module(result)
    return result


SITE = module('site_config').load()


class WorkflowsTest(unittest.TestCase):
    def test_no_workflow_names_the_site(self):
        tokens = [SITE.slug, SITE.slug.split('-')[0], SITE.default_host, str(SITE.directory)]
        for path in WORKFLOWS:
            text = path.read_text(encoding='utf-8').lower()
            for token in tokens:
                self.assertNotIn(token.lower(), text, f'{path.name}: {token}')

    def test_every_workflow_reaching_the_vps_shares_one_concurrency_group(self):
        for path in WORKFLOWS:
            text = path.read_text(encoding='utf-8')
            if 'SSH_HOST' in text:
                self.assertIn('group: ${{ github.repository }}-production', text, path.name)
                self.assertIn('cancel-in-progress: false', text, path.name)

    def test_the_deploy_job_validates_before_any_remote_write(self):
        text = (ROOT / '.github/workflows/deploy.yml').read_text(encoding='utf-8')
        self.assertLess(text.index('deploy/preflight.py'), text.index('deploy/dispatch.py'))


    def test_the_deploy_job_provides_every_deploy_input(self):
        text = (ROOT / '.github/workflows/deploy.yml').read_text(encoding='utf-8')
        job = text[text.index('\n  deploy:\n'):]
        # Every secret by name, the site's own included (scripts/workflow-secrets.mjs).
        site_config = module('site_config')
        for key in site_config.input_keys(SITE):
            # deploy.realtime: the public key is derived from the private one by dispatch.py, never a secret.
            if key in site_config.REALTIME_INPUTS and key not in site_config.REALTIME_SECRETS:
                self.assertNotIn(f'secrets.{key}', job)
                continue
            self.assertRegex(job, rf'\n      {key}: \$\{{\{{', key)

    def test_no_job_gets_the_whole_secrets_context(self):
        for path in WORKFLOWS:
            self.assertNotRegex(path.read_text(encoding='utf-8'), r'toJSON\(\s*secrets\s*\)', path.name)

    def test_a_production_only_secret_is_read_only_by_a_production_job(self):
        # A *_LIVE_* secret (real money) or the admin's reset password: only in a job running in the
        # GitHub environment `production`, which the owner limits to main (deploy/README.md).
        for path in WORKFLOWS:
            text = path.read_text(encoding='utf-8')
            for job in re.split(r'\n  (?=[a-z][a-z0-9_-]*:\n)', text)[1:]:
                if re.search(r'secrets\.(?:[A-Z0-9_]*_)?LIVE(?:_[A-Z0-9_]*)?\b|secrets\.ADMIN_RESET_PASSWORD\b', job):
                    self.assertIn('\n    environment: production\n', job, f'{path.name}: {job.splitlines()[0]}')
        preprod = (ROOT / '.github/workflows/deploy-preprod.yml').read_text(encoding='utf-8')
        self.assertIn('\n    environment: preprod\n', preprod)
        self.assertNotRegex(preprod, r'secrets\.[A-Z0-9_]*LIVE')

    def test_ci_runs_the_browser_tests_with_chromium_and_lighthouse_on_the_release(self):
        text = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        self.assertIn('job: ${{ fromJSON(needs.changes.outputs.jobs) }}', text)
        self.assertIn('node scripts/moteur.mjs ci "$base" >> "$GITHUB_OUTPUT"', text)
        self.assertIn("if: startsWith(matrix.job, 'browser')", text)
        # The browser group runs in parallel parts, one job each: --shard=i/n picks part i of the
        # journeys split by their measured duration (tests/run.mjs, browserParts), not Playwright's shard.
        self.assertIn('pnpm test --group="$group" ${shard:+--shard="$shard"}', text)
        run_text = (ROOT / 'tests/run.mjs').read_text(encoding='utf-8')
        self.assertIn("browserParts('.', total)[index - 1]", run_text)
        weekly = (ROOT / '.github/workflows/performance.yml').read_text(encoding='utf-8')
        # Once a week, on the release pull request (or by hand): not every night.
        self.assertNotIn('schedule:', weekly)
        self.assertIn("startsWith(github.head_ref, 'release/')", weekly)
        self.assertIn("github.head_ref == 'prochaine'", weekly)
        self.assertIn('workflow_dispatch:', weekly)
        self.assertIn('playwright install --with-deps chromium', weekly)
        self.assertIn('pnpm test --group=performance', weekly)
        run = (ROOT / 'tests/run.mjs').read_text(encoding='utf-8')
        self.assertIn("const allGroups = ['static', 'database', 'web', 'browser', 'performance']", run)

    def test_the_tested_images_are_the_published_ones(self):
        # Built once (GitHub Actions minutes count): ci.yml tests the images, then pushes them.
        ci = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        deploy = (ROOT / '.github/workflows/deploy.yml').read_text(encoding='utf-8')
        self.assertNotIn('build-push-action', deploy)
        self.assertIn('    needs: ci\n', deploy)
        self.assertIn('WEB_IMAGE: ${{ needs.ci.outputs.image }}', deploy)
        self.assertIn('OPS_IMAGE: ${{ needs.ci.outputs.ops }}', deploy)
        self.assertIn("publish: ${{ github.ref == 'refs/heads/main' && vars.PRODUCTION_DEPLOY_ENABLED == 'true' }}", deploy)
        self.assertNotIn('push: true', ci)
        self.assertLess(ci.index('python3 deploy/smoke.py'), ci.index('docker push'))
        self.assertEqual(ci.count('if: inputs.publish'), 1)
        # Pushed as they were tested: saved after the smoke test and Trivy, loaded as is.
        self.assertIn('docker save app:ci app:ci-ops', ci)
        self.assertIn('| docker load', ci)
        self.assertNotIn('build-push-action', ci[ci.index('\n  publish:'):])

    def test_a_release_merged_as_tested_is_not_tested_again(self):
        # The tree of a release pull request that passed ci.yml: build, smoke test and deploy only.
        ci = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        self.assertIn('--event pull_request', ci)
        self.assertIn('node scripts/moteur.mjs ci --tested >> "$GITHUB_OUTPUT"', ci)
        self.assertIn("    if: needs.changes.outputs.jobs != '[]'\n", ci)
        container = ci[ci.index('\n  container:'):]
        self.assertNotIn('needs.changes.outputs.jobs', container)

    def test_a_repository_that_does_not_deploy_reruns_no_ci_on_push(self):
        # The kit and a site not yet opened: their pull request already ran ci.yml.
        deploy = (ROOT / '.github/workflows/deploy.yml').read_text(encoding='utf-8')
        job = deploy[deploy.index('\n  ci:\n'):deploy.index('\n  deploy:\n')]
        self.assertIn(
            "    if: vars.PRODUCTION_DEPLOY_ENABLED == 'true' || github.event_name == 'workflow_dispatch'\n",
            job,
        )
        self.assertIn('    needs: ci\n', deploy)
        self.assertIn("vars.PRODUCTION_DEPLOY_ENABLED == 'true' &&\n      needs.ci.outputs.site == 'true'", deploy)

    def test_documentation_alone_deploys_nothing(self):
        deploy = (ROOT / '.github/workflows/deploy.yml').read_text(encoding='utf-8')
        self.assertIn("paths-ignore: ['**.md', 'docs/**']", deploy)

    def test_a_change_to_the_app_alone_deploys_nothing(self):
        # mobile/ is checked by the static group (scripts/workspace-checks.mjs); the site's images
        # are neither rebuilt nor deployed (scripts/moteur.mjs ci prints site=false).
        ci = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        deploy = (ROOT / '.github/workflows/deploy.yml').read_text(encoding='utf-8')
        self.assertIn('value: ${{ jobs.changes.outputs.site }}', ci)
        self.assertIn('site: ${{ steps.plan.outputs.site }}', ci)
        container = ci[ci.index('\n  container:'):]
        self.assertIn("    if: needs.changes.outputs.site == 'true' && needs.changes.outputs.image == ''\n", container)
        self.assertIn("needs.ci.outputs.site == 'true'", deploy)
        self.assertNotIn('mobile/**', deploy)

    def test_a_site_app_reaches_phones_only_after_the_site_it_calls(self):
        # A site's app (mobile/, published by eas-cli) can call a route its site does not serve yet:
        # on 13 December 2026 a preprod update arrived before the site, « Connexion impossible ».
        # Every job publishing it (eas update, eas build) needs the job `site`, which waits until
        # the site's /api/ready gives a commit with this code (deploy/release.py, RELEASE_COMMIT).
        # A site without an app has no such job: nothing to check.
        publishing = re.compile(r'eas-cli@\S*\s+(?:update|build)\b')
        found = []
        for path in WORKFLOWS:
            text = path.read_text(encoding='utf-8')
            jobs = dict(
                (job.split(':', 1)[0].strip(), job)
                for job in re.split(r'\n  (?=[a-z][a-z0-9_-]*:\n)', text.split('\njobs:\n', 1)[-1])
            )
            for name, job in jobs.items():
                if not publishing.search(job):
                    continue
                found.append(f'{path.name}:{name}')
                needs = re.search(r'\n    needs: \[([^\]]*)\]', job)
                self.assertTrue(needs and 'site' in [item.strip() for item in needs.group(1).split(',')],
                                f'{path.name}: le job {name} publie l’app sans attendre le job site')
                self.assertIn('site', jobs, path.name)
                self.assertIn('--commit "$GITHUB_SHA"', jobs['site'], f'{path.name}: job site')
        if (ROOT / 'mobile/eas.json').exists():
            self.assertTrue(found, 'mobile/eas.json sans workflow qui publie l’app')

    def test_the_artifact_backup_is_gone(self):
        # Off-site backups live in infra-traefik (restic to B2); every deploy still dumps the database.
        self.assertFalse((ROOT / '.github' / 'workflows' / 'backup.yml').exists())
        self.assertFalse((ROOT / 'deploy' / 'backup.py').exists())
        self.assertNotIn('backup.py', module('site_config').KIT_FILES)
        self.assertNotIn('BACKUP_ENCRYPTION_KEY', (ROOT / 'site.config.json').read_text(encoding='utf-8'))
        for path in WORKFLOWS:
            text = path.read_text(encoding='utf-8')
            self.assertNotIn('BACKUP_ENCRYPTION_KEY', text, path.name)
            # The two artifacts of the kit, neither with any data: a failed browser part's traces
            # (7 days), and the tested images handed to the publish job of the same run (a day, B8).
            for match in re.finditer(r'upload-artifact@.*\n((?:        .*\n)+)', text):
                block = match.group(1)
                if 'name: images-tested' in block:
                    self.assertEqual(path.name, 'ci.yml')
                    self.assertIn('retention-days: 1', block)
                    continue
                self.assertIn('name: playwright-', block, path.name)
                self.assertIn('retention-days: 7', block, path.name)

    def test_no_workflow_runs_on_a_schedule(self):
        # GitHub Actions minutes are paid (8 December 2026): an hourly monitor alone cost about
        # 720 minutes a month per site. The constant watch is Grafana's (infra-traefik), the
        # Lighthouse budget runs on the release pull request. Only the kit's own workflows: a site
        # may add a schedule of its own, knowing its cost.
        kit = {'admin-reset', 'ci', 'cutover-check', 'deploy-preprod', 'deploy', 'email-test',
               'monitor', 'performance', 'purge-test-data'}
        for path in WORKFLOWS:
            if path.stem in kit:
                self.assertNotRegex(path.read_text(encoding='utf-8'), r'(?m)^\s*schedule:', path.name)

    def test_the_monitor_runs_by_hand_and_alerts_when_it_fails(self):
        # 4 December 2026: GitHub stopped starting the job (billing), and nobody knew for days.
        text = (ROOT / '.github/workflows/monitor.yml').read_text(encoding='utf-8')
        self.assertIn('on:\n  workflow_dispatch:\n', text)
        self.assertIn('  issues: write\n', text)
        opening = text[text.index('- name: Open or comment the alert issue'):]
        self.assertIn('        if: failure()\n', opening[:200])
        self.assertIn('gh issue create --title "$ALERT_TITLE"', opening)
        closing = text[text.index('- name: Close the alert issue'):]
        self.assertIn('        if: success()\n', closing[:200])
        # Closing the issue never fails a healthy run; no new secret for the sites to create.
        self.assertIn('continue-on-error: true', closing)
        self.assertNotIn('secrets.', text)

    def test_one_ci_per_release_the_preprod_deploys_after_the_pull_request_ci(self):
        # 8 December 2026: each release push ran two full CIs at once (the pull request's, and
        # deploy-preprod.yml's own), about 2 $ each. The preprod now waits for the pull request's
        # CI and deploys the images it tested.
        preprod = (ROOT / '.github/workflows/deploy-preprod.yml').read_text(encoding='utf-8')
        on = preprod[preprod.index('\non:\n'):preprod.index('\nconcurrency:')]
        self.assertNotIn('push:', on)
        self.assertIn("  workflow_run:\n    workflows: [CI]\n    types: [completed]\n    branches: ['release/**']\n", on)
        self.assertIn('  workflow_dispatch:', on)
        start = preprod[preprod.index('\n  start:\n'):preprod.index('\n  ci:\n')]
        for condition in (
            "github.event.workflow_run.conclusion == 'success'",
            "github.event.workflow_run.event == 'pull_request'",
            "startsWith(github.event.workflow_run.head_branch, 'release/')",
            'github.event.workflow_run.head_repository.full_name == github.repository',
            "vars.PREPROD_DEPLOY_ENABLED == 'true'",
        ):
            self.assertIn(condition, start)
        # workflow_run runs on the default branch, which the environment preprod refuses: the
        # job only starts this workflow on the release branch, with no secret and no checkout.
        self.assertIn('gh workflow run deploy-preprod.yml -R "$GITHUB_REPOSITORY" --ref "$BRANCH"', start)
        self.assertIn('      actions: write\n', start)
        self.assertNotIn('secrets.', start)
        self.assertNotIn('checkout', start)
        self.assertNotIn('environment:', start)
        job = preprod[preprod.index('\n  ci:\n'):preprod.index('\n  deploy:\n')]
        self.assertIn("github.event_name == 'workflow_dispatch'", job)
        self.assertIn('uses: ./.github/workflows/ci.yml', job)
        deploy = preprod[preprod.index('\n  deploy:\n'):]
        self.assertIn("startsWith(github.ref, 'refs/heads/release/')", deploy)
        self.assertIn('    needs: ci\n', deploy)

    def test_a_scheduled_task_runs_on_demand_on_a_stage_only_without_ci_nor_deploy(self):
        # deploy-preprod.yml, input tache: the name of the task typed in full is the confirmation.
        preprod = (ROOT / '.github/workflows/deploy-preprod.yml').read_text(encoding='utf-8')
        on = preprod[preprod.index('\non:\n'):preprod.index('\nconcurrency:')]
        self.assertRegex(on, r"  workflow_dispatch:\n    inputs:\n      tache:\n(?:        .*\n)*        default: ''$")
        ci = preprod[preprod.index('\n  ci:\n'):preprod.index('\n  deploy:\n')]
        self.assertIn("inputs.tache == ''", ci)
        deploy = preprod[preprod.index('\n  deploy:\n'):preprod.index('\n  task:\n')]
        self.assertIn('    needs: ci\n', deploy)
        task = preprod[preprod.index('\n  task:\n'):]
        for condition in ("github.event_name == 'workflow_dispatch'", "inputs.tache != ''",
                          "vars.PREPROD_DEPLOY_ENABLED == 'true'", "startsWith(github.ref, 'refs/heads/release/')"):
            self.assertIn(condition, task)
        self.assertNotIn('needs:', task)
        self.assertIn('    environment: preprod\n', task)
        self.assertIn('      DEPLOY_STAGE: preprod\n', task)
        self.assertIn('    permissions:\n      contents: read\n    env:\n', task)
        # The input reaches the script as data (environment), never as shell text.
        self.assertIn('      TASK: ${{ inputs.tache }}\n', task)
        self.assertEqual(task.count('inputs.tache'), 2)
        self.assertIn('python3 deploy/dispatch.py "$TASK"', task)
        # The connection's secrets only: no setting of the site is sent.
        self.assertEqual(set(re.findall(r'secrets\.([A-Z_]+)', task)), {
            'SSH_HOST', 'SSH_USER', 'SSH_PORT', 'SSH_KEY', 'SSH_PASSPHRASE', 'SSH_PASSWORD', 'SSH_KNOWN_HOSTS'})
        # Production: its workflow has no such input, and dispatch.py gets no argument there.
        production = (ROOT / '.github/workflows/deploy.yml').read_text(encoding='utf-8')
        self.assertNotIn('inputs.', production)
        self.assertRegex(production, r'python3 deploy/dispatch\.py\n')
        self.assertEqual(module('site_config').load(stage='production').schedules, ())

    def test_a_tree_already_checked_is_not_tested_again_whatever_started_the_run(self):
        # A manual run (deploy-preprod.yml, deploy.yml or ci.yml by hand) reuses a green CI of the
        # same tree, like a push: before, only a push did. « tout » (ci.yml by hand) tests again.
        ci = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        plan = ci[ci.index('      - id: plan\n'):ci.index('      - id: images\n')]
        self.assertLess(plan.index('if [ "$TOUT" != true ]'), plan.index('if [ "$EVENT" = push ]'))
        self.assertIn("TOUT: ${{ inputs.tout == true }}", plan)
        self.assertIn('--workflow ci.yml --event pull_request', plan)
        # A workflow_run's head is the default branch, never the deployed tree.
        self.assertIn('select(.event == "push" or .event == "workflow_dispatch")', plan)
        dispatch = ci[ci.index('  workflow_dispatch:\n'):ci.index('\npermissions:')]
        self.assertIn('      tout:\n', dispatch)
        self.assertIn('        default: false', dispatch)

    def test_the_images_are_named_by_tree_and_reused_once_tested(self):
        # A release pull request publishes its tested images; preprod then production deploy them
        # as they are (no rebuild after the merge: the images the porteur checked in preprod).
        ci = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        self.assertIn('image="ghcr.io/${GITHUB_REPOSITORY,,}:${TREE}"', ci)
        self.assertNotIn(':${GITHUB_SHA}"', ci)
        self.assertIn('value: ${{ jobs.publish.outputs.image || jobs.changes.outputs.image }}', ci)
        self.assertIn('value: ${{ jobs.publish.outputs.ops || jobs.changes.outputs.ops }}', ci)
        images = ci[ci.index('      - id: images\n'):ci.index('\n  quality:')]
        self.assertIn("if: steps.plan.outputs.jobs == '[]' && steps.plan.outputs.site == 'true'", images)
        self.assertIn('docker manifest inspect "$image-ops"', images)
        changes = ci[ci.index('\n  changes:'):ci.index('\n  quality:')]
        self.assertIn('      packages: read\n', changes)
        self.assertNotIn('packages: write', changes)
        container = ci[ci.index('\n  container:'):]
        # Published on a release pull request of this repository, only for a site that deploys.
        for condition in (
            "github.event_name == 'pull_request'",
            "startsWith(github.head_ref, 'release/')",
            'github.event.pull_request.head.repo.full_name == github.repository',
            "(vars.PREPROD_DEPLOY_ENABLED == 'true' || vars.PRODUCTION_DEPLOY_ENABLED == 'true')",
        ):
            self.assertIn(condition, container)
        self.assertEqual(container.count("if: inputs.publish || env.RELEASE_PULL_REQUEST == 'true'"), 1)
        # Named by tree, the image still matches what deploy/release.py accepts (40 hex digits).
        self.assertIn(r"r':[0-9a-f]{40}'", (ROOT / 'deploy/site_config.py').read_text(encoding='utf-8'))

    def test_only_a_job_that_runs_none_of_the_tree_writes_packages(self):
        # Audit of the 8th of December 2026, B8: the token that writes the registry never sits next
        # to the tree's code (its install, its scripts, its Dockerfile, its smoke test). The container
        # job builds and tests with a read token; the publish job pushes what it tested, and checks
        # out nothing, installs nothing, runs no file of the repository.
        ci = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        jobs = ci[ci.index('\njobs:\n'):]
        blocks = dict(
            (block.split(':', 1)[0], block)
            for block in re.split(r'\n  (?=[a-z-]+:\n)', jobs)[1:]
        )
        writers = [name for name, block in blocks.items() if 'packages: write' in block]
        self.assertEqual(writers, ['publish'])
        publish = blocks['publish']
        for forbidden in ('actions/checkout', 'pnpm', 'node ', 'python', 'uses: ./', 'docker build', 'docker run'):
            self.assertNotIn(forbidden, publish, forbidden)
        self.assertIn("    needs: [changes, container]\n", publish)
        self.assertIn("    if: needs.container.outputs.publish == 'true'\n", publish)
        self.assertIn('actions/download-artifact@', publish)
        self.assertIn('docker/login-action@', publish)
        container = blocks['container']
        self.assertIn('    permissions:\n      contents: read\n', container)
        self.assertNotIn('docker/login-action', container)
        self.assertNotIn('docker push', container)
        self.assertIn('actions/upload-artifact@', container)
        # A day is enough: the publish job runs right after, in the same workflow run.
        self.assertIn('retention-days: 1', container)
        # The callers grant packages: write to the whole call, which only publish uses.
        for name in ('deploy.yml', 'deploy-preprod.yml'):
            caller = (ROOT / '.github/workflows' / name).read_text(encoding='utf-8')
            self.assertIn('packages: write', caller, name)

    def test_chromium_comes_from_the_cache_within_a_time_limit_and_a_second_try(self):
        # 8 December 2026: `playwright install --with-deps chromium` took 13 minutes (slow apt
        # mirror) instead of 25 seconds.
        ci = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        quality = ci[ci.index('\n  quality:'):ci.index('\n  modules:')]
        self.assertIn('path: ~/.cache/ms-playwright', quality)
        self.assertIn('key: playwright-${{ runner.os }}-${{ steps.playwright.outputs.version }}', quality)
        install = quality[quality.index('- name: Install Chromium for the browser tests'):]
        install = install[:install.index('- name: pnpm test')]
        self.assertIn('timeout-minutes: 8', install)
        self.assertIn('for attempt in 1 2; do', install)
        self.assertIn('timeout 180 pnpm exec playwright install --with-deps chromium', install)

    def test_a_failed_browser_part_keeps_its_traces_and_the_site_checks_run_with_static(self):
        ci = (ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        quality = ci[ci.index('\n  quality:'):ci.index('\n  modules:')]
        self.assertIn('E2E_REPORT_DIR: ${{ runner.temp }}/playwright', quality)
        upload = quality[quality.index('upload-artifact'):]
        self.assertIn("if: failure() && startsWith(matrix.job, 'browser')", upload)
        self.assertIn('path: ${{ runner.temp }}/playwright', upload)
        # A site's own CI checks (a product's rule map, say), none by default: nothing changes for a
        # site without the script.
        site = quality[quality.index('- name: Site checks (pnpm ci:site)'):]
        self.assertIn("if: matrix.job == 'static 1/2'", site)
        self.assertIn("require('./package.json').scripts?.['ci:site']", site)
        self.assertIn('pnpm run ci:site', site)

    def test_every_image_is_pinned_by_its_digest(self):
        # Security audit of the 8th of December 2026, B8: a tag can be moved; a digest cannot.
        # Renovate keeps the digests up to date (config:recommended, Dockerfile and docker://).
        stages = set()
        unpinned = []
        dockerfile = (ROOT / 'Dockerfile').read_text(encoding='utf-8')
        # The BuildKit frontend is an image too.
        for image in re.findall(r'^# syntax=(\S+)', dockerfile, re.MULTILINE):
            if '@sha256:' not in image:
                unpinned.append(f'Dockerfile: syntax {image}')
        for line in dockerfile.splitlines():
            found = re.match(r'FROM\s+(\S+)(?:\s+AS\s+(\S+))?', line, re.IGNORECASE)
            if not found:
                continue
            image, stage = found.group(1), found.group(2)
            if image not in stages and '@sha256:' not in image:
                unpinned.append(f'Dockerfile: {image}')
            if stage:
                stages.add(stage)
        for path in WORKFLOWS:
            text = path.read_text(encoding='utf-8')
            for line in re.findall(r'docker run [^\n]*', text):
                unpinned.append(f'{path.name}: « {line} » (uses: docker://image@sha256 instead)')
            for image in re.findall(r'uses:\s*docker://(\S+)', text):
                if '@sha256:' not in image:
                    unpinned.append(f'{path.name}: {image}')
        compose = (ROOT / 'docker-compose.prod.yml').read_text(encoding='utf-8')
        for image in re.findall(r'^\s+image:\s*([^$\s]\S*)', compose, re.MULTILINE):
            if '@sha256:' not in image:
                unpinned.append(f'docker-compose.prod.yml: {image}')
        self.assertEqual(unpinned, [])

if __name__ == '__main__':
    unittest.main()
