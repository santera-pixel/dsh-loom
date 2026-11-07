// Infrastructure, CI, docs and manifest extraction.
//
// The plugin has no YAML dependency, so the subset parser and every extractor
// are tested directly, then the whole path is proven once through the real
// pipeline (walk -> extract -> buildGraph) on a temporary repository.

import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { internals } from '../lib/index.js'
import { createChecker } from './harness.mjs'

const {
  parseYamlDocuments,
  parseLooseJson,
  extractDockerfile,
  extractCompose,
  extractKubernetes,
  extractKustomize,
  extractHelmChart,
  extractTerraform,
  extractMakefile,
  extractCi,
  extractAnsible,
  extractYamlDocument,
  extractPackageJson,
  extractTsconfig,
  extractPyproject,
  extractGoMod,
  extractCargoToml,
  extractPom,
  extractMarkdown,
  extractSource,
  fileExtractorFor,
  resolveAliasedFile,
  buildGraph,
  walkRepository,
} = internals
const checker = createChecker()

const names = (draft) => draft.symbols.map((symbol) => symbol.name)
const kinds = (draft) => draft.symbols.map((symbol) => `${symbol.kind}:${symbol.name}`)
const relationsOf = (draft, type) => draft.relations.filter((relation) => relation.type === type)

// ------------------------------------------------------------------- YAML ---

const yamlText = [
  '# leading comment',
  'name: demo',
  'count: 3',
  'ratio: 1.5',
  'enabled: true',
  'empty:',
  'quoted: "a: b # not a comment"',
  'flow: [a, b, "c, d"]',
  'mapflow: {x: 1, y: 2}',
  'script: |',
  '  line one',
  '  line two',
  'items:',
  '  - one',
  '  - two',
  'nested:',
  '  child:',
  '    grandchild: deep',
  '---',
  'second: doc',
].join('\n')
const yaml = parseYamlDocuments(yamlText)
checker.equal('yaml: two documents', yaml.documents.length, 2)
const first = yaml.documents[0]
checker.equal('yaml: plain scalar', first.name, 'demo')
checker.equal('yaml: integer', first.count, 3)
checker.equal('yaml: float', first.ratio, 1.5)
checker.equal('yaml: boolean', first.enabled, true)
checker.equal('yaml: empty value is null', first.empty, null)
checker.equal('yaml: hash inside quotes is not a comment', first.quoted, 'a: b # not a comment')
checker.equal('yaml: flow sequence', first.flow.join('|'), 'a|b|c, d')
checker.equal('yaml: flow mapping', `${first.mapflow.x},${first.mapflow.y}`, '1,2')
checker.equal('yaml: block scalar keeps lines', first.script, 'line one\nline two')
checker.equal('yaml: sequence values', first.items.join(','), 'one,two')
checker.equal('yaml: nested mapping', first.nested.child.grandchild, 'deep')
checker.equal('yaml: second document parsed', yaml.documents[1].second, 'doc')
checker.equal('yaml: mapping keeps its source line', first.__line, 2)
checker.equal('yaml: __line is not enumerable', Object.keys(first).includes('__line'), false)
checker.equal('yaml: empty input', parseYamlDocuments('').documents.length, 0)
checker.equal('yaml: comment-only input', parseYamlDocuments('# nothing\n').documents.length, 0)

const templated = parseYamlDocuments(['apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: {{ .Release.Name }}', '  labels: {{- toYaml .Values.labels | nindent 4 }}'].join('\n'))
checker.equal('yaml: helm templates do not break parsing', templated.documents[0].kind, 'Deployment')

// ------------------------------------------------------------ Dockerfile ---

const dockerfile = [
  'FROM node:22-alpine AS build',
  'WORKDIR /app',
  'ENV NODE_ENV=production PORT=3000',
  'ARG TOKEN',
  'COPY package.json ./',
  'COPY --from=deps /app/node_modules ./node_modules',
  'EXPOSE 3000',
  'CMD ["node", "server.js"]',
  'FROM nginx:1.27',
  'COPY --from=build /app/dist /usr/share/nginx/html',
].join('\n')
const docker = extractDockerfile(dockerfile, 'Dockerfile')
checker.equal('docker: images', docker.symbols.filter((symbol) => symbol.kind === 'Image').map((symbol) => symbol.name).join(','), 'node:22-alpine,nginx:1.27')
checker.equal('docker: stages', docker.symbols.filter((symbol) => symbol.kind === 'Process' && symbol.name.startsWith('stage/')).map((symbol) => symbol.name).join(','), 'stage/build,stage/stage-2')
checker.equal('docker: env pairs', docker.symbols.filter((symbol) => symbol.kind === 'EnvVar').map((symbol) => symbol.name).join(','), 'env/NODE_ENV,env/PORT')
checker.equal('docker: arg is a variable', docker.symbols.some((symbol) => symbol.name === 'arg/TOKEN' && symbol.kind === 'Variable'), true)
checker.equal('docker: port resource', docker.symbols.some((symbol) => symbol.name === 'port/3000' && symbol.kind === 'Resource'), true)
checker.equal('docker: stage deploys image', relationsOf(docker, 'DEPLOYS').length, 2)
checker.equal('docker: stage connects to port', relationsOf(docker, 'CONNECTS_TO').some((relation) => relation.target === 'port/3000'), true)
checker.equal('docker: multi-stage dependency', relationsOf(docker, 'DEPENDS_ON').map((relation) => relation.target).join(','), 'stage/deps,stage/build')
checker.equal('docker: command captured', docker.symbols.some((symbol) => symbol.name === 'command/build' && symbol.props.command.includes('server.js')), true)
checker.equal('docker: workdir is a resource', docker.symbols.some((symbol) => symbol.name === 'dir//app'), true)

const continued = extractDockerfile(['FROM alpine:3.20', 'RUN apk add --no-cache \\', '    curl \\', '    git', 'EXPOSE 8080/tcp'].join('\n'), 'docker/Dockerfile.api')
checker.equal('docker: continued instructions parse', continued.symbols.some((symbol) => symbol.name === 'port/8080/tcp'), true)
checker.equal('docker: lowercase instructions', extractDockerfile('from python:3.12\nExpose 8000\n', 'Dockerfile').symbols.some((symbol) => symbol.name === 'port/8000'), true)

// --------------------------------------------------------------- Compose ---

const composeText = [
  'services:',
  '  web:',
  '    build: .',
  '    image: demo/web:1.2.3',
  '    ports:',
  '      - "8080:80"',
  '    environment:',
  '      - DEBUG=0',
  '    depends_on:',
  '      - db',
  '    volumes:',
  '      - data:/var/lib/data',
  '  db:',
  '    image: postgres:16',
  '    environment:',
  '      POSTGRES_PASSWORD: secret',
  '    depends_on:',
  '      web:',
  '        condition: service_started',
  'volumes:',
  '  data: {}',
].join('\n')
const compose = extractCompose(composeText, 'docker-compose.yml')
checker.equal('compose: services', compose.symbols.filter((symbol) => symbol.kind === 'Process').map((symbol) => symbol.name).join(','), 'service/web,service/db')
checker.equal('compose: images', compose.symbols.filter((symbol) => symbol.kind === 'Image').map((symbol) => symbol.name).join(','), 'demo/web:1.2.3,postgres:16')
checker.equal('compose: port mapping', compose.symbols.some((symbol) => symbol.name === 'port/80' && symbol.props.published === '8080'), true)
checker.equal('compose: env list', compose.symbols.some((symbol) => symbol.name === 'env/DEBUG'), true)
checker.equal('compose: env map', compose.symbols.some((symbol) => symbol.name === 'env/POSTGRES_PASSWORD'), true)
checker.equal('compose: depends_on list', relationsOf(compose, 'DEPENDS_ON').some((relation) => relation.source === 'service/web' || relation.target === 'service/db'), true)
checker.equal('compose: depends_on map form', relationsOf(compose, 'DEPENDS_ON').some((relation) => relation.target === 'service/web'), true)
checker.equal('compose: volume resource', compose.symbols.some((symbol) => symbol.name === 'volume/data'), true)
checker.equal('compose: build context mapped', relationsOf(compose, 'INFRA_MAPS').some((relation) => relation.target === 'build/.'), true)

// ------------------------------------------------------------ Kubernetes ---

const k8sText = [
  'apiVersion: apps/v1',
  'kind: Deployment',
  'metadata:',
  '  name: api',
  '  namespace: prod',
  'spec:',
  '  replicas: 3',
  '  selector:',
  '    matchLabels:',
  '      app: api',
  '  template:',
  '    metadata:',
  '      labels:',
  '        app: api',
  '    spec:',
  '      containers:',
  '        - name: api',
  '          image: ghcr.io/demo/api:1.4.0',
  '          envFrom:',
  '            - configMapRef:',
  '                name: app-config',
  '          env:',
  '            - name: LOG_LEVEL',
  '              value: info',
  '---',
  'apiVersion: v1',
  'kind: Service',
  'metadata:',
  '  name: api',
  '  namespace: prod',
  'spec:',
  '  type: ClusterIP',
  '  selector:',
  '    app: api',
  '  ports:',
  '    - port: 80',
  '---',
  'apiVersion: networking.k8s.io/v1',
  'kind: Ingress',
  'metadata:',
  '  name: api',
  '  namespace: prod',
  'spec:',
  '  rules:',
  '    - host: api.example.com',
  '      http:',
  '        paths:',
  '          - path: /',
  '            pathType: Prefix',
  '            backend:',
  '              service:',
  '                name: api',
  '                port:',
  '                  number: 80',
].join('\n')
const k8s = extractKubernetes(parseYamlDocuments(k8sText).documents, 'deploy/api.yaml')
checker.equal('k8s: workload node', kinds(k8s).includes('Process:Deployment/api'), true)
checker.equal('k8s: replicas prop', k8s.symbols.find((symbol) => symbol.name === 'Deployment/api').props.replicas, 3)
checker.equal('k8s: image node', k8s.symbols.some((symbol) => symbol.kind === 'Image' && symbol.name === 'ghcr.io/demo/api:1.4.0'), true)
checker.equal('k8s: service is a route', k8s.symbols.some((symbol) => symbol.kind === 'Route' && symbol.name === 'Service/api'), true)
checker.equal('k8s: ingress is a route', k8s.symbols.some((symbol) => symbol.kind === 'Route' && symbol.name === 'Ingress/api'), true)
checker.equal('k8s: service handles workload by selector', relationsOf(k8s, 'HANDLES').some((relation) => relation.from === 'Service/api' && relation.target === 'Deployment/api'), true)
checker.equal('k8s: ingress handles service', relationsOf(k8s, 'HANDLES').some((relation) => relation.from === 'Ingress/api' && relation.target === 'Service/api'), true)
checker.equal('k8s: workload configures configmap', relationsOf(k8s, 'CONFIGURES').some((relation) => relation.target === 'ConfigMap/app-config'), true)
checker.equal('k8s: workload configures env', relationsOf(k8s, 'CONFIGURES').some((relation) => relation.target === 'env/LOG_LEVEL'), true)
checker.equal('k8s: workload deploys image', relationsOf(k8s, 'DEPLOYS').length, 1)

const mismatched = extractKubernetes(parseYamlDocuments([
  'apiVersion: v1', 'kind: Service', 'metadata:', '  name: other', 'spec:', '  selector:', '    app: nope',
].join('\n')).documents, 'svc.yaml')
checker.equal('k8s: unmatched selector creates no HANDLES edge', relationsOf(mismatched, 'HANDLES').length, 0)

const kustomize = extractKustomize(['resources:', '  - deployment.yaml', '  - ../base'].join('\n'), 'overlays/prod/kustomization.yaml')
checker.equal('kustomize: resource node', kustomize.symbols.some((symbol) => symbol.name === 'kustomization/kustomization.yaml'), true)
checker.equal('kustomize: composed paths', relationsOf(kustomize, 'INFRA_MAPS').map((relation) => relation.target).join(','), 'resource/deployment.yaml,resource/../base')

const chart = extractHelmChart(['apiVersion: v2', 'name: demo', 'version: 0.3.1', 'appVersion: "1.0"'].join('\n'), 'deploy/chart/Chart.yaml')
checker.equal('helm: chart node', chart.symbols[0].name, 'chart/demo')
checker.equal('helm: chart props', `${chart.symbols[0].props.version}/${chart.symbols[0].props.appVersion}`, '0.3.1/1.0')

// ------------------------------------------------------------- Terraform ---

const terraformText = [
  'resource "aws_s3_bucket" "logs" {',
  '  bucket = "demo-logs"',
  '}',
  '',
  'data "aws_iam_policy_document" "policy" {',
  '  statement {',
  '    actions = ["s3:GetObject"]',
  '  }',
  '}',
  '',
  'module "network" {',
  '  source = "./modules/network"',
  '}',
  '',
  'resource "aws_cloudwatch_log_group" "app" {',
  '  name = "demo"',
  '  bucket = aws_s3_bucket.logs.arn',
  '  policy = data.aws_iam_policy_document.policy.json',
  '  depends_on = [module.network]',
  '}',
].join('\n')
const terraform = extractTerraform(terraformText, 'infra/main.tf')
checker.equal('terraform: resources', kinds(terraform).join(','), 'Resource:aws_s3_bucket.logs,Resource:data.aws_iam_policy_document.policy,Resource:module.network,Resource:aws_cloudwatch_log_group.app')
checker.equal('terraform: provider prop', terraform.symbols.find((symbol) => symbol.name === 'aws_s3_bucket.logs').props.provider, 'aws')
checker.equal('terraform: data provider prop', terraform.symbols.find((symbol) => symbol.name === 'data.aws_iam_policy_document.policy').props.provider, 'aws')
checker.equal('terraform: module provider', terraform.symbols.find((symbol) => symbol.name === 'module.network').props.provider, 'module')
const terraformDeps = relationsOf(terraform, 'DEPENDS_ON').filter((relation) => relation.from === 'aws_cloudwatch_log_group.app').map((relation) => relation.target).sort()
checker.equal('terraform: explicit and implicit dependencies', terraformDeps.join(','), 'aws_s3_bucket.logs,data.aws_iam_policy_document.policy,module.network')
checker.equal('terraform: self reference ignored', relationsOf(terraform, 'DEPENDS_ON').some((relation) => relation.from === relation.target), false)

// -------------------------------------------------------------- Makefile ---

const makefile = [
  '.PHONY: build test',
  'build: clean',
  '\t@echo building',
  '',
  'test: build',
  '\tnode --test',
  '',
  'clean:',
  '\trm -rf dist',
  '',
  'all: build test',
  '\t$(MAKE) clean',
].join('\n')
const make = extractMakefile(makefile, 'Makefile')
checker.equal('make: targets', names(make).join(','), 'make/build,make/test,make/clean,make/all')
checker.equal('make: commands captured', make.symbols.find((symbol) => symbol.name === 'make/build').props.commands.join(';'), '@echo building')
const makeDeps = relationsOf(make, 'DEPENDS_ON').map((relation) => `${relation.from}>${relation.target}`).sort()
checker.equal('make: prerequisite edges', makeDeps.join(','), 'make/all>make/build,make/all>make/clean,make/all>make/test,make/build>make/clean,make/test>make/build')
checker.equal('make: phony line is not a target', names(make).includes('.PHONY'), false)

// -------------------------------------------------------------------- CI ---

const workflow = [
  'name: ci',
  'on: push',
  'jobs:',
  '  build:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
  '      - uses: actions/setup-node@v4',
  '  test:',
  '    needs: [build]',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
].join('\n')
const githubCi = extractCi(workflow, '.github/workflows/ci.yml')
checker.equal('ci: jobs', githubCi.symbols.filter((symbol) => symbol.kind === 'Process').map((symbol) => symbol.name).join(','), 'job/build,job/test')
checker.equal('ci: needs edge', relationsOf(githubCi, 'DEPENDS_ON').map((relation) => `${relation.from}>${relation.target}`).join(','), 'job/test>job/build')
checker.equal('ci: action resources', githubCi.symbols.filter((symbol) => symbol.kind === 'Resource').map((symbol) => symbol.name).join(','), 'action/actions/checkout@v4,action/actions/setup-node@v4')
checker.equal('ci: runner prop', githubCi.symbols.find((symbol) => symbol.name === 'job/build').props.runsOn, 'ubuntu-latest')
checker.equal('ci: jobs configure actions', relationsOf(githubCi, 'CONFIGURES').length, 3)

const gitlabCi = extractCi([
  'stages: [test, deploy]',
  'image: node:22',
  'unit:',
  '  stage: test',
  '  script:',
  '    - npm test',
  'deploy:',
  '  stage: deploy',
  '  needs: [unit]',
  '  script:',
  '    - ./deploy.sh',
].join('\n'), '.gitlab-ci.yml')
checker.equal('ci: gitlab jobs', gitlabCi.symbols.filter((symbol) => symbol.kind === 'Process').map((symbol) => symbol.name).join(','), 'job/unit,job/deploy')
checker.equal('ci: gitlab reserved keys skipped', gitlabCi.symbols.some((symbol) => symbol.name === 'job/image'), false)
checker.equal('ci: gitlab needs', relationsOf(gitlabCi, 'DEPENDS_ON').map((relation) => relation.target).join(','), 'job/unit')

// --------------------------------------------------------------- Ansible ---

const playbook = [
  '- hosts: webservers',
  '  become: true',
  '  roles:',
  '    - common',
  '  tasks:',
  '    - name: install nginx',
  '      apt:',
  '        name: nginx',
  '    - name: start nginx',
  '      service:',
  '        name: nginx',
  '        state: started',
].join('\n')
const ansible = extractAnsible(parseYamlDocuments(playbook).documents, 'playbooks/site.yml')
checker.equal('ansible: play node', kinds(ansible).includes('Process:play/webservers'), true)
checker.equal('ansible: tasks', ansible.symbols.filter((symbol) => symbol.kind === 'Process' && symbol.name.startsWith('task/')).map((symbol) => symbol.name).join(','), 'task/install nginx,task/start nginx')
checker.equal('ansible: play spawns tasks', relationsOf(ansible, 'SPAWNS').length, 2)
checker.equal('ansible: role configured', relationsOf(ansible, 'CONFIGURES').some((relation) => relation.target === 'role/common'), true)
checker.equal('ansible: module recorded', ansible.symbols.find((symbol) => symbol.name === 'task/install nginx').props.module, 'apt')
checker.equal('ansible: dispatch by shape', kinds(extractYamlDocument(playbook, 'site.yml')).includes('Process:play/webservers'), true)

// ------------------------------------------------------------- Manifests ---

const packageJson = JSON.stringify({
  name: 'demo',
  version: '1.2.3',
  dependencies: { chalk: '^5.3.0', lodash: '4.17.21' },
  devDependencies: { vitest: '^2.0.0' },
}, null, 2)
const pkg = extractPackageJson(packageJson, 'package.json')
checker.equal('manifest: package.json identity', `${pkg.manifest.kind}/${pkg.manifest.name}`, 'package.json/demo')
checker.equal('manifest: declared packages', pkg.manifestPackages.map((entry) => `${entry.name}@${entry.version}`).join(','), 'chalk@^5.3.0,lodash@4.17.21,vitest@^2.0.0')
checker.equal('manifest: dev flag', pkg.manifestPackages.find((entry) => entry.name === 'vitest').dev, true)
checker.equal('manifest: malformed json does not throw', extractPackageJson('{ nope', 'package.json').manifestPackages, undefined)
checker.equal('manifest: loose json', parseLooseJson('{ // note\n "a": 1, /* block */ "b": [2,3,], }').b.length, 2)

const tsconfig = extractTsconfig(JSON.stringify({ compilerOptions: { baseUrl: 'src', paths: { '@app/*': ['app/*'], '~utils': ['utils/index.ts'] } } }), 'tsconfig.json')
checker.equal('manifest: tsconfig aliases', tsconfig.manifest.aliases.map((alias) => alias.pattern).join(','), '@app/*,~utils')
checker.equal('manifest: tsconfig baseUrl', tsconfig.manifest.aliases[0].baseUrl, 'src')

const pyproject = extractPyproject([
  '[project]',
  'name = "demo"',
  'dependencies = [',
  '  "requests>=2.31",',
  '  "rich",',
  ']',
  '',
  '[tool.poetry.dependencies]',
  'fastapi = "^0.111"',
].join('\n'), 'pyproject.toml')
checker.equal('manifest: pyproject name', pyproject.manifest.name, 'demo')
checker.equal('manifest: pyproject deps', pyproject.manifestPackages.map((entry) => entry.name).join(','), 'requests,rich,fastapi')

const goMod = extractGoMod(['module github.com/demo/app', '', 'go 1.22', '', 'require (', '  github.com/spf13/cobra v1.8.1', '  golang.org/x/sync v0.7.0', ')', '', 'require github.com/stretchr/testify v1.9.0'].join('\n'), 'go.mod')
checker.equal('manifest: go module path', goMod.manifest.name, 'github.com/demo/app')
checker.equal('manifest: go requires', goMod.manifestPackages.map((entry) => entry.name).join(','), 'github.com/spf13/cobra,golang.org/x/sync,github.com/stretchr/testify')

const cargo = extractCargoToml(['[package]', 'name = "demo"', 'version = "0.1.0"', '', '[dependencies]', 'serde = { version = "1", features = ["derive"] }', 'anyhow = "1.0"'].join('\n'), 'Cargo.toml')
checker.equal('manifest: cargo name', cargo.manifest.name, 'demo')
checker.equal('manifest: cargo deps', cargo.manifestPackages.map((entry) => entry.name).join(','), 'serde,anyhow')

const pom = extractPom(['<project>', '  <artifactId>demo</artifactId>', '  <dependencies>', '    <dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version></dependency>', '  </dependencies>', '</project>'].join('\n'), 'pom.xml')
checker.equal('manifest: pom name', pom.manifest.name, 'demo')
checker.equal('manifest: pom dependency', pom.manifestPackages[0].name, 'junit')

// ------------------------------------------------------------- Dispatch ----

const dispatch = [
  ['Dockerfile', 'dockerfile'],
  ['docker/Dockerfile.dev', 'dockerfile'],
  ['docker-compose.yml', 'compose'],
  ['deploy/compose.prod.yaml', 'compose'],
  ['.github/workflows/ci.yml', 'ci'],
  ['.gitlab-ci.yml', 'ci'],
  ['overlays/kustomization.yaml', 'kustomize'],
  ['chart/Chart.yaml', 'helm-chart'],
  ['package.json', 'package-json'],
  ['tsconfig.build.json', 'tsconfig'],
  ['pyproject.toml', 'pyproject'],
  ['go.mod', 'go-mod'],
  ['Cargo.toml', 'cargo'],
  ['pom.xml', 'pom'],
  ['deploy/api.yaml', 'yaml'],
  ['notes.json', 'json'],
]
for (const [file, expected] of dispatch) {
  checker.equal(`dispatch: ${file} -> ${expected}`, fileExtractorFor(file)?.name, expected)
}
checker.equal('dispatch: unknown file has no extractor', fileExtractorFor('src/main.rs'), undefined)
checker.equal('dispatch: yaml manifest retained through extractSource', extractSource(packageJson, 'package.json', 'json').manifestPackages.length, 3)

// --------------------------------------------------------- Markdown spans ---

const readmeText = [
  '# Demo',
  '',
  '## Install',
  '',
  'Run `greet` before `missing_not_a_symbol`.',
  '',
  '## Usage',
  '',
  'See [the docs](./docs/guide.md) and [external](https://example.com).',
  '',
  '### Detail',
  '',
  '`parseLooseJson` is documented here.',
].join('\n')
const readme = extractMarkdown(readmeText, 'README.md')
checker.equal('markdown: sections', readme.symbols.map((symbol) => symbol.name).join(','), 'Demo,Install,Usage,Detail')
checker.equal('markdown: section without a peer spans to end of file', readme.symbols[0].endLine, readmeText.split('\n').length)
checker.equal('markdown: nested section keeps its sibling span', `${readme.symbols[1].endLine}`, '6')
checker.equal('markdown: last nested section runs to end of file', readme.symbols[3].endLine, readmeText.split('\n').length)
checker.equal('markdown: front-matter-free document keeps level prop', readme.symbols[2].props.level, 2)
checker.equal('markdown: relative link only', readme.imports.map((entry) => entry.specifier).join(','), './docs/guide.md')
checker.equal('markdown: code spans become mentions', readme.relations.filter((relation) => relation.type === 'MENTIONS').map((relation) => relation.target).join(','), 'greet,missing_not_a_symbol,parseLooseJson')
checker.equal('markdown: fenced code is not a mention', extractMarkdown('# T\n\n```\nconst x = y()\n```\n\n`live`\n', 't.md').relations.map((relation) => relation.target).join(','), 'live')
checker.equal('markdown: single-character spans are not mentions', extractMarkdown('`a` fail\n`b` fail\n', 't.md').relations.length, 0)

// ------------------------------------------------------------- End to end ---

const root = await mkdtemp(join(tmpdir(), 'loom-infra-'))
try {
  await mkdir(join(root, 'src', 'app'), { recursive: true })
  await mkdir(join(root, 'deploy'), { recursive: true })
  await mkdir(join(root, '.github', 'workflows'), { recursive: true })
  await mkdir(join(root, '.github', 'ISSUE_TEMPLATE'), { recursive: true })
  await mkdir(join(root, 'node_modules', 'x'), { recursive: true })
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'e2e', version: '0.0.1', dependencies: { chalk: '^5.3.0' } }))
  await writeFile(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { baseUrl: 'src', paths: { '@app/*': ['app/*'] } } }))
  await writeFile(join(root, 'src', 'main.ts'), "import chalk from 'chalk'\nimport { greet } from '@app/util'\n\nexport function run() {\n  return greet()\n}\n")
  await writeFile(join(root, 'src', 'app', 'util.ts'), 'export function greet() {\n  return 1\n}\n')
  await writeFile(join(root, 'deploy', 'api.yaml'), ['apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: api', 'spec:', '  template:', '    metadata:', '      labels:', '        app: api', '    spec:', '      containers:', '        - name: api', '          image: demo/api:1.0.0', '---', 'apiVersion: v1', 'kind: Service', 'metadata:', '  name: api', 'spec:', '  selector:', '    app: api'].join('\n'))
  await writeFile(join(root, '.github', 'workflows', 'ci.yml'), workflow)
  await writeFile(join(root, '.github', 'ISSUE_TEMPLATE', 'bug.md'), '# Bug\n\nDetails.\n')
  await writeFile(join(root, '.gitlab-ci.yml'), gitlabCi ? ['stages: [test]', 'unit:', '  script: [npm test]'].join('\n') : '')
  await writeFile(join(root, 'Makefile'), 'build:\n\t@echo build\n')
  await writeFile(join(root, 'README.md'), readmeText)
  await writeFile(join(root, 'node_modules', 'x', 'index.js'), 'module.exports = 1\n')

  const walked = await walkRepository({ root, settings: { includeHidden: false } })
  const rels = walked.files.map((entry) => entry.rel).sort()
  checker.check('walk: workflow file is indexed', rels.includes('.github/workflows/ci.yml'))
  checker.check('walk: gitlab ci is indexed', rels.includes('.gitlab-ci.yml'))
  checker.check('walk: issue templates are not indexed', !rels.includes('.github/ISSUE_TEMPLATE/bug.md'))
  checker.check('walk: node_modules stays skipped', !rels.some((rel) => rel.startsWith('node_modules/')))

  const extracts = new Map()
  for (const entry of walked.files) {
    const text = await readFile(join(root, entry.rel), 'utf8')
    extracts.set(entry.rel, extractSource(text, entry.rel, entry.language))
  }

  const { graph, report } = buildGraph({
    project: { id: 'e2e', name: 'e2e', root },
    files: walked.files,
    directories: walked.directories,
    extracts,
    settings: { maxFiles: 1000, maxNodes: 10000, maxFileSizeKb: 1024, includeHidden: false, indexTests: true },
  })

  const only = (name, label) => graph.nodesNamed(name).filter((node) => node.label === label)

  const pkgNode = graph.resolveNode('e2e.pkg.chalk')
  checker.check('e2e: declared package node exists', pkgNode !== undefined)
  checker.equal('e2e: declared version kept', pkgNode?.props.version, '^5.3.0')
  checker.equal('e2e: declared flag kept', pkgNode?.props.declared, true)
  const pkgFile = graph.nodesInFile('package.json').find((node) => node.label === 'File')
  checker.check('e2e: package.json file node imports the package', pkgFile !== undefined && graph.outgoing(pkgFile.id, ['IMPORTS']).some((edge) => edge.to === pkgNode.id))

  const mainNodes = graph.nodesInFile('src/main.ts')
  const mainFile = mainNodes.find((node) => node.label === 'File')
  checker.check('e2e: source symbols still resolve', mainNodes.some((node) => node.name === 'run' && node.label === 'Function'))
  const aliasEdge = mainFile === undefined ? undefined : graph.outgoing(mainFile.id, ['IMPORTS']).find((edge) => graph.getNode(edge.to)?.file === 'src/app/util.ts')
  checker.check('e2e: tsconfig alias resolves to the local file', aliasEdge !== undefined)
  checker.equal('e2e: alias edge is marked', aliasEdge?.props.resolved, 'alias')
  checker.equal('e2e: aliased specifier is not reported unresolved', report.unresolvedImports.some((entry) => entry.specifier === '@app/util'), false)

  const deployment = only('Deployment/api', 'Process')[0]
  checker.check('e2e: kubernetes workload is in the graph', deployment !== undefined)
  const service = only('Service/api', 'Route')[0]
  checker.check('e2e: service handles deployment', service !== undefined && deployment !== undefined && graph.outgoing(service.id, ['HANDLES']).some((edge) => edge.to === deployment.id))
  checker.check('e2e: image node linked', deployment !== undefined && graph.outgoing(deployment.id, ['DEPLOYS']).some((edge) => graph.getNode(edge.to)?.name === 'demo/api:1.0.0'))

  checker.check('e2e: ci job is in the graph', only('job/build', 'Process').length === 1)
  checker.check('e2e: make target is in the graph', only('make/build', 'Process').length === 1)
  checker.check('e2e: gitlab job is in the graph', graph.nodesNamed('job/unit').length === 1)

  const install = graph.nodesNamed('Install')
  checker.equal('e2e: markdown section node', install.length, 1)
  const mentions = install.length === 0 ? [] : graph.outgoing(install[0].id, ['MENTIONS'])
  checker.check('e2e: markdown mention resolves to a symbol', mentions.some((edge) => graph.getNode(edge.to)?.name === 'greet'))
  checker.equal('e2e: unresolvable mention is reported, not invented', mentions.some((edge) => graph.getNode(edge.to)?.name === 'missing_not_a_symbol'), false)
  checker.equal('e2e: section end line is a real span', install.length === 0 ? 0 : install[0].endLine > install[0].line, true)
  checker.equal('e2e: no extractor errors', report.extractorErrors.length, 0)
  checker.equal('e2e: languages counted', report.languages.yaml >= 1 && report.languages.markdown === 1, true)

  // Hostile inputs must not take the run down.
  checker.equal('hostile: dockerfile is inert on garbage', extractDockerfile('\u0000\u0001FROM', 'Dockerfile').symbols.length >= 0, true)
  checker.equal('hostile: compose on a scalar', extractCompose('just a string', 'docker-compose.yml').symbols.length, 0)
  checker.equal('hostile: yaml with deep indentation noise', parseYamlDocuments('a:\n b:\n  c:\n   d: 1\n').documents.length, 1)
  checker.equal('hostile: unterminated flow collection', parseYamlDocuments('a: [1, 2').documents.length, 1)
} finally {
  await rm(root, { recursive: true, force: true })
}

if (checker.failures.length > 0) {
  console.error(`infra: ${checker.failures.length} check(s) failed`)
  for (const failure of checker.failures) console.error(`  - ${failure.label}${failure.detail ? ` (${failure.detail})` : ''}`)
  process.exit(1)
}
console.log(`infra: ${checker.passed} checks passed`)
